import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport } from "ai"
import {
  ArrowRightIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  CheckIcon,
  ChevronLeftIcon,
  MicIcon,
  SquareIcon,
} from "lucide-react"
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react"
import { Link, useNavigate, useParams } from "react-router"

import { AiStatus } from "@/components/ui/ai-status"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
import { Marker, MarkerContent } from "@/components/ui/marker"
import MatrixOrb, { type MatrixOrbState } from "@/components/ui/matrix-orb"
import { Message, MessageContent, MessageHeader } from "@/components/ui/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { StreamingResponse } from "@/components/ui/streaming-response"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  api,
  ApiError,
  brandHex,
  prettyName,
  textOf,
  type ChatMessage,
  type ReadbackItem,
  type SessionView,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import { Notice } from "./notice"
import type { Action, Clip } from "./voice"

// Voice mode carries the speech model's runtime (~1 MB): load it only when someone taps Talk.
const VoiceMode = lazy(() =>
  import("./voice").then((m) => ({ default: m.VoiceMode }))
)
const MAX_RECORDING_MS = 5 * 60 * 1000

export function InterviewPage() {
  const { sessionId = "" } = useParams()
  const navigate = useNavigate()
  const [view, setView] = useState<SessionView | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    api<SessionView>(`/sessions/${sessionId}`)
      .then(setView)
      .catch((e) =>
        e instanceof ApiError && e.status === 401
          ? navigate("/", { replace: true })
          : e instanceof ApiError && e.status === 404
            ? setMissing(true)
            : toast.error("Couldn’t load. Try again.")
      )
  }, [sessionId, navigate])

  if (missing)
    return (
      <Notice
        title="This page doesn’t exist."
        body="Go back to your overview and pick a section."
      />
    )
  if (!view)
    return (
      <div className="flex h-dvh items-center justify-center">
        <Spinner className="text-muted-foreground" />
      </div>
    )
  return <Interview key={view.id} view={view} />
}

function Interview({ view }: { view: SessionView }) {
  const navigate = useNavigate()
  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChatMessage>({
        api: `/api/sessions/${view.id}/chat`,
        // Send only the new answer; the server holds the whole interview.
        prepareSendMessagesRequest: ({ messages }) => {
          const m = messages.at(-1)!
          return {
            body: {
              message: {
                id: m.id,
                text: textOf(m),
                action: m.metadata?.action ?? "answer",
                input_mode: m.metadata?.input_mode ?? null,
                audio_ids: m.metadata?.audio_ids ?? [],
                stt_text: m.metadata?.stt_text ?? null,
              },
            },
          }
        },
      }),
    [view.id]
  )
  const { messages, sendMessage, status, error, regenerate } =
    useChat<ChatMessage>({
      id: view.id,
      messages: view.messages,
      transport,
    })

  const [initialIds] = useState(() => new Set(view.messages.map((m) => m.id)))
  const [confirmed, setConfirmed] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [typedClips, setClips] = useState<Clip[]>([])
  const [text, setText] = useDraft(view.id)
  const [voice, setVoice] = useState(false)

  /** Save the recording and turn it into text. Null when it couldn't be sent. */
  const upload = async (blob: Blob, ms: number): Promise<Clip | null> => {
    try {
      const fd = new FormData()
      fd.append("audio", blob, "answer")
      fd.append("duration_ms", String(ms))
      const r = await fetch(`/api/sessions/${view.id}/audio`, {
        method: "POST",
        body: fd,
      })
      return r.ok ? ((await r.json()) as Clip) : null
    } catch {
      return null
    }
  }

  const rec = useRecorder(async (blob, ms) => {
    setTranscribing(true)
    const j = await upload(blob, ms)
    setTranscribing(false)
    if (!j)
      return void toast.error("Couldn’t upload the recording", {
        description: "Check your connection and try again.",
      })
    setClips((c) => [...c, j])
    if (j.text) setText((t) => (t.trim() ? `${t.trimEnd()} ${j.text}` : j.text))
    else
      toast.warning("Couldn’t turn that into text", {
        description: "Your recording is saved. Try again, or type it.",
      })
  })

  const lastAssistant = messages.findLast((m) => m.role === "assistant")
  const firstAssistant = messages.find((m) => m.role === "assistant")
  const kind = lastAssistant?.metadata?.kind
  const waiting = status === "submitted" || status === "streaming"
  const finished = kind === "done" || confirmed
  const progress = messages.findLast((m) => m.metadata?.progress)?.metadata
    ?.progress
  const pct =
    finished || kind === "readback"
      ? 100
      : progress
        ? (progress.done / progress.total) * 100
        : 0
  const orbState: MatrixOrbState = rec.recording
    ? "listening"
    : waiting || transcribing
      ? "thinking"
      : "idle"
  const isCategory = view.label === "Category module"
  // The server fills the greeting in; older servers don't send it, so fall back to the built-in sentence.
  const greeting =
    view.greeting !== undefined
      ? view.greeting
      : view.first_name
        ? isCategory
          ? `Hi ${view.first_name}. Let’s talk about ${view.title}.`
          : `Hi ${view.first_name}. This part is about ${view.title.charAt(0).toLowerCase()}${view.title.slice(1)}.`
        : null

  /** Send the typed answer, or (from voice mode) the given text and recordings. */
  const send = (action: Action, over?: { text: string; clips: Clip[] }) => {
    const body = (over?.text ?? text).trim()
    const clips = over?.clips ?? typedClips
    if (action === "answer" && !body) return
    const stt =
      clips
        .map((c) => c.text)
        .filter(Boolean)
        .join(" ")
        .trim() || null
    sendMessage({
      text:
        action === "answer"
          ? body
          : action === "skip"
            ? "Skipped"
            : "I don’t know",
      metadata: {
        kind: "answer",
        action,
        input_mode:
          action === "answer"
            ? !clips.length
              ? "typed"
              : stt && body === stt
                ? "voice"
                : "mixed"
            : null,
        audio_ids: clips.map((c) => c.audio_id),
        stt_text: action === "answer" ? stt : null,
      },
    })
    if (over) return
    setText("")
    setClips([])
  }

  const wrapUp = async () => {
    await api(`/sessions/${view.id}/pause`, { json: {} }).catch(() => {})
    navigate("/home")
  }

  // They asked to stop: let the goodbye show, then leave. Voice mode speaks it and leaves by itself.
  const stopId =
    kind === "stop" &&
    !voice &&
    lastAssistant &&
    !initialIds.has(lastAssistant.id)
      ? lastAssistant.id
      : null
  const onStop = useEffectEvent(() => void wrapUp())
  useEffect(() => {
    if (!stopId) return
    const id = setTimeout(onStop, 1800)
    return () => clearTimeout(id)
  }, [stopId])

  return (
    <div className="flex h-dvh flex-col">
      <header className="shrink-0">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-2 sm:px-3">
          <Button
            nativeButton={false}
            variant="ghost"
            size="icon"
            className="size-11 rounded-full"
            render={<Link to="/home" />}
            aria-label="Back to overview"
          >
            <ChevronLeftIcon />
          </Button>
          <div className="min-w-0 flex-1 text-center">
            <div className="truncate text-sm font-medium tracking-tight">
              {view.title}
            </div>
            {view.subcategories.length > 0 ? (
              <div className="truncate text-[11px] text-faint">
                {view.subcategories.slice(0, 3).map(prettyName).join(" · ")}
              </div>
            ) : (
              <div className="font-mono text-[11px] text-faint">
                {view.label}
              </div>
            )}
          </div>
          {!finished ? (
            <Button
              variant="ghost"
              className="h-11 rounded-full px-4 text-muted-foreground"
              onClick={wrapUp}
            >
              Pause
            </Button>
          ) : (
            <span className="w-11" />
          )}
        </div>
        <Progress
          value={pct}
          aria-label="Section progress"
          className="[&_[data-slot=progress-indicator]]:bg-brand [&_[data-slot=progress-indicator]]:duration-700 [&_[data-slot=progress-track]]:h-0.5 [&_[data-slot=progress-track]]:rounded-none"
        />
      </header>

      <MessageScrollerProvider autoScroll defaultScrollPosition="end">
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport>
            <MessageScrollerContent className="mx-auto w-full max-w-2xl gap-8 px-5 pt-10 pb-10 sm:px-6">
              {messages.map((m) => {
                const k = m.metadata?.kind
                if (
                  m.role === "assistant" &&
                  (k === "done" || (k === "readback" && confirmed))
                )
                  return null
                const isNew = !initialIds.has(m.id)
                return (
                  <MessageScrollerItem
                    key={m.id}
                    messageId={m.id}
                    scrollAnchor={m.role === "user"}
                  >
                    {m.role === "user" ? (
                      <Answer m={m} animate={isNew} />
                    ) : k === "readback" ? (
                      <Readback
                        items={m.metadata?.readback ?? []}
                        onConfirm={async (edit) => {
                          const r = await api<{ ok: boolean }>(
                            `/sessions/${view.id}/confirm`,
                            { json: { edit } }
                          ).catch(() => ({ ok: false }))
                          if (r.ok) setConfirmed(true)
                          else toast.error("Couldn’t save. Try again.")
                        }}
                      />
                    ) : (
                      <Question
                        m={m}
                        current={m === lastAssistant && !waiting}
                        animate={isNew}
                        orb={orbState}
                        level={rec.level}
                        greeting={m === firstAssistant ? greeting : null}
                      />
                    )}
                  </MessageScrollerItem>
                )
              })}
              {waiting && (
                <MessageScrollerItem messageId="waiting">
                  <div className="flex items-center gap-3">
                    <MatrixOrb
                      size={44}
                      dots={7}
                      state="thinking"
                      color={brandHex()}
                      labels={{ thinking: "" }}
                    />
                    <AiStatus state="thinking" timer={false} />
                  </div>
                </MessageScrollerItem>
              )}
              {finished && (
                <MessageScrollerItem messageId="done">
                  <Done next={view.next} />
                </MessageScrollerItem>
              )}
              {error && (
                <MessageScrollerItem messageId="error">
                  <Card
                    size="sm"
                    className="flex-row items-center justify-between gap-4 px-4"
                  >
                    <span className="text-sm text-muted-foreground">
                      Couldn’t reach the server. Your answer is still here.
                    </span>
                    <Button
                      className="h-10 rounded-full px-4"
                      onClick={() => regenerate()}
                    >
                      Try again
                    </Button>
                  </Card>
                </MessageScrollerItem>
              )}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton className="rounded-full" />
        </MessageScroller>
      </MessageScrollerProvider>

      {kind === "question" && !error && (
        <Composer
          text={text}
          setText={setText}
          busy={waiting || transcribing || rec.recording}
          waiting={waiting}
          transcribing={transcribing}
          optional={!!lastAssistant?.metadata?.optional}
          rec={rec}
          onSend={send}
          onVoice={() => setVoice(true)}
        />
      )}
      {voice && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-background">
              <Spinner className="text-muted-foreground" />
            </div>
          }
        >
          <VoiceMode
            sessionId={view.id}
            title={view.title}
            voice={view.voice}
            question={
              kind === "question" && !waiting && lastAssistant
                ? {
                    id: lastAssistant.id,
                    text: `${lastAssistant === firstAssistant && greeting ? `${greeting} ` : ""}${textOf(lastAssistant)}`,
                  }
                : null
            }
            goodbye={
              kind === "stop" && lastAssistant ? textOf(lastAssistant) : null
            }
            onStop={wrapUp}
            ending={kind === "readback" || kind === "done"}
            error={!!error}
            onRetry={() => regenerate()}
            upload={upload}
            onAnswer={send}
            onClose={() => setVoice(false)}
          />
        </Suspense>
      )}
    </div>
  )
}

function Question(p: {
  m: ChatMessage
  current: boolean
  animate: boolean
  orb: MatrixOrbState
  level: number
  greeting: string | null
}) {
  const md = p.m.metadata
  const text = textOf(p.m)
  // Mount new questions as "streaming" for one frame so they develop into focus word by word.
  const [status, setStatus] = useState<"streaming" | "done">(
    p.animate ? "streaming" : "done"
  )
  useEffect(() => {
    if (status === "streaming") requestAnimationFrame(() => setStatus("done"))
  }, [status])

  if (!p.current)
    return (
      <Message align="start">
        <MessageContent>
          <Bubble variant="ghost">
            <BubbleContent className="font-heading text-lg leading-snug text-pretty text-muted-foreground">
              {text}
            </BubbleContent>
          </Bubble>
        </MessageContent>
      </Message>
    )

  const step =
    md?.kind !== "question"
      ? ""
      : md.turn_type === "main" && md.progress
        ? `Question ${Math.min(md.progress.done + 1, md.progress.total)} of ${md.progress.total}`
        : md.turn_type === "follow_up"
          ? "Follow-up"
          : "A little more"
  return (
    <Message align="start">
      <MessageContent className="gap-4">
        <MessageHeader className="gap-3 px-0 font-normal tabular-nums">
          <MatrixOrb
            size={44}
            dots={7}
            state={p.orb}
            level={p.orb === "listening" ? p.level : undefined}
            color={brandHex()}
            labels={{ idle: "", listening: "", thinking: "" }}
          />
          {step}
          {md?.optional && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-faint">
              Optional
            </span>
          )}
        </MessageHeader>
        {p.greeting && (
          <p className="-mb-1 font-heading text-lg leading-snug text-muted-foreground">
            {p.greeting}
          </p>
        )}
        <StreamingResponse
          text={text}
          status={status}
          actions={false}
          speed={48}
          ink={brandHex()}
          className="font-heading text-[1.7rem] leading-[1.22] tracking-[-0.012em] text-balance sm:text-[2rem]"
        />
      </MessageContent>
    </Message>
  )
}

function Answer({ m, animate }: { m: ChatMessage; animate: boolean }) {
  const action = m.metadata?.action ?? "answer"
  const text = textOf(m)
  // A button press keeps its small marker; their own words read like any answer.
  if (
    (action === "skip" || action === "dont_know") &&
    (text === "Skipped" || text === "I don’t know")
  )
    return (
      <Marker className={cn("justify-end", animate && "animate-rise")}>
        <MarkerContent className="rounded-full bg-muted px-3.5 py-1.5">
          {text}
        </MarkerContent>
      </Marker>
    )
  const caption =
    action === "skip"
      ? "skipped"
      : action === "dont_know"
        ? "didn’t know"
        : null
  const spoken = m.metadata?.input_mode && m.metadata.input_mode !== "typed"
  return (
    <Message align="end" className={cn(animate && "animate-rise")}>
      <MessageContent>
        <Bubble variant="secondary" align="end" className="max-w-[88%]">
          <BubbleContent className="rounded-2xl rounded-br-md px-4 py-3 text-[15px] whitespace-pre-wrap">
            {text}
          </BubbleContent>
        </Bubble>
        {(spoken || caption) && (
          <span className="flex items-center justify-end gap-1 pr-1 text-[11px] text-faint">
            {spoken && <MicIcon className="size-3" />}
            {[spoken && "spoken", caption].filter(Boolean).join(" · ")}
          </span>
        )}
      </MessageContent>
    </Message>
  )
}

function Composer(p: {
  text: string
  setText: (t: string) => void
  busy: boolean
  waiting: boolean
  transcribing: boolean
  optional: boolean
  rec: ReturnType<typeof useRecorder>
  onSend: (a: Action) => void
  onVoice: () => void
}) {
  const hasText = !!p.text.trim()
  const canSend = hasText && !p.busy
  return (
    <div className="shrink-0 bg-gradient-to-t from-background from-70% to-transparent pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto max-w-2xl px-3 sm:px-4">
        <InputGroup className="h-auto rounded-[1.75rem] border-0 bg-card p-2 shadow-card has-disabled:bg-card has-disabled:opacity-100 has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-foreground/10 dark:bg-card">
          {p.rec.recording ? (
            <div
              className="flex min-h-24 w-full items-center gap-4 px-3"
              aria-live="polite"
            >
              <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-rec" />
              <span className="w-12 shrink-0 font-mono text-sm tabular-nums">
                {fmt(p.rec.elapsed)}
              </span>
              <span className="text-sm text-muted-foreground">
                Listening… tap stop when you’re done.
              </span>
            </div>
          ) : (
            <InputGroupTextarea
              value={p.text}
              onChange={(e) => p.setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  if (canSend) p.onSend("answer")
                }
              }}
              rows={3}
              autoFocus
              aria-label="Your answer"
              placeholder="Type your answer, or tap Talk and say it"
              className="max-h-[40dvh] min-h-24 px-3 pt-2 text-base leading-relaxed placeholder:text-faint md:text-base"
            />
          )}
          {p.transcribing && (
            <div className="w-full px-3 pb-1">
              <AiStatus
                state="transcribing"
                states={{
                  transcribing: {
                    label: "Turning your voice into text",
                    active: true,
                  },
                }}
                timer={false}
              />
            </div>
          )}
          <InputGroupAddon align="block-end" className="gap-1 px-0 pb-0">
            <InputGroupButton
              size="sm"
              className="h-11 rounded-full px-3 text-muted-foreground"
              disabled={p.busy}
              onClick={() => p.onSend("skip")}
            >
              {p.optional ? "Skip (optional)" : "Skip"}
            </InputGroupButton>
            <InputGroupButton
              size="sm"
              className="h-11 rounded-full px-3 text-muted-foreground"
              disabled={p.busy}
              onClick={() => p.onSend("dont_know")}
            >
              I don’t know
            </InputGroupButton>
            <span className="flex-1" />
            {hasText && (
              <span className="mr-2 hidden items-center gap-1 text-xs text-faint sm:flex">
                <Kbd>⌘</Kbd>
                <Kbd>Enter</Kbd>
              </span>
            )}
            <InputGroupButton
              size="icon-sm"
              variant={p.rec.recording ? "destructive" : "secondary"}
              className="relative size-11 rounded-full active:scale-[0.96]"
              disabled={p.waiting || p.transcribing}
              onClick={p.rec.recording ? p.rec.stop : p.rec.start}
              aria-label={
                p.rec.recording
                  ? "Stop recording"
                  : "Dictate: record your answer into the box"
              }
              title={p.rec.recording ? "Stop" : "Dictate into the box"}
            >
              <IconSwap
                on={p.rec.recording}
                a={<MicIcon />}
                b={<SquareIcon className="fill-current" />}
              />
            </InputGroupButton>
            {/* One button, two jobs: a spoken conversation when the box is empty, send when it has text. */}
            <button
              type="button"
              disabled={hasText ? !canSend : p.busy}
              onClick={() => (hasText ? p.onSend("answer") : p.onVoice())}
              aria-label={
                hasText
                  ? "Send answer"
                  : "Talk: have a spoken conversation with the interviewer"
              }
              title={hasText ? "Send" : "Talk it through, hands-free"}
              className="flex h-11 shrink-0 items-center justify-center rounded-full bg-primary px-3 text-primary-foreground transition-[opacity,scale] duration-150 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.96] disabled:opacity-25"
            >
              <span className="relative size-5">
                <IconSwap
                  on={hasText}
                  a={<AudioLinesIcon className="size-5" />}
                  b={<ArrowUpIcon className="size-5" />}
                />
              </span>
              <span
                className={cn(
                  "overflow-hidden text-sm font-medium whitespace-nowrap transition-[max-width,opacity,margin] duration-300 ease-soft",
                  hasText
                    ? "mr-0 ml-0 max-w-0 opacity-0"
                    : "mr-1 ml-1.5 max-w-12 opacity-100"
                )}
              >
                Talk
              </span>
            </button>
          </InputGroupAddon>
        </InputGroup>
        <p className="mt-2.5 px-4 text-center text-xs text-pretty text-faint">
          {p.rec.error ??
            "Detail helps most. Please leave out customer names and prices."}
        </p>
      </div>
    </div>
  )
}

/** Cross-fade two icons with scale + blur; both stay mounted so the exit animates too. */
function IconSwap({
  on,
  a,
  b,
}: {
  on: boolean
  a: React.ReactNode
  b: React.ReactNode
}) {
  const cls =
    "absolute inset-0 flex items-center justify-center transition-[opacity,scale,filter] duration-300 ease-soft"
  return (
    <>
      <span
        className={cls}
        style={{
          opacity: on ? 0 : 1,
          scale: on ? 0.25 : 1,
          filter: `blur(${on ? 4 : 0}px)`,
        }}
      >
        {a}
      </span>
      <span
        className={cls}
        style={{
          opacity: on ? 1 : 0,
          scale: on ? 1 : 0.25,
          filter: `blur(${on ? 0 : 4}px)`,
        }}
      >
        {b}
      </span>
    </>
  )
}

function Readback({
  items,
  onConfirm,
}: {
  items: ReadbackItem[]
  onConfirm: (edit: string) => Promise<void>
}) {
  const [edit, setEdit] = useState("")
  const [saving, setSaving] = useState(false)
  return (
    <Card className="animate-rise rounded-[1.75rem] py-7 ring-0 shadow-card sm:py-8">
      <CardHeader className="px-6 sm:px-8">
        <CardTitle className="font-heading text-[1.7rem] leading-tight font-normal tracking-[-0.012em]">
          Here is what you told me.
        </CardTitle>
        <CardDescription className="text-[15px]">
          Did I get that right? Add or fix anything below.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6 px-6 sm:px-8">
        {items.map((it, i) => (
          <div
            key={it.question_id}
            className="animate-rise"
            style={{ "--i": Math.min(i, 6) } as React.CSSProperties}
          >
            <div className="text-sm leading-snug text-pretty text-muted-foreground">
              {it.question}
            </div>
            {it.answers.map((a, n) => (
              <div
                key={n}
                className={n > 0 ? "mt-3 border-l-2 pl-4" : "mt-1.5"}
              >
                {n > 0 && (
                  <div className="mb-1 text-sm text-muted-foreground">
                    {a.q}
                  </div>
                )}
                <div className="text-[15px] leading-relaxed whitespace-pre-wrap">
                  {a.status === "answered" ? (
                    a.a
                  ) : (
                    <span className="text-faint">
                      {a.status === "skipped" ? "Skipped" : "Didn’t know"}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}
        <Textarea
          value={edit}
          onChange={(e) => setEdit(e.target.value)}
          rows={3}
          placeholder="Anything off or missing? Write it here. (Optional)"
          className="mt-2 min-h-24 rounded-2xl border-0 bg-muted px-4 py-3 text-base md:text-base"
        />
      </CardContent>
      <CardFooter className="border-0 bg-transparent px-6 sm:px-8">
        <Button
          className="h-12 w-full gap-2 rounded-full px-8 text-[15px] sm:w-auto"
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            await onConfirm(edit)
            setSaving(false)
          }}
        >
          {saving ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <CheckIcon data-icon="inline-start" />
          )}
          {edit.trim() ? "Save and confirm" : "Yes, that’s right"}
        </Button>
      </CardFooter>
    </Card>
  )
}

function Done({ next }: { next: SessionView["next"] }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  return (
    <Card className="animate-rise items-center rounded-[1.75rem] px-6 py-10 text-center ring-0 shadow-card">
      <span className="flex size-12 items-center justify-center rounded-full bg-ok/12 text-ok">
        <CheckIcon className="size-6" />
      </span>
      <h2 className="font-heading text-[1.9rem] leading-tight tracking-[-0.015em] text-balance">
        Saved. Thank you.
      </h2>
      <p className="-mt-2 max-w-sm text-[15px] text-pretty text-muted-foreground">
        Every answer is stored. Come back any time to do more.
      </p>
      <div className="mt-2 flex flex-col items-center gap-2 sm:flex-row">
        {next && (
          <Button
            className="h-12 gap-2 rounded-full px-6 text-[15px]"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              const { session_id } = await api<{ session_id: string }>(
                "/me/sessions",
                { json: { section: next.section } }
              )
              navigate(`/s/${session_id}`)
            }}
          >
            Continue to {next.section}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        )}
        <Button
          nativeButton={false}
          variant="ghost"
          className="h-12 rounded-full px-6 text-[15px] text-muted-foreground"
          render={<Link to="/home" />}
        >
          {next ? "Back to overview" : "Pick another"}
        </Button>
      </div>
    </Card>
  )
}

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** Unsent answer text survives a reload. */
function useDraft(sessionId: string) {
  const key = `draft:${sessionId}`
  const [text, setText] = useState(() => localStorage.getItem(key) ?? "")
  useEffect(() => {
    if (text) localStorage.setItem(key, text)
    else localStorage.removeItem(key)
  }, [key, text])
  return [text, setText] as const
}

/** MediaRecorder plus a live input level (0–1) for the orb. Calls onDone with the recording when stopped. */
function useRecorder(onDone: (blob: Blob, ms: number) => void) {
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const r = useRef<{
    mr: MediaRecorder
    stream: MediaStream
    ctx: AudioContext
    raf: number
  } | null>(null)
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })

  const cleanup = () => {
    const cur = r.current
    if (!cur) return
    cancelAnimationFrame(cur.raf)
    cur.stream.getTracks().forEach((t) => t.stop())
    void cur.ctx.close()
    r.current = null
    setLevel(0)
  }
  useEffect(() => cleanup, [])

  const stop = () => {
    if (r.current?.mr.state === "recording") r.current.mr.stop()
    setRecording(false)
  }

  const start = async () => {
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
      const mime =
        ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find(
          (t) => MediaRecorder.isTypeSupported(t)
        ) ?? ""
      const mr = new MediaRecorder(
        stream,
        mime ? { mimeType: mime, audioBitsPerSecond: 32_000 } : undefined
      )
      const chunks: Blob[] = []
      const t0 = performance.now()
      mr.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      mr.onstop = () => {
        const ms = Math.round(performance.now() - t0)
        cleanup()
        done.current(
          new Blob(chunks, { type: mr.mimeType || mime || "audio/webm" }),
          ms
        )
      }

      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(analyser)
      const buf = new Uint8Array(analyser.fftSize)
      let last = 0
      const tick = (now: number) => {
        if (!r.current) return
        if (now - last > 60) {
          last = now
          analyser.getByteTimeDomainData(buf)
          let sum = 0
          for (const v of buf) sum += ((v - 128) / 128) ** 2
          setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4))
          setElapsed(now - t0)
          if (now - t0 > MAX_RECORDING_MS) stop()
        }
        r.current.raf = requestAnimationFrame(tick)
      }

      r.current = { mr, stream, ctx, raf: 0 }
      mr.start(1000)
      setElapsed(0)
      setRecording(true)
      r.current.raf = requestAnimationFrame(tick)
    } catch {
      setError(
        "Microphone is blocked. Allow mic access in your browser settings, or type your answer."
      )
      cleanup()
    }
  }

  return { recording, elapsed, level, error, start, stop }
}
