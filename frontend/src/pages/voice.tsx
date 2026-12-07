import {
  CheckIcon,
  KeyboardIcon,
  PauseIcon,
  PlayIcon,
  XIcon,
} from "lucide-react"
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import { MicVAD } from "@ricky0123/vad-web"
// The speech model's runtime, served as files by Vite (a script in /public can't be imported in dev).
import ortMjs from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url"
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url"

import { Logo } from "@/components/logo"
import MatrixOrb, { type MatrixOrbState } from "@/components/ui/matrix-orb"
import type { VoiceLines } from "@/lib/api"
import { cn } from "@/lib/utils"

export type Clip = { audio_id: string; text: string }
export type Action = "answer" | "skip" | "dont_know"
type Phase =
  | "starting"
  | "speaking"
  | "listening"
  | "transcribing"
  | "thinking"
  | "paused"
  | "error"

/** After they stop talking, wait this long before taking it as the end of the answer: a breath or "let me think" doesn't end it. */
const END_OF_TURN_MS = 1500
const MAX_MS = 5 * 60 * 1000
const MIMES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]

// Short spoken commands. Matched on the whole answer only, so "skip" inside a real answer is just an answer.
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
const SKIP = new Set([
  "skip",
  "skip it",
  "skip this",
  "skip this one",
  "skip that",
  "next",
  "next question",
  "pass",
])
const DONT_KNOW = new Set([
  "i dont know",
  "i do not know",
  "dont know",
  "no idea",
  "im not sure",
])
// What speech-to-text "hears" in a cough or background noise. Treated as not understood.
const NOISE = new Set([
  "",
  "tallman",
  "thanks for watching",
  "you",
  "uh",
  "um",
  "hmm",
])
const REPEAT = new Set([
  "repeat",
  "repeat that",
  "repeat please",
  "say that again",
  "can you repeat that",
  "come again",
  "pardon",
])

// Said out loud when something goes wrong, so it feels like a person on a bad line, not an error screen.
// The server sends these (edited in admin Settings); these are the fallback when it doesn't.
const SORRY_UNCLEAR = [
  "Sorry, I couldn’t quite understand that. Could you please say it again?",
  "Sorry, I didn’t catch that. Could you repeat it?",
]
const SORRY_LINE =
  "Sorry, I lost the connection for a moment and missed that. Could you say it again?"
const SORRY_SERVER = "Sorry, something went wrong on my side. Give me a second."
const SORRY_GIVE_UP =
  "I’m having trouble connecting right now. Tap try again when you’re ready, or type your answer instead."
const NUDGE_MS = 30_000
const NUDGE = "Take your time. Whenever you’re ready, just start talking."
const END_SHOWN = "That’s every question in this part."
const END_SAID =
  "That’s every question in this part. Have a look at what you told me, and confirm it’s right."
const IDLE = "Paused. Tap play when you’re ready."
const pick = (xs: string[]) => xs[Math.floor(Math.random() * xs.length)]
const clock = () => performance.now()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const waitOnline = (maxMs: number) =>
  navigator.onLine
    ? Promise.resolve()
    : new Promise<void>((done) => {
        const end = () => {
          clearTimeout(t)
          window.removeEventListener("online", end)
          done()
        }
        const t = setTimeout(end, maxMs)
        window.addEventListener("online", end)
      })
const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb)
  window.addEventListener("offline", cb)
  return () => {
    window.removeEventListener("online", cb)
    window.removeEventListener("offline", cb)
  }
}

type VadEvents = {
  start?: () => void
  real?: () => void
  misfire?: () => void
  end?: () => void
}

const LABEL: Record<Phase, string> = {
  starting: "Getting ready",
  speaking: "Speaking",
  listening: "Listening",
  transcribing: "Writing it down",
  thinking: "Thinking",
  paused: "Paused",
  error: "Microphone off",
}

type Audio = {
  stream: MediaStream
  ctx: AudioContext
  mic: AnalyserNode
  play: AnalyserNode
  el: HTMLAudioElement
  /** Silero speech detector: tells a voice from fan noise, a cough or the TV. Null if it couldn't load. */
  vad: MicVAD | null
}

/**
 * Hands-free interview: the interviewer speaks each question (OpenRouter text-to-speech,
 * the browser's own voice if that fails), then listens and sends the answer when they stop talking.
 * Every answer still goes through the same recording upload and chat as the typed interview.
 */
export function VoiceMode(p: {
  sessionId: string
  title: string
  /** The server's lines; the built-in ones when missing. */
  voice?: VoiceLines
  question: { id: string; text: string } | null
  /** They asked to stop: say this, then onStop. */
  goodbye: string | null
  ending: boolean
  error: boolean
  onRetry: () => void
  upload: (blob: Blob, ms: number) => Promise<Clip | null>
  onAnswer: (action: Action, over?: { text: string; clips: Clip[] }) => void
  onStop: () => void
  onClose: () => void
}) {
  const [phase, setPhase] = useState<Phase>("starting")
  const [ready, setReady] = useState(false)
  const [level, setLevel] = useState(0)
  const [shown, setShown] = useState("")
  const [heard, setHeard] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [hearingNow, setHearingNow] = useState(false)

  const props = useRef(p)
  const audio = useRef<Audio | null>(null)
  const gen = useRef(0) // bumped by pause/close/new question: older async steps stop
  const source = useRef<"mic" | "play" | "synth" | null>(null)
  const finishNow = useRef<(() => void) | null>(null)
  const spoken = useRef(new Set<string>())
  const retries = useRef(0)
  const shownRef = useRef("") // the line on screen, for "repeat"
  const nudgedFor = useRef("") // one "take your time" per question
  const vadEvents = useRef<VadEvents>({}) // routes the detector's events to the current turn
  const hearing = useRef(false) // a voice is coming in right now
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine)
  const v = p.voice
  const sorryUnclear = v?.sorry_unclear.length ? v.sorry_unclear : SORRY_UNCLEAR
  const sorryLine = v?.sorry_connection ?? SORRY_LINE
  const sorryServer = v?.sorry_server ?? SORRY_SERVER
  const sorryGiveUp = v?.give_up ?? SORRY_GIVE_UP
  const nudgeLine = v?.nudge ?? NUDGE
  const nudgeMs = v ? v.nudge_seconds * 1000 : NUDGE_MS
  const endShown = v?.end_of_part ?? END_SHOWN
  const endSaid = v?.end_of_part ?? END_SAID
  useEffect(() => {
    props.current = p
  })

  // Microphone and audio graph, once for the whole voice session.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        })
        if (cancelled) return stream.getTracks().forEach((t) => t.stop())
        const ctx = new AudioContext()
        const mic = ctx.createAnalyser()
        mic.fftSize = 1024
        ctx.createMediaStreamSource(stream).connect(mic)
        const el = new Audio()
        const play = ctx.createAnalyser()
        play.fftSize = 1024
        ctx.createMediaElementSource(el).connect(play)
        play.connect(ctx.destination)
        await ctx.resume().catch(() => {})
        let vad: MicVAD | null = null
        try {
          vad = await MicVAD.new({
            model: "v5",
            baseAssetPath: "/vad/",
            onnxWASMBasePath: "/vad/",
            audioContext: ctx,
            getStream: async () => stream,
            pauseStream: async () => {}, // keep the mic open between turns
            resumeStream: async (s) => s,
            startOnLoad: false,
            positiveSpeechThreshold: 0.5,
            negativeSpeechThreshold: 0.35,
            redemptionMs: END_OF_TURN_MS,
            minSpeechMs: 250,
            preSpeechPadMs: 300,
            onSpeechStart: () => vadEvents.current.start?.(),
            onSpeechRealStart: () => vadEvents.current.real?.(),
            onVADMisfire: () => vadEvents.current.misfire?.(),
            onSpeechEnd: () => vadEvents.current.end?.(),
            ortConfig: (ort) => {
              ort.env.logLevel = "error"
              ort.env.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }
            },
          })
        } catch (e) {
          console.warn(
            "Speech detector unavailable, voice mode falls back to tapping “I’m done”",
            e
          )
        }
        if (cancelled) {
          vad?.destroy().catch(() => {})
          return stream.getTracks().forEach((t) => t.stop())
        }
        audio.current = { stream, ctx, mic, play, el, vad }
        setReady(true)
      } catch {
        setPhase("error")
      }
    })()
    return () => {
      cancelled = true
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter: bumping its latest value is the point
      gen.current++
      finishNow.current?.()
      speechSynthesis.cancel()
      const a = audio.current
      if (a) {
        a.vad?.destroy().catch(() => {})
        a.el.pause()
        a.stream.getTracks().forEach((t) => t.stop())
        void a.ctx.close()
      }
      audio.current = null
    }
  }, [])

  // Orb level: the interviewer's voice while speaking, theirs while listening.
  useEffect(() => {
    if (!ready) return
    let raf = 0
    let last = 0
    const buf = new Uint8Array(1024)
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (now - last < 50) return
      last = now
      const a = audio.current
      const node =
        source.current === "mic"
          ? a?.mic
          : source.current === "play"
            ? a?.play
            : null
      let v = 0
      // Listening: the orb only moves for a real voice, not for room noise.
      if (source.current === "mic" && a?.vad && !hearing.current) v = 0
      else if (node) {
        node.getByteTimeDomainData(buf)
        let sum = 0
        for (const x of buf) sum += ((x - 128) / 128) ** 2
        v = Math.min(1, Math.sqrt(sum / buf.length) * 4)
      } else if (source.current === "synth") v = 0.3 + 0.2 * Math.sin(now / 110)
      setLevel(v)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ready])

  /** Speak one line. Resolves when it ends or is interrupted. */
  const say = async (text: string, g: number) => {
    const a = audio.current
    if (!a) return
    try {
      const res = await fetch(
        `/api/sessions/${props.current.sessionId}/speech`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        }
      )
      if (!res.ok) throw new Error(String(res.status))
      const url = URL.createObjectURL(await res.blob())
      if (gen.current !== g) return URL.revokeObjectURL(url)
      a.el.src = url
      source.current = "play"
      await new Promise<void>((done) => {
        a.el.onended = a.el.onpause = () => done()
        a.el.play().catch(() => done())
      })
      URL.revokeObjectURL(url)
    } catch {
      if (gen.current !== g) return
      source.current = "synth"
      await new Promise<void>((done) => {
        const u = new SpeechSynthesisUtterance(text)
        u.onend = u.onerror = () => done()
        speechSynthesis.speak(u)
      })
    } finally {
      source.current = null
    }
  }

  /**
   * Record the answer. The speech detector says when a voice starts and when it has
   * stopped for END_OF_TURN_MS: that's the end of the answer, no button needed.
   * Silence, a cough or background noise never counts as an answer.
   */
  const listen = (g: number) => {
    const a = audio.current
    if (!a || gen.current !== g) return
    setPhase("listening")
    hearing.current = false
    setHearingNow(false)
    const mime = MIMES.find((t) => MediaRecorder.isTypeSupported(t)) ?? ""
    const mr = new MediaRecorder(
      a.stream,
      mime ? { mimeType: mime, audioBitsPerSecond: 32_000 } : undefined
    )
    const chunks: Blob[] = []
    const t0 = clock()
    let spoke = false
    let stopped = false
    let nudge = false

    const finish = () => {
      if (stopped) return
      stopped = true
      spoke ||= hearing.current // "I'm done" tapped mid-sentence still counts
      clearTimeout(nudgeTimer)
      clearTimeout(maxTimer)
      vadEvents.current = {}
      finishNow.current = null
      hearing.current = false
      setHearingNow(false)
      void a.vad?.pause()
      if (mr.state === "recording") mr.stop()
    }
    const nudgeTimer = setTimeout(() => {
      if (!a.vad || spoke || hearing.current) return
      if (nudgedFor.current !== shownRef.current) {
        nudge = true // nothing said for a while: drop the silent recording and say something kind
        finish()
      } else {
        pause() // still nothing after the nudge: stop listening, quietly
        setNote(IDLE)
      }
    }, nudgeMs)
    const maxTimer = setTimeout(finish, MAX_MS)
    vadEvents.current = {
      start: () => {
        hearing.current = true
        setHearingNow(true)
      },
      real: () => {
        spoke = true
      },
      misfire: () => {
        hearing.current = false // too short to be speech: a cough, a click
        setHearingNow(false)
      },
      end: () => {
        spoke = true
        finish()
      },
    }

    mr.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    mr.onstop = async () => {
      source.current = null
      if (gen.current !== g) return // paused or closed: drop it
      if (nudge) {
        nudgedFor.current = shownRef.current
        setNote(nudgeLine)
        setPhase("speaking")
        await say(nudgeLine, g)
        return listen(g)
      }
      if (a.vad && !spoke) {
        // "I'm done" before any voice came in: nothing to send.
        setNote("I didn’t hear anything yet. Go ahead whenever you’re ready.")
        return listen(g)
      }
      setPhase("transcribing")
      const blob = new Blob(chunks, {
        type: mr.mimeType || mime || "audio/webm",
      })
      const ms = Math.round(clock() - t0)
      // A dropped connection shouldn't lose a long answer: keep the recording and try again, waiting for the line to come back.
      let clip: Clip | null = null
      for (
        let attempt = 0;
        attempt < 4 && !clip && gen.current === g;
        attempt++
      ) {
        if (attempt) {
          if (!navigator.onLine)
            setNote(
              "You’re offline. I’m keeping your answer and will send it when you’re back."
            )
          await waitOnline(60_000)
          await sleep(1000 * attempt)
        }
        clip = await props.current.upload(blob, ms)
      }
      if (gen.current !== g) return
      setNote(null)
      if (!clip?.text || NOISE.has(norm(clip.text))) {
        // Say it like a person would, and show it too, then listen again.
        const sorry = clip ? pick(sorryUnclear) : sorryLine
        setNote(sorry)
        setPhase("speaking")
        await say(sorry, g)
        return listen(g)
      }
      const said = norm(clip.text)
      if (REPEAT.has(said)) return void ask(shownRef.current)
      setPhase("thinking")
      if (SKIP.has(said)) {
        setHeard("Skipped")
        props.current.onAnswer("skip")
      } else if (DONT_KNOW.has(said)) {
        setHeard("I don’t know")
        props.current.onAnswer("dont_know")
      } else {
        setHeard(clip.text)
        props.current.onAnswer("answer", { text: clip.text, clips: [clip] })
      }
    }
    finishNow.current = finish
    source.current = "mic"
    mr.start(250)
    if (a.vad) void a.vad.start()
    else setNote("Tap “I’m done” when you finish.")
  }

  const ask = async (text: string) => {
    const g = ++gen.current
    retries.current = 0
    shownRef.current = text
    setShown(text)
    setHeard(null)
    setNote(null)
    setPhase("speaking")
    await say(text, g)
    if (gen.current === g) listen(g)
  }

  const wrap = async () => {
    const g = ++gen.current
    setShown(endShown)
    setPhase("speaking")
    await say(endSaid, g)
    if (gen.current === g) props.current.onClose()
  }

  const bye = async (text: string) => {
    const g = ++gen.current
    setShown(text)
    setPhase("speaking")
    await say(text, g)
    if (gen.current === g) props.current.onStop()
  }

  // Drive the conversation: a new question from the chat gets spoken, the end of the part closes voice mode.
  const drive = useEffectEvent(() => {
    if (!ready || phase === "paused" || phase === "error") return
    if (p.goodbye) return void bye(p.goodbye)
    if (p.ending) return void wrap()
    const q = p.question
    if (q && !spoken.current.has(q.id)) {
      spoken.current.add(q.id)
      void ask(q.text)
    }
  })
  useEffect(() => {
    const id = setTimeout(drive) // next tick, not inside the effect itself
    return () => clearTimeout(id)
  }, [ready, p.question?.id, p.goodbye, p.ending])

  const recover = useEffectEvent(async () => {
    if (!ready || phase === "paused" || phase === "error") return
    const g = ++gen.current
    const n = ++retries.current
    const line = n > 2 ? sorryGiveUp : sorryServer
    setNote(line)
    setPhase("speaking")
    await say(line, g)
    if (gen.current !== g) return
    setPhase("thinking") // after giving up, the "Try again" button shows
    if (n > 2) return
    await waitOnline(60_000)
    await sleep(1200 * n)
    if (gen.current === g) props.current.onRetry()
  })
  useEffect(() => {
    if (!p.error) return
    const id = setTimeout(() => void recover())
    return () => clearTimeout(id)
  }, [p.error])

  const stopAll = () => {
    gen.current++
    finishNow.current?.()
    audio.current?.el.pause()
    speechSynthesis.cancel()
    source.current = null
  }
  const pause = () => {
    stopAll()
    setPhase("paused")
  }
  const resume = () => {
    const { question: q, goodbye, ending } = props.current
    if (q) void ask(q.text)
    else if (goodbye) void bye(goodbye)
    else if (ending) void wrap()
    else setPhase("thinking")
  }
  /** Tap the orb: cut the interviewer short and answer now, or say you're done talking. */
  const tap = () => {
    if (phase === "speaking") {
      audio.current?.el.pause()
      speechSynthesis.cancel()
    } else if (phase === "listening") finishNow.current?.()
    else if (phase === "paused") resume()
  }

  const close = useEffectEvent(() => props.current.onClose())
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const orb: MatrixOrbState =
    phase === "speaking" || phase === "listening"
      ? "listening"
      : phase === "paused" || phase === "error"
        ? "idle"
        : "thinking"
  const color =
    phase === "listening"
      ? "#3A332C"
      : phase === "paused" || phase === "error"
        ? "#A3A8AE"
        : "#C4161C"
  const label = p.error
    ? "Connection problem"
    : phase === "listening" && hearingNow
      ? "Hearing you"
      : LABEL[phase]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice mode"
      className="fixed inset-0 z-50 flex animate-in flex-col bg-background duration-300 fade-in"
    >
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-5 py-4 sm:px-8">
        <Logo className="h-9" />
        <div className="min-w-0 text-center">
          <div className="truncate text-sm font-medium tracking-tight">
            {p.title}
          </div>
          <div className="font-mono text-[11px] text-faint">Voice mode</div>
        </div>
        <button
          type="button"
          onClick={p.onClose}
          aria-label="End voice mode"
          className="flex size-11 items-center justify-center justify-self-end rounded-full bg-secondary text-muted-foreground transition-[color,scale] duration-150 hover:text-foreground active:scale-[0.96]"
        >
          <XIcon className="size-5" />
        </button>
      </div>

      {!online && (
        <div
          role="status"
          className="mx-auto rounded-full bg-brand-soft px-4 py-1.5 text-sm font-medium text-brand-deep"
        >
          You’re offline. Your answer is kept and sends when you’re back.
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-7 overflow-y-auto px-6 text-center">
        <button
          type="button"
          onClick={tap}
          disabled={!ready}
          aria-label={
            phase === "speaking"
              ? "Stop and answer now"
              : phase === "listening"
                ? "I’m done talking"
                : "Voice"
          }
          className="rounded-full outline-offset-8 transition-transform duration-300 active:scale-95"
        >
          <MatrixOrb
            size={220}
            dots={11}
            state={orb}
            level={level}
            color={color}
            labels={{ idle: "", listening: "", thinking: "" }}
          />
        </button>

        <div
          aria-live="polite"
          className={cn(
            "text-sm tabular-nums",
            phase === "listening" ? "text-foreground" : "text-muted-foreground"
          )}
        >
          {label}
          {(phase === "thinking" ||
            phase === "transcribing" ||
            phase === "starting") && <Dots />}
        </div>

        {phase === "error" ? (
          <p className="max-w-[520px] text-[15px] leading-relaxed text-pretty text-muted-foreground">
            Your microphone is blocked. Allow microphone access for this site in
            your browser’s address bar, then open voice mode again. Or type your
            answers instead.
          </p>
        ) : (
          <p className="max-w-[680px] font-heading text-[1.7rem] leading-[1.22] tracking-[-0.012em] text-balance sm:text-[2rem]">
            {shown}
          </p>
        )}
        {heard && phase !== "speaking" && (
          <p className="line-clamp-4 max-w-[560px] rounded-2xl rounded-br-md bg-secondary px-4 py-3 text-[15px] leading-relaxed text-pretty">
            {heard}
          </p>
        )}
        {note && <p className="text-sm text-brand">{note}</p>}
        {p.error && (
          <button
            type="button"
            onClick={p.onRetry}
            className="h-11 rounded-full bg-primary px-5 text-[15px] text-primary-foreground transition-[scale] duration-150 active:scale-[0.96]"
          >
            Try again
          </button>
        )}
      </div>

      <div className="flex flex-col items-center gap-4 px-6 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start gap-5">
          <RoundButton
            label={phase === "paused" ? "Resume" : "Pause"}
            onClick={phase === "paused" ? resume : pause}
            disabled={!ready || phase === "error"}
          >
            {phase === "paused" ? (
              <PlayIcon className="size-5" />
            ) : (
              <PauseIcon className="size-5" />
            )}
          </RoundButton>
          <button
            type="button"
            onClick={tap}
            disabled={phase !== "listening" && phase !== "speaking"}
            className="inline-flex h-14 min-w-44 items-center justify-center gap-2 rounded-full bg-primary px-7 text-[15px] font-medium text-primary-foreground transition-[opacity,scale] duration-150 active:scale-[0.96] disabled:opacity-25"
          >
            {phase === "speaking" ? (
              "Answer now"
            ) : (
              <>
                <CheckIcon className="size-5" /> I’m done
              </>
            )}
          </button>
          <RoundButton label="Type" onClick={p.onClose}>
            <KeyboardIcon className="size-5" />
          </RoundButton>
        </div>
        <p className="max-w-[440px] text-center text-[13px] leading-relaxed text-balance text-muted-foreground">
          Talk naturally. Your answer is sent when you stop for a moment. You
          can say “repeat”, “skip” or “I don’t know” any time.
        </p>
      </div>
    </div>
  )
}

function RoundButton(p: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={p.onClick}
      disabled={p.disabled}
      className="group flex w-14 flex-col items-center gap-1.5 text-xs font-medium text-muted-foreground disabled:opacity-40"
    >
      <span className="flex size-14 items-center justify-center rounded-full bg-secondary text-muted-foreground transition-[color,scale] duration-150 group-hover:text-foreground group-active:scale-[0.96]">
        {p.children}
      </span>
      {p.label}
    </button>
  )
}

function Dots() {
  return (
    <span className="ml-1 inline-flex gap-0.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="animate-pulse"
          style={{ animationDelay: `${i * 200}ms` }}
        >
          .
        </span>
      ))}
    </span>
  )
}
