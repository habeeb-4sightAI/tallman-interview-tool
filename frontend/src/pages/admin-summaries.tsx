import {
  ArrowRightIcon,
  BanIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  HashIcon,
  KeyRoundIcon,
  MessageSquareQuoteIcon,
  SparklesIcon,
  TagsIcon,
  TriangleAlertIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react"
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Link, useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Select } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  api,
  type AskAnswer,
  type CategorySummaries,
  type Overview,
  type RepDetail,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  CARD,
  errorText,
  plural,
  rise,
  shortDate,
  TurnView,
  useLoad,
} from "@/pages/admin"

const PRESS =
  "transition-[background-color,color,scale] duration-150 active:scale-[0.96]"
const MAX_RESEARCH = 20000
const summaries = (n: number) => `${n} ${n === 1 ? "summary" : "summaries"}`
const people = (n: number) => (n === 1 ? "1 person" : `${n} people`)

const copy = async (text: string) => {
  await navigator.clipboard.writeText(text)
  toast.success("Copied.")
}

// ── Reading the AI's text ─────────────────────────────────────

type Block = { label: string; text: string; items: string[][] }

/**
 * The AI's text as labelled blocks: a "Label:" line (alone, or starting a
 * paragraph) opens a block; "- a | b | c" lines are its items. Text that
 * doesn't follow that shape (an edited prompt) stays plain text.
 */
function blocks(text: string): Block[] {
  const out: Block[] = []
  let cur: Block | null = null
  let blank = true
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (!line) {
      blank = true
      continue
    }
    const m = /^([A-Z][^:|\n]{1,60}):\s*(.*)$/.exec(line)
    if (m && !line.startsWith("- ") && (blank || !m[2] || !cur)) {
      cur = { label: m[1], text: m[2], items: [] }
      out.push(cur)
    } else if (line.startsWith("- ") && cur) {
      cur.items.push(
        line
          .slice(2)
          .split(/\s+\|\s+/)
          .map((x) => x.trim())
      )
    } else if (cur) {
      cur.text += (cur.text ? "\n" : "") + line
    } else {
      cur = { label: "", text: line, items: [] }
      out.push(cur)
    }
    blank = false
  }
  return out
}

const tags = (text: string) =>
  text
    .split(/,\s+/)
    .map((k) => k.trim().replace(/\.$/, ""))
    .filter(Boolean)

const unquote = (s: string) => s.replace(/^["“]|["”]$/g, "")

// ── Pieces ────────────────────────────────────────────────────

function Tag({ children, strong }: { children: ReactNode; strong?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-1 text-[13px] leading-none",
        strong
          ? "bg-foreground font-medium text-background"
          : "bg-muted text-foreground"
      )}
    >
      {children}
    </span>
  )
}

function BlockTitle({
  icon: Icon,
  children,
  count,
}: {
  icon: LucideIcon
  children: ReactNode
  count?: number
}) {
  return (
    <h4 className="flex items-center gap-2 text-sm font-medium">
      <span className="flex size-7 items-center justify-center rounded-full bg-muted">
        <Icon className="size-3.5 text-muted-foreground" />
      </span>
      {children}
      {count ? (
        <span className="text-xs font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      ) : null}
    </h4>
  )
}

const Prose = ({ children }: { children: ReactNode }) => (
  <p className="max-w-[75ch] text-[15px] leading-relaxed text-pretty whitespace-pre-wrap">
    {children}
  </p>
)

/** One block, drawn by what it is: names, terms, requests, lookalikes, keywords, or plain text. */
function BlockView({ b }: { b: Block }) {
  const label = b.label.toLowerCase()
  const n = b.items.length

  if (label.startsWith("keyword"))
    return (
      <section className="flex flex-col gap-3">
        <BlockTitle icon={HashIcon} count={tags(b.text).length}>
          Keywords
        </BlockTitle>
        <div className="flex flex-wrap gap-1.5">
          {tags(b.text).map((k) => (
            <Tag key={k}>{k}</Tag>
          ))}
        </div>
      </section>
    )

  // Plain "- " lines without "|" parts (older summaries): a simple list.
  if (n && b.items.every((it) => it.length === 1))
    return (
      <section className="flex flex-col gap-2">
        <BlockTitle icon={BookOpenIcon}>{b.label}</BlockTitle>
        {b.text && <Prose>{b.text}</Prose>}
        <ul className="flex max-w-[75ch] list-disc flex-col gap-1.5 pl-5 text-[15px] leading-relaxed text-pretty marker:text-faint">
          {b.items.map(([line], i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </section>
    )

  if (n && label.includes("call"))
    return (
      <section className="flex flex-col gap-3">
        <BlockTitle icon={TagsIcon} count={n}>
          {b.label}
        </BlockTitle>
        {b.text && (
          <p className="max-w-[75ch] text-sm text-pretty text-muted-foreground">
            {b.text}
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {b.items.map(([name, ...note], i) => (
            <div key={i} className="rounded-2xl bg-muted/70 px-4 py-3">
              <div className="flex flex-wrap gap-1.5">
                {tags(name).map((t) => (
                  <Tag key={t} strong>
                    {t}
                  </Tag>
                ))}
              </div>
              {note.length > 0 && (
                <p className="mt-2 text-sm text-pretty text-muted-foreground">
                  {note.join(" · ")}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>
    )

  if (n && label.includes("request"))
    return (
      <section className="flex flex-col gap-3">
        <BlockTitle icon={MessageSquareQuoteIcon} count={n}>
          {b.label}
        </BlockTitle>
        {b.text && (
          <p className="max-w-[75ch] text-sm text-pretty text-muted-foreground">
            {b.text}
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {b.items.map(([said, ...to], i) => (
            <div key={i} className="flex flex-col gap-2">
              <p className="self-start rounded-2xl rounded-bl-md bg-muted px-4 py-2.5 text-[15px] text-pretty">
                “{unquote(said)}”
              </p>
              {to.length > 0 && (
                <p className="flex items-start gap-1.5 pl-2 text-sm text-muted-foreground">
                  <ArrowRightIcon className="mt-0.5 size-3.5 shrink-0" />
                  <span className="text-pretty">{to.join(" · ")}</span>
                </p>
              )}
            </div>
          ))}
        </div>
      </section>
    )

  if (n && label.includes("not this"))
    return (
      <section className="flex flex-col gap-3">
        <BlockTitle icon={BanIcon} count={n}>
          {b.label}
        </BlockTitle>
        {b.text && (
          <p className="max-w-[75ch] text-sm text-pretty text-muted-foreground">
            {b.text}
          </p>
        )}
        <div className="flex flex-col divide-y rounded-2xl border">
          {b.items.map(([what, where, ...why], i) => (
            <div
              key={i}
              className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1fr)] sm:items-center"
            >
              <span className="text-[15px] text-pretty">{what}</span>
              {where ? (
                <span className="flex items-center gap-1.5">
                  <ArrowRightIcon className="size-3.5 text-muted-foreground" />
                  <Tag strong>{where}</Tag>
                </span>
              ) : (
                <span />
              )}
              <span className="text-sm text-pretty text-muted-foreground">
                {why.join(" · ")}
              </span>
            </div>
          ))}
        </div>
      </section>
    )

  if (n)
    return (
      <section className="flex flex-col gap-3">
        <BlockTitle
          icon={label.includes("term") ? KeyRoundIcon : TagsIcon}
          count={n}
        >
          {b.label}
        </BlockTitle>
        {b.text && (
          <p className="max-w-[75ch] text-sm text-pretty text-muted-foreground">
            {b.text}
          </p>
        )}
        <dl className="flex flex-col divide-y rounded-2xl border">
          {b.items.map(([term, ...note], i) => (
            <div
              key={i}
              className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]"
            >
              <dt className="flex flex-wrap gap-1.5">
                {tags(term).map((t) => (
                  <Tag key={t}>{t}</Tag>
                ))}
              </dt>
              <dd className="text-sm text-pretty text-muted-foreground">
                {note.join(" · ")}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    )

  return (
    <section className="flex flex-col gap-2">
      {b.label && (
        <BlockTitle
          icon={label.includes("what it does") ? WrenchIcon : BookOpenIcon}
        >
          {b.label}
        </BlockTitle>
      )}
      <Lead text={b.text} />
    </section>
  )
}

/** A long paragraph: its first two sentences, the rest behind "Read more". */
function Lead({ text }: { text: string }) {
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z"“])/)
  if (sentences.length <= 3) return <Prose>{text}</Prose>
  return (
    <>
      <Prose>{sentences.slice(0, 2).join(" ")}</Prose>
      <Fold label="Read more">
        <Prose>{sentences.slice(2).join(" ")}</Prose>
      </Fold>
    </>
  )
}

/** The story at a glance: how many of each it holds. */
function Counts({ bs }: { bs: Block[] }) {
  const count = (test: (l: string) => boolean) =>
    bs.find((b) => test(b.label.toLowerCase()))?.items.length ?? 0
  const kw = bs.find((b) => b.label.toLowerCase().startsWith("keyword"))
  const stats = [
    [count((l) => l.includes("call")), "names customers use"],
    [count((l) => l.includes("term")), "key terms"],
    [count((l) => l.includes("request")), "example requests"],
    [count((l) => l.includes("not this")), "lookalikes ruled out"],
    [kw ? tags(kw.text).length : 0, "keywords"],
  ] as const
  if (stats.every(([v]) => !v)) return null
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {stats.map(([v, l]) => (
        <div key={l} className="rounded-2xl bg-muted/70 px-4 py-3">
          <div className="font-heading text-2xl tabular-nums">{v}</div>
          <div className="text-xs text-muted-foreground">{l}</div>
        </div>
      ))}
    </div>
  )
}

/** An answer's first line "Category: X" (asked for by the Answering prompt), its first paragraph, and the rest. */
function picked(text: string | null) {
  const m = text ? /^\s*Category:\s*(.+)\n?([\s\S]*)$/.exec(text) : null
  const category = m ? m[1].trim().replace(/\.$/, "") : null
  const body = (m ? m[2] : (text ?? "")).trim()
  const cut = body.search(/\n\s*\n/)
  return {
    category,
    lead: cut < 0 ? body : body.slice(0, cut).trim(),
    more: cut < 0 ? "" : body.slice(cut).trim(),
  }
}

function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-sm font-medium text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronDownIcon className="size-4 -rotate-90 transition-transform duration-150 group-open:rotate-0" />
        {label}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  )
}

// ── Page ──────────────────────────────────────────────────────

/**
 * One story per category (everyone's answers plus research notes), one summary
 * per person, and a box that asks both the same question side by side.
 */
export function AdminSummaries() {
  const [params, setParams] = useSearchParams()
  const c = params.get("c") ?? ""
  const who = params.get("p") ?? ""
  const [o] = useLoad<Overview>("/admin/overview")
  const [data, reload] = useLoad<CategorySummaries>(
    c ? `/admin/summaries/${encodeURIComponent(c)}` : null
  )
  const view = data?.id === c ? data : null
  const person = view?.people.find((x) => x.rep_id === who)

  return (
    <main>
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">Summaries</h1>
        <p className="mt-2 max-w-3xl text-[15px] text-pretty text-muted-foreground">
          For each category: one story written from everyone’s answers plus
          research notes, one summary per person, and a test that asks both the
          same customer question.
        </p>
      </header>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Select
          value={c}
          onValueChange={(v) => setParams(v ? { c: v } : {})}
          aria-label="Category"
          className="w-full sm:w-80"
          options={[
            { value: "", label: "Pick a category" },
            ...(o?.categories ?? []).map((x) => ({
              value: x.id,
              label: x.started ? `${x.name} · ${people(x.started)}` : x.name,
            })),
          ]}
        />
        {view && (
          <div className="flex flex-wrap gap-1.5">
            {view.people.length ? (
              <Select
                value={person ? who : ""}
                onValueChange={(v) => setParams(v ? { c, p: v } : { c })}
                aria-label="Person"
                size="sm"
                className="w-auto min-w-48"
                options={[
                  {
                    value: "",
                    label: `${people(view.people.length)} answered`,
                  },
                  ...view.people.map((x) => ({
                    value: x.rep_id,
                    label: `${x.name} · ${plural(x.answers, "answer")}`,
                  })),
                ]}
              />
            ) : (
              <Tag>Nobody answered yet</Tag>
            )}
            <Tag>{summaries(view.people.filter((p) => p.summary).length)}</Tag>
            <Tag>{view.story ? "Story written" : "No story yet"}</Tag>
          </div>
        )}
      </div>

      {!c && (
        <p className="mt-10 text-muted-foreground">
          Pick a category to see its story and summaries.
        </p>
      )}
      {c && !view && <Spinner className="mt-10 text-muted-foreground" />}
      {view && (
        <>
          {person && (
            <PersonAnswers
              key={person.rep_id}
              view={view}
              person={person}
              onClose={() => setParams({ c })}
            />
          )}
          <StoryCard key={`story-${view.id}`} view={view} onChange={reload} />
          <AskCard key={`ask-${view.id}`} view={view} />
          <PeopleSection
            key={`people-${view.id}`}
            view={view}
            onChange={reload}
          />
        </>
      )}
      {!c && <AskCard view={null} />}
    </main>
  )
}

function SectionTitle({ title, note }: { title: string; note: string }) {
  return (
    <div className="max-w-2xl">
      <h2 className="font-heading text-2xl">{title}</h2>
      <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{note}</p>
    </div>
  )
}

/** The category story, and the research notes it was written from (folded away once there). */
function StoryCard({
  view,
  onChange,
}: {
  view: CategorySummaries
  onChange: () => void
}) {
  const [draft, setDraft] = useState(view.research)
  const [saving, setSaving] = useState(false)
  const [writing, setWriting] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  // Grow the box to its whole text. CSS field-sizing does this in Chrome only; elsewhere the box
  // stayed five lines tall and the notes looked cut off.
  const fit = () => {
    const el = box.current
    if (!el || !el.offsetParent) return // folded away: measured again on open
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight + 2}px`
  }
  useLayoutEffect(fit, [draft])
  const dirty = draft.trim() !== view.research
  const tooLong = draft.length > MAX_RESEARCH
  const canWrite = view.people.length > 0 || !!view.research
  const bs = view.story ? blocks(view.story.text) : []

  const save = async () => {
    setSaving(true)
    try {
      await api(`/admin/categories/${encodeURIComponent(view.id)}/research`, {
        method: "PUT",
        json: { text: draft },
      })
      toast.success("Research notes saved.")
      onChange()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t save. Try again."))
    } finally {
      setSaving(false)
    }
  }

  const write = async () => {
    setWriting(true)
    try {
      await api(`/admin/stories/${encodeURIComponent(view.id)}`, { json: {} })
      toast.success("Story written.")
      onChange()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t write the story. Try again."))
    } finally {
      setWriting(false)
    }
  }

  return (
    <Card
      className={cn(CARD, "mt-8 animate-rise gap-7 px-6 py-6 sm:px-8")}
      style={rise(1)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SectionTitle
          title={`${view.name} story`}
          note={
            view.story
              ? `Written ${shortDate(view.story.written_at)} from ${[
                  view.people.length &&
                    `${people(view.people.length)}’s answers`,
                  view.research && "the research notes",
                ]
                  .filter(Boolean)
                  .join(" and ")}.`
              : "What it does, what customers call it, key terms, how requests sound, and what it’s not."
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          {view.story?.stale && (
            <Badge variant="secondary">New answers or notes since</Badge>
          )}
          {view.story && (
            <Button
              variant="ghost"
              className={cn("h-10 rounded-full px-3.5", PRESS)}
              onClick={() => copy(view.story!.text)}
            >
              <CopyIcon data-icon="inline-start" />
              Copy
            </Button>
          )}
          <Button
            className={cn("h-10 rounded-full px-4", PRESS)}
            disabled={!canWrite || dirty || writing}
            onClick={write}
          >
            {writing ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <BookOpenIcon data-icon="inline-start" />
            )}
            {writing ? "Writing…" : view.story ? "Write again" : "Write story"}
          </Button>
        </div>
      </div>

      {view.story ? (
        <>
          <Counts bs={bs} />
          {bs.map((b, i) => (
            <BlockView key={i} b={b} />
          ))}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {canWrite
            ? "Not written yet. Add research notes below if you have them, then Write story."
            : "Add research notes below, or wait for answers, to write a story."}
        </p>
      )}

      <details
        className="group rounded-2xl bg-muted/60 px-4 py-3"
        open={!view.research || dirty}
        onToggle={fit}
      >
        <summary className="flex cursor-pointer list-none items-center gap-1 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
          <ChevronDownIcon className="size-4 -rotate-90 text-muted-foreground transition-transform duration-150 group-open:rotate-0" />
          Research notes
          <span className="font-normal text-muted-foreground">
            {view.research
              ? `· ${view.research.length.toLocaleString("en-US")} characters`
              : "· none yet"}
          </span>
        </summary>
        <p className="mt-2 text-sm text-pretty text-muted-foreground">
          What this category’s products are and do, from the catalog or product
          sheets. The story takes what the category is from these notes, and how
          customers talk from the answers.
        </p>
        <Textarea
          ref={box}
          aria-label="Research notes"
          placeholder="Product names, ratings, how they’re used, and which lookalike products belong to other categories."
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-invalid={tooLong || undefined}
          className="mt-3 field-sizing-fixed min-h-32 resize-y overflow-hidden rounded-xl bg-background"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            className={cn("h-10 rounded-full px-4", PRESS)}
            disabled={!dirty || tooLong || saving}
            onClick={save}
          >
            {saving && <Spinner data-icon="inline-start" />}
            Save notes
          </Button>
          <span
            className={cn(
              "ml-auto text-xs tabular-nums",
              tooLong ? "text-destructive" : "text-muted-foreground"
            )}
          >
            {dirty
              ? "Save the notes before writing the story"
              : `${draft.length.toLocaleString("en-US")} / ${MAX_RESEARCH.toLocaleString("en-US")}`}
          </span>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          How the story is written is the Story prompt under{" "}
          <Link
            to="/admin/prompt?p=story"
            className="underline underline-offset-4 hover:text-foreground"
          >
            Prompt
          </Link>
          .
        </p>
      </details>
    </Card>
  )
}

/** The same question answered from the summaries and from the stories, side by side. */
function AskCard({ view }: { view: CategorySummaries | null }) {
  const [question, setQuestion] = useState("")
  const [everywhere, setEverywhere] = useState(true)
  const [asking, setAsking] = useState(false)
  const [answer, setAnswer] = useState<({ q: string } & AskAnswer) | null>(null)
  const scoped = !!view && !everywhere

  const ask = async () => {
    const q = question.trim()
    setAsking(true)
    try {
      const r = await api<AskAnswer>("/admin/ask", {
        json: { question: q, category_id: scoped ? view!.id : null },
      })
      setAnswer({ q, ...r })
    } catch (e) {
      toast.error(errorText(e, "Couldn’t get an answer. Try again."))
    } finally {
      setAsking(false)
    }
  }

  const sides = answer
    ? [
        {
          title: "From the summaries",
          none: "summaries",
          has: !!answer.summaries,
          ...picked(answer.summaries),
        },
        {
          title: "From the stories",
          none: "stories",
          has: !!answer.stories,
          ...picked(answer.stories),
        },
      ]
    : []
  const [a, b] = sides.map((s) => (s.has && s.category?.toLowerCase()) || "")
  const verdict = a && b ? (a === b ? "same" : "differ") : null
  const name = (cat: string) => (/^none$/i.test(cat) ? "No category" : cat)

  return (
    <Card
      className={cn(CARD, "mt-6 animate-rise gap-5 px-6 py-6 sm:px-8")}
      style={rise(2)}
    >
      <SectionTitle
        title="Test a customer question"
        note="Asked twice: once from the people’s summaries, once from the category stories. Both also know every category’s name and product types."
      />
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (question.trim() && !asking) ask()
        }}
      >
        <Textarea
          aria-label="Customer question"
          placeholder="Type it the way a customer would say it. For example: the guy wire pulled out of the ground, what do we need?"
          value={question}
          maxLength={2000}
          onChange={(e) => setQuestion(e.target.value)}
          className="min-h-20 rounded-xl"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={scoped ? "one" : "all"}
            onValueChange={(v) => setEverywhere(v === "all")}
            aria-label="Which categories"
            disabled={!view}
            options={[
              { value: "all", label: "Every category" },
              ...(view ? [{ value: "one", label: `Only ${view.name}` }] : []),
            ]}
          />
          <Button
            type="submit"
            className={cn("h-10 rounded-full px-4", PRESS)}
            disabled={!question.trim() || asking}
          >
            {asking && <Spinner data-icon="inline-start" />}
            {asking ? "Asking…" : "Ask both"}
          </Button>
        </div>
      </form>

      {answer && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col items-start gap-2">
            <p className="rounded-2xl rounded-bl-md bg-muted px-4 py-2.5 text-[15px] text-pretty">
              “{answer.q}”
            </p>
            {verdict && (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium",
                  verdict === "same"
                    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                    : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                )}
              >
                {verdict === "same" ? (
                  <CheckIcon className="size-4" />
                ) : (
                  <TriangleAlertIcon className="size-4" />
                )}
                {verdict === "same"
                  ? `Both point to ${name(sides[0].category!)}`
                  : "They point to different places"}
              </span>
            )}
          </div>
          <div className="grid items-start gap-3 md:grid-cols-2">
            {sides.map((s) => (
              <div
                key={s.title}
                className="flex flex-col gap-3 rounded-2xl border p-4"
              >
                <h3 className="text-sm text-muted-foreground">{s.title}</h3>
                {s.has ? (
                  <>
                    {s.category && (
                      <div className="font-heading text-2xl leading-tight">
                        {name(s.category)}
                      </div>
                    )}
                    <Prose>{s.lead}</Prose>
                    {s.more && (
                      <Fold label="Why">
                        <Prose>{s.more}</Prose>
                      </Fold>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No {s.none} written{scoped ? " for this category" : ""} yet.
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  )
}

/** Each person's summary of the category: keywords up front, the full summary folded. */
function PeopleSection({
  view,
  onChange,
}: {
  view: CategorySummaries
  onChange: () => void
}) {
  const [writing, setWriting] = useState(false)
  const todo = view.people.filter((p) => !p.summary || p.summary.stale).length
  const written = view.people.filter((p) => p.summary)

  const summarize = async () => {
    setWriting(true)
    try {
      const r = await api<{ written: number; failed: number }>(
        `/admin/summaries/${encodeURIComponent(view.id)}`,
        { json: { redo: todo === 0 } }
      )
      if (r.failed)
        toast.error(`${summaries(r.failed)} couldn’t be written. Try again.`)
      else toast.success(`Wrote ${summaries(r.written)}.`)
      onChange()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t write the summaries. Try again."))
    } finally {
      setWriting(false)
    }
  }

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SectionTitle
          title="Each person’s summary"
          note="One per person, from everything they said in this category. Pick a person at the top to see every answer they gave."
        />
        {view.people.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {written.length > 0 && (
              <Button
                variant="ghost"
                className={cn("h-10 rounded-full px-3.5", PRESS)}
                onClick={() =>
                  copy(
                    written
                      .map(
                        (p) => `${view.name} · ${p.name}\n\n${p.summary!.text}`
                      )
                      .join("\n\n---\n\n")
                  )
                }
              >
                <CopyIcon data-icon="inline-start" />
                Copy all
              </Button>
            )}
            <Button
              className={cn("h-10 rounded-full px-4", PRESS)}
              disabled={writing}
              onClick={summarize}
            >
              {writing ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <SparklesIcon data-icon="inline-start" />
              )}
              {writing
                ? "Writing…"
                : todo
                  ? `Summarize ${people(todo)}`
                  : "Write all again"}
            </Button>
          </div>
        )}
      </div>
      {view.people.length === 0 && (
        <p className="mt-4 text-muted-foreground">
          Nobody has answered in {view.name} yet.
        </p>
      )}
      <div className="mt-5 grid items-start gap-5 md:grid-cols-2">
        {view.people.map((p, i) => {
          const bs = p.summary ? blocks(p.summary.text) : []
          const kw = bs.find((b) => b.label.toLowerCase().startsWith("keyword"))
          return (
            <Card
              key={p.rep_id}
              className={cn(CARD, "animate-rise gap-4 px-6 py-6")}
              style={rise(Math.min(i + 3, 7))}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex size-9 items-center justify-center rounded-full bg-muted text-sm font-medium">
                  {p.name.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <h3 className="text-[15px] font-medium tracking-tight">
                    {p.name}
                  </h3>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {plural(p.answers, "answer")}
                    {p.summary &&
                      ` · written ${shortDate(p.summary.written_at)}`}
                  </span>
                </div>
                {p.summary?.stale && (
                  <Badge variant="secondary" className="ml-auto">
                    Answered more since
                  </Badge>
                )}
              </div>
              {p.summary ? (
                <>
                  {kw && (
                    <div className="flex flex-wrap gap-1.5">
                      {tags(kw.text).map((k) => (
                        <Tag key={k}>{k}</Tag>
                      ))}
                    </div>
                  )}
                  <Fold label="Read the full summary">
                    <div className="flex flex-col gap-5">
                      {bs
                        .filter((b) => b !== kw)
                        .map((b, j) => (
                          <BlockView key={j} b={b} />
                        ))}
                    </div>
                  </Fold>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Not written yet.
                </p>
              )}
            </Card>
          )
        })}
      </div>
    </section>
  )
}

/** One person in this category: their summary in full, then every question and answer, in order. */
function PersonAnswers({
  view,
  person,
  onClose,
}: {
  view: CategorySummaries
  person: CategorySummaries["people"][number]
  onClose: () => void
}) {
  const [rep] = useLoad<RepDetail>(
    `/admin/reps/${encodeURIComponent(person.rep_id)}`
  )
  const turns = (rep?.sessions ?? [])
    .filter((s) => s.category_id === view.id)
    .flatMap((s) => s.turns)
    .sort((a, b) => a.answered_at.localeCompare(b.answered_at))
  const voice = turns.reduce((n, t) => n + t.audio_ids.length, 0)
  return (
    <Card className={cn(CARD, "mt-8 animate-rise gap-6 px-6 py-6 sm:px-8")}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-muted text-sm font-medium">
          {person.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[17px] font-medium tracking-tight">
            {person.name} in {view.name}
          </h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            {plural(person.answers, "answer")}
            {voice > 0 && ` · ${plural(voice, "voice note")}`}
            {person.summary &&
              ` · summary written ${shortDate(person.summary.written_at)}`}
          </span>
        </div>
        <Link
          to={`/admin/rep/${encodeURIComponent(person.rep_id)}`}
          className="text-sm underline underline-offset-4 hover:text-muted-foreground"
        >
          Whole transcript
        </Link>
        <Button
          variant="ghost"
          className={cn("h-10 rounded-full px-3.5", PRESS)}
          onClick={onClose}
        >
          Close
        </Button>
      </div>

      {person.summary ? (
        <Fold label="Their summary">
          <div className="flex flex-col gap-5">
            {blocks(person.summary.text).map((b, i) => (
              <BlockView key={i} b={b} />
            ))}
          </div>
        </Fold>
      ) : (
        <p className="text-sm text-muted-foreground">
          No summary written yet: Summarize above writes it.
        </p>
      )}

      <div className="flex flex-col gap-6 border-t pt-6">
        <h4 className="text-sm font-medium">What they said</h4>
        {!rep ? (
          <Spinner className="text-muted-foreground" />
        ) : turns.length === 0 ? (
          <p className="text-sm text-muted-foreground">No answers found.</p>
        ) : (
          turns.map((t) => <TurnView key={t.id} t={t} />)
        )}
      </div>
    </Card>
  )
}
