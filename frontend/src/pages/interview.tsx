import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport } from "ai"
import {
  ArrowRightIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  CheckIcon,
  ChevronLeftIcon,
  ListChecksIcon,
  MinusIcon,
  MicIcon,
  PlusIcon,
  SquareIcon,
  XIcon,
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
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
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
  useMessageScroller,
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
  errorText,
  fmtDate,
  prettyName,
  textOf,
  type ChatMessage,
  type Note,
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
      <div className="flex h-page items-center justify-center">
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
  const { messages, setMessages, sendMessage, status, error, regenerate } =
    useChat<ChatMessage>({
      id: view.id,
      messages: view.messages,
      transport,
    })

  const [initialIds] = useState(() => new Set(view.messages.map((m) => m.id)))
  const [confirmed, setConfirmed] = useState(false)
  /** The note typed at the read-back just now, shown on the finished screen. */
  const [saved, setSaved] = useState<Note | null>(null)
  const [transcribing, setTranscribing] = useState(false)
  const [typedClips, setClips] = useState<Clip[]>([])
  const [text, setText] = useDraft(view.id)
  const [voice, setVoice] = useState(false)
  /** Set while they add to their latest answer: the addition's id, kept across retries so it's saved once. */
  const [addId, setAddId] = useState<string | null>(null)
  /** The question list, opened from the header on narrow screens. */
  const [listOpen, setListOpen] = useState(false)
  const [adding, setAdding] = useState(false)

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
  // The greeting opens this sitting, below any earlier ones.
  const firstAssistant = messages.find(
    (m) => m.role === "assistant" && !m.metadata?.earlier
  )
  // Each message's sitting; messages sent from this page carry none and belong with the one before.
  const sittings: string[] = []
  for (const m of messages)
    sittings.push(m.metadata?.sitting ?? sittings.at(-1) ?? "")
  const manySittings = new Set(sittings.filter(Boolean)).size > 1
  const lastAnswer = messages.findLast((m) => m.role === "user")
  const kind = lastAssistant?.metadata?.kind
  const waiting = status === "submitted" || status === "streaming" || adding
  const finished = kind === "done" || confirmed
  const steps = buildSteps(
    view.questions ?? [],
    messages,
    kind === "question" && !waiting && !error
  )
  // Finished here: the notes from before plus the one just saved. Reopened: the server's list has them all.
  const notes = [
    ...(lastAssistant?.metadata?.notes ?? []),
    ...(kind !== "done" && saved ? [saved] : []),
  ]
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
    if (addId && !over) return void (action === "answer" && addMore())
    const body = (over?.text ?? text).trim()
    const clips = over?.clips ?? typedClips
    if (action === "answer" && !body) return
    const stt = sttOf(clips)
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
        input_mode: action === "answer" ? modeOf(body, clips) : null,
        audio_ids: clips.map((c) => c.audio_id),
        stt_text: action === "answer" ? stt : null,
      },
    })
    if (over) return
    setText("")
    setClips([])
  }

  /** Add the box's words to their latest answer; the interviewer then reads the whole answer again. */
  const addMore = async () => {
    const body = text.trim()
    if (!body || !addId) return
    setAdding(true)
    try {
      const r = await api<{ answer: string; message: ChatMessage }>(
        `/sessions/${view.id}/add`,
        {
          json: {
            id: addId,
            text: body,
            input_mode: modeOf(body, typedClips),
            audio_ids: typedClips.map((c) => c.audio_id),
            stt_text: sttOf(typedClips),
          },
        }
      )
      // Their bubble shows the whole answer; the question that was waiting gives way to the one now on the table.
      setMessages((ms) => {
        const out = ms.map((m) =>
          m === lastAnswer
            ? { ...m, parts: [{ type: "text" as const, text: r.answer }] }
            : m
        )
        const i = out.findLastIndex((m) => m.role === "assistant")
        if (i >= 0 && out[i].id !== r.message.id) out[i] = r.message
        return out
      })
      setText("")
      setClips([])
      setAddId(null)
    } catch (e) {
      toast.error(errorText(e, "Couldn’t add that. Try again."), {
        description: "Your words are still in the box.",
      })
    } finally {
      setAdding(false)
    }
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
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <div className="flex h-page flex-col">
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
                {prettyName(view.title)}
              </div>
              {/* Which part of the catalog this is: one subcategory and the category it sits in, or all of a category. */}
              {view.parent ? (
                <div className="truncate text-xs text-muted-foreground">
                  in <span className="text-foreground/80">{view.parent}</span>
                </div>
              ) : isCategory ? (
                <div className="truncate text-xs text-muted-foreground">
                  Whole category
                  {view.subcategories.length > 0 &&
                    ` · ${view.subcategories.length} subcategor${view.subcategories.length === 1 ? "y" : "ies"}`}
                </div>
              ) : (
                <div className="font-mono text-[11px] text-faint">
                  {view.label}
                </div>
              )}
            </div>
            {steps.length > 0 && (
              <Button
                variant="ghost"
                size="icon"
                className="size-11 rounded-full text-muted-foreground lg:hidden"
                onClick={() => setListOpen(true)}
                aria-label="Questions in this part"
              >
                <ListChecksIcon />
              </Button>
            )}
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

        <div className="flex min-h-0 flex-1">
          {/* Where they are in this part: every question, its follow-ups, and what's done. */}
          {steps.length > 0 && (
            <aside className="hidden w-80 shrink-0 [scrollbar-width:thin] overflow-y-auto border-r border-border/60 px-4 pt-8 pb-10 lg:block">
              <QuestionList steps={steps} />
            </aside>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <MessageScroller className="min-h-0 flex-1">
              <MessageScrollerViewport>
                <MessageScrollerContent className="mx-auto w-full max-w-2xl gap-8 px-5 pt-10 pb-10 sm:px-6">
                  {messages.map((m, i) => {
                    const k = m.metadata?.kind
                    if (
                      m.role === "assistant" &&
                      (k === "done" || (k === "readback" && confirmed))
                    )
                      return null
                    const isNew = !initialIds.has(m.id)
                    const newSitting =
                      manySittings &&
                      !!sittings[i] &&
                      sittings[i] !== sittings[i - 1]
                    return [
                      newSitting && (
                        <MessageScrollerItem
                          key={`sitting-${sittings[i]}`}
                          messageId={`sitting-${sittings[i]}`}
                        >
                          <SittingLine at={sittings[i]} />
                        </MessageScrollerItem>
                      ),
                      <MessageScrollerItem
                        key={m.id}
                        messageId={m.id}
                        // Only answers sent now: the scroller jumps back to the first anchor it hasn't handled, which
                        // would be the oldest answer of a conversation reopened from earlier.
                        scrollAnchor={m.role === "user" && isNew}
                      >
                        {m.role === "user" ? (
                          <Answer
                            m={m}
                            animate={isNew}
                            adding={m === lastAnswer && !!addId}
                            onAdd={
                              m === lastAnswer &&
                              !m.metadata?.earlier &&
                              kind === "question" &&
                              !waiting &&
                              !addId &&
                              !error &&
                              (m.metadata?.action ?? "answer") === "answer"
                                ? () => setAddId(crypto.randomUUID())
                                : undefined
                            }
                          />
                        ) : k === "readback" ? (
                          <Readback
                            items={m.metadata?.readback ?? []}
                            notes={m.metadata?.notes ?? []}
                            onConfirm={async (edit) => {
                              const r = await api<{ ok: boolean }>(
                                `/sessions/${view.id}/confirm`,
                                { json: { edit } }
                              ).catch(() => ({ ok: false }))
                              if (!r.ok)
                                return void toast.error(
                                  "Couldn’t save. Try again."
                                )
                              if (edit.trim())
                                setSaved({
                                  text: edit.trim(),
                                  at: new Date().toISOString(),
                                })
                              setConfirmed(true)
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
                      </MessageScrollerItem>,
                    ]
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
                      <Done next={view.next} notes={notes} />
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

            {kind === "question" && !error && (
              <Composer
                text={text}
                setText={setText}
                busy={waiting || transcribing || rec.recording}
                waiting={waiting}
                transcribing={transcribing}
                optional={!!lastAssistant?.metadata?.optional}
                closing={
                  !!lastAssistant?.metadata?.closing &&
                  lastAssistant.metadata.turn_type === "main"
                }
                rec={rec}
                onSend={send}
                onVoice={() => setVoice(true)}
                adding={!!addId}
                onCancelAdd={() => setAddId(null)}
              />
            )}
          </div>
        </div>
        <Dialog open={listOpen} onOpenChange={setListOpen}>
          <DialogContent
            className="max-h-[80dvh] overflow-y-auto p-3 pt-4 sm:max-w-md"
            // Focus (and so show) the question on screen now, not the first one.
            initialFocus={() =>
              document.querySelector<HTMLElement>(
                '[role="dialog"] [aria-current="step"]'
              )
            }
          >
            <DialogTitle className="sr-only">
              Questions in this part
            </DialogTitle>
            <QuestionList steps={steps} onPick={() => setListOpen(false)} />
          </DialogContent>
        </Dialog>
        {voice && (
          <Suspense
            fallback={
              <div className="fixed inset-x-0 top-0 bottom-(--footer-space) z-50 flex items-center justify-center bg-background">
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
    </MessageScrollerProvider>
  )
}

type StepState = "done" | "skipped" | "dont_know" | "current" | "todo"
type Step = {
  id: string
  /** What the list shows: the question, a key attribute's name, or "Anything else?". */
  label: string
  kind: "question" | "attribute" | "closing"
  /** Its number in "Question n of N"; "anything else?" rounds have none. */
  n?: number
  state: StepState
  /** Where it was asked in the chat, to scroll back to. */
  at?: string
  follow: { at: string; text: string; state: StepState }[]
}

/**
 * The part's questions in asking order, each with its state and the follow-ups asked under it, read from the
 * conversation (every sitting) so it changes with each answer. "Anything else?" rounds join at the end.
 */
function buildSteps(
  questions: { id: string; text: string; attribute?: string }[],
  messages: ChatMessage[],
  live: boolean
): Step[] {
  const steps = new Map<string, Step>(
    questions.map((q, i) => [
      q.id,
      {
        id: q.id,
        label: q.attribute ?? q.text,
        kind: q.attribute ? "attribute" : "question",
        n: i + 1,
        state: "todo",
        follow: [],
      },
    ])
  )
  messages.forEach((m, i) => {
    const md = m.metadata
    if (m.role !== "assistant" || md?.kind !== "question" || !md.question_id)
      return
    const reply = messages[i + 1]?.role === "user" ? messages[i + 1] : null
    const action = reply?.metadata?.action ?? "answer"
    // A side remark ("what do you mean?") leaves the question open: it is asked again.
    if (reply && action === "aside") return
    const state: StepState | null = reply
      ? action === "skip"
        ? "skipped"
        : action === "dont_know"
          ? "dont_know"
          : "done"
      : live && i === messages.length - 1
        ? "current"
        : null
    if (!state) return
    const text = md.question ?? textOf(m)
    let step = steps.get(md.question_id)
    if (!step) {
      // An "anything else?" round, or a question no longer in the list.
      step = {
        id: md.question_id,
        label: md.closing ? "Anything else?" : text,
        kind: md.closing ? "closing" : "question",
        state: "todo",
        follow: [],
      }
      steps.set(md.question_id, step)
    }
    if (md.turn_type === "follow_up" || md.turn_type === "more_detail")
      step.follow.push({ at: m.id, text, state })
    else {
      step.state = state
      step.at ??= m.id
    }
  })
  return [...steps.values()]
}

const GROUPS: { kind: Step["kind"]; title?: string }[] = [
  { kind: "question" },
  { kind: "attribute", title: "Key attributes" },
  { kind: "closing", title: "Before we finish" },
]

/** Where they are in this part: one timeline of its questions, the one on screen lifted out, follow-ups under each. */
function QuestionList({
  steps,
  onPick,
}: {
  steps: Step[]
  /** Set in the phone pop-up: picking a question closes it. */
  onPick?: () => void
}) {
  const { scrollToMessage } = useMessageScroller()
  // Keep the question on screen now in view as the list grows.
  const hereRef = useRef<HTMLLIElement>(null)
  const isHere = (s: Step) =>
    s.state === "current" || s.follow.some((f) => f.state === "current")
  const hereKey = steps.find(isHere)?.id
  useEffect(() => {
    // A frame later: the phone pop-up is still being laid out when the list mounts.
    const id = requestAnimationFrame(() =>
      hereRef.current?.scrollIntoView({ block: "nearest" })
    )
    return () => cancelAnimationFrame(id)
  }, [hereKey])
  const numbered = steps.filter((s) => s.n)
  const done = numbered.filter(
    (s) => s.state !== "todo" && s.state !== "current"
  ).length
  const go = (at?: string) => {
    if (!at) return
    const jump = () =>
      scrollToMessage(at, { behavior: "smooth", align: "start" })
    if (!onPick) return void jump()
    onPick() // the pop-up closes first: scrolling during its close animation lands short
    setTimeout(jump, 200)
  }

  return (
    // min-w-0: inside the pop-up's grid the list would otherwise grow to its longest line instead of wrapping.
    <nav aria-label="Questions in this part" className="min-w-0">
      {/* In the phone pop-up, the count stays clear of the close button. */}
      <div
        className={cn(
          "flex items-baseline justify-between gap-3 px-3 pb-3",
          onPick && "pr-10"
        )}
      >
        <h2 className="font-heading text-xl tracking-[-0.01em]">Questions</h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          {done} of {numbered.length} done
        </span>
      </div>
      {GROUPS.map(({ kind, title }) => {
        const group = steps.filter((s) => s.kind === kind)
        if (!group.length) return null
        return (
          <div key={kind}>
            {title && (
              <h3 className="px-3 pt-5 pb-1.5 text-xs font-medium text-muted-foreground">
                {title}
              </h3>
            )}
            <ol className="flex flex-col gap-0.5">
              {group.map((s, i) => {
                const here = isHere(s)
                const finished = s.state !== "todo" && s.state !== "current"
                return (
                  <li
                    key={s.id}
                    ref={here ? hereRef : undefined}
                    className={cn(
                      "relative rounded-2xl transition-[background-color,box-shadow] duration-200",
                      here && (onPick ? "bg-muted/70" : "bg-card shadow-card")
                    )}
                  >
                    {/* The line to the next question: green once this one is behind them. */}
                    {i < group.length - 1 && (
                      <span
                        aria-hidden
                        className={cn(
                          "absolute top-9 -bottom-3 left-[23.5px] w-px",
                          finished ? "bg-ok/40" : "bg-border"
                        )}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => go(s.at)}
                      disabled={!s.at}
                      aria-current={here ? "step" : undefined}
                      className={cn(
                        "flex min-h-11 w-full items-start gap-3 rounded-2xl px-3 py-2 text-left transition-[background-color] duration-150 disabled:cursor-default",
                        !here && "enabled:hover:bg-muted/60"
                      )}
                    >
                      <StepNode step={s} />
                      <span
                        className={cn(
                          "min-w-0 flex-1 pt-0.5 text-[13.5px] leading-snug text-pretty",
                          s.kind === "question" ? "line-clamp-2" : "truncate",
                          here
                            ? "font-medium text-foreground"
                            : s.state === "done"
                              ? "text-foreground/80"
                              : "text-muted-foreground"
                        )}
                        title={s.label}
                      >
                        {s.label}
                      </span>
                    </button>
                    {s.follow.length > 0 && (
                      <ul className="flex flex-col gap-1 pr-3 pb-2.5 pl-[3.25rem]">
                        {s.follow.map((f) => (
                          <li
                            key={f.at}
                            title={f.text}
                            className={cn(
                              "flex items-center gap-2 text-xs",
                              f.state === "current"
                                ? "font-medium text-foreground"
                                : "text-muted-foreground"
                            )}
                          >
                            <span
                              aria-hidden
                              className={cn(
                                "size-1.5 shrink-0 rounded-full",
                                f.state === "current"
                                  ? "bg-brand"
                                  : f.state === "done"
                                    ? "bg-ok/60"
                                    : "bg-border"
                              )}
                            />
                            <span className="truncate">{f.text}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ol>
          </div>
        )
      })}
    </nav>
  )
}

/** Done (tick), on screen now (red, with its number), skipped (dash), didn't know (?), or still to come (numbered ring). */
function StepNode({ step }: { step: Step }) {
  const label = {
    done: "Answered",
    current: "On screen now",
    skipped: "Skipped",
    dont_know: "Didn’t know",
    todo: "Not asked yet",
  }[step.state]
  // A question without a number ("anything else?") gets a dot instead.
  const mark = step.n ?? (
    <span
      className={cn(
        "size-1.5 rounded-full",
        step.state === "current" ? "bg-white" : "bg-border"
      )}
    />
  )
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "relative z-[1] grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-medium tabular-nums",
        {
          done: "bg-ok-soft text-ok",
          current:
            "bg-brand text-white shadow-[0_0_0_4px_color-mix(in_oklch,var(--brand)_14%,transparent)]",
          skipped: "bg-muted text-muted-foreground",
          dont_know: "bg-muted text-muted-foreground",
          todo: "bg-background text-muted-foreground ring-1 ring-border ring-inset",
        }[step.state]
      )}
    >
      {step.state === "done" ? (
        <CheckIcon className="size-3.5" strokeWidth={2.75} />
      ) : step.state === "skipped" ? (
        <MinusIcon className="size-3.5" strokeWidth={2.75} />
      ) : step.state === "dont_know" ? (
        "?"
      ) : (
        mark
      )}
    </span>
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
      : md.turn_type === "main" && md.closing
        ? "Before we finish"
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

function Answer({
  m,
  animate,
  adding,
  onAdd,
}: {
  m: ChatMessage
  animate: boolean
  /** The box is adding to this answer now. */
  adding?: boolean
  /** Shown under their latest answer while the next question waits. */
  onAdd?: () => void
}) {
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
          <BubbleContent
            className={cn(
              "rounded-2xl rounded-br-md px-4 py-3 text-[15px] whitespace-pre-wrap transition-shadow duration-200",
              adding && "ring-2 ring-brand/40"
            )}
          >
            {text}
          </BubbleContent>
        </Bubble>
        {(spoken || caption || onAdd) && (
          <span className="flex items-center justify-end gap-1 pr-1 text-[11px] text-faint">
            {spoken && <MicIcon className="size-3" />}
            {[spoken && "spoken", caption].filter(Boolean).join(" · ")}
            {onAdd && (
              <button
                type="button"
                onClick={onAdd}
                className="-my-2 ml-1 inline-flex h-10 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-[color,scale] duration-150 hover:text-foreground active:scale-[0.96]"
              >
                <PlusIcon className="size-3.5" />
                Add more
              </button>
            )}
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
  /** "Anything else?": Skip reads as "That's all", and there is nothing not to know. */
  closing: boolean
  rec: ReturnType<typeof useRecorder>
  onSend: (a: Action) => void
  onVoice: () => void
  /** Adding to their latest answer: the words go there instead of answering the question. */
  adding: boolean
  onCancelAdd: () => void
}) {
  const hasText = !!p.text.trim()
  const canSend = hasText && !p.busy
  return (
    <div className="shrink-0 bg-gradient-to-t from-background from-70% to-transparent pt-3 pb-4">
      <div className="mx-auto max-w-2xl px-3 sm:px-4">
        <InputGroup className="h-auto rounded-[1.75rem] border-0 bg-card p-2 shadow-card has-disabled:bg-card has-disabled:opacity-100 has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-foreground/10 dark:bg-card">
          {p.adding && (
            <div className="flex w-full items-center gap-2 pl-3">
              <PlusIcon className="size-4 shrink-0 text-brand" />
              <span className="flex-1 text-sm font-medium">
                Adding to your last answer
              </span>
              <InputGroupButton
                size="sm"
                className="h-10 rounded-full px-3 text-muted-foreground"
                disabled={p.waiting}
                onClick={p.onCancelAdd}
              >
                <XIcon />
                Cancel
              </InputGroupButton>
            </div>
          )}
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
              key={p.adding ? "adding" : "answer"}
              aria-label={
                p.adding ? "What to add to your answer" : "Your answer"
              }
              placeholder={
                p.adding
                  ? "Type what you’d like to add, or tap the mic and say it"
                  : "Type your answer, or tap Talk and say it"
              }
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
              className={cn(
                "h-11 rounded-full px-3 text-muted-foreground",
                p.adding && "hidden"
              )}
              disabled={p.busy}
              onClick={() => p.onSend("skip")}
            >
              {p.closing
                ? "That’s all"
                : p.optional
                  ? "Skip (optional)"
                  : "Skip"}
            </InputGroupButton>
            {!p.closing && !p.adding && (
              <InputGroupButton
                size="sm"
                className="h-11 rounded-full px-3 text-muted-foreground"
                disabled={p.busy}
                onClick={() => p.onSend("dont_know")}
              >
                I don’t know
              </InputGroupButton>
            )}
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
              disabled={hasText ? !canSend : p.busy || p.adding}
              onClick={() => (hasText ? p.onSend("answer") : p.onVoice())}
              aria-label={
                p.adding
                  ? "Add to your answer"
                  : hasText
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

/** Where a sitting on this part starts: its day and time, between the earlier conversation and the next. */
function SittingLine({ at }: { at: string }) {
  const d = new Date(at)
  const days = Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) /
      86_400_000
  )
  const time = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  })
  const label =
    days === 0
      ? `Today, ${time}`
      : days === 1
        ? `Yesterday, ${time}`
        : fmtDate(at)
  return (
    <div
      role="separator"
      aria-label={`Sitting from ${label}`}
      className="flex items-center gap-3 text-xs text-faint tabular-nums"
    >
      <span className="h-px flex-1 bg-border" />
      {label}
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** What speech-to-text heard in these recordings, before any edits. */
const sttOf = (clips: Clip[]) =>
  clips
    .map((c) => c.text)
    .filter(Boolean)
    .join(" ")
    .trim() || null

/** Typed, spoken (sent exactly as heard) or both. */
const modeOf = (body: string, clips: Clip[]) => {
  const stt = sttOf(clips)
  return !clips.length ? "typed" : stt && body === stt ? "voice" : "mixed"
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

/** The person's own notes on this part, each with when it was saved, so they can see every one was kept. */
function Notes({ notes, title }: { notes: Note[]; title: string }) {
  return (
    <div className="flex w-full flex-col gap-2 text-left">
      <div className="text-sm font-medium">{title}</div>
      {notes.map((n, i) => (
        <figure key={i} className="rounded-2xl bg-muted px-4 py-3">
          <blockquote className="text-[15px] leading-relaxed whitespace-pre-wrap">
            {n.text}
          </blockquote>
          <figcaption className="mt-1 text-xs text-muted-foreground">
            Saved {fmtDate(n.at)}
          </figcaption>
        </figure>
      ))}
    </div>
  )
}

function Readback({
  items,
  notes,
  onConfirm,
}: {
  items: ReadbackItem[]
  notes: Note[]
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
            key={`${it.question_id}-${i}`}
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
        {notes.length > 0 && <Notes notes={notes} title="Your notes so far" />}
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

function Done({ next, notes }: { next: SessionView["next"]; notes: Note[] }) {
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
        {notes.length > 0
          ? "Every answer and note is stored, and the project team reads every note. Come back any time to do more."
          : "Every answer is stored. Come back any time to do more."}
      </p>
      {notes.length > 0 && (
        <div className="w-full max-w-md">
          <Notes
            notes={notes}
            title={notes.length === 1 ? "Your note" : "Your notes"}
          />
        </div>
      )}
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
