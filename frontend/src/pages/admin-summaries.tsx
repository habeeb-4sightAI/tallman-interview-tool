import {
  ArrowRightIcon,
  PencilIcon,
  BanIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  KeyRoundIcon,
  MessageSquareQuoteIcon,
  SparklesIcon,
  TagsIcon,
  TriangleAlertIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react"
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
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
  prettyName,
  prettyPath,
  type AskAnswer,
  type AskSide,
  type CategorySummaries,
  type CategoryTree,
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

// ── Where a line came from ────────────────────────────────────

const TAG = /\s*\[(said|workbook|web|notes|inferred)\]\s*$/i

/** A story line's parts without its trailing source tag, and the tag. */
function untag(item: string[]): { parts: string[]; tag?: string } {
  const last = item[item.length - 1] ?? ""
  const m = TAG.exec(last)
  if (!m) return { parts: item }
  const rest = last.slice(0, m.index).trim()
  return {
    parts: [...item.slice(0, -1), ...(rest ? [rest] : [])],
    tag: m[1].toLowerCase(),
  }
}

/** The category's research notes, so a [workbook] or [web] label can quote the line it came from. */
const ResearchNotes = createContext("")

/** Where in the research notes these words appear: up to two short snippets. */
function quoteFrom(research: string, terms: string): string[] {
  const words = tags(terms)
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 2)
  const out: string[] = []
  for (const line of research.split("\n")) {
    const low = line.toLowerCase()
    const at = words.map((w) => low.indexOf(w)).find((i) => i >= 0)
    if (at === undefined) continue
    const from = Math.max(0, at - 70)
    const to = Math.min(line.length, at + 110)
    out.push(
      `${from ? "…" : ""}${line.slice(from, to).replace(/^-\s*/, "").trim()}${to < line.length ? "…" : ""}`
    )
    if (out.length === 2) break
  }
  return out
}

const SOURCES: Record<string, { label: string; about: string; tone: string }> =
  {
    said: {
      label: "said",
      about: "A team member said this in the interview.",
      tone: "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
    },
    workbook: {
      label: "workbook",
      about:
        "From Tallman’s own product data: the workbook’s product types and catalog products.",
      tone: "bg-muted text-foreground",
    },
    web: {
      label: "web",
      about: "From public web pages. Not yet checked by Tallman.",
      tone: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
    },
    notes: {
      label: "notes",
      about: "From the research notes typed in for this category.",
      tone: "bg-muted text-foreground",
    },
    inferred: {
      label: "AI",
      about: "Written by the AI from the answers and notes. Nobody said this.",
      tone: "bg-violet-500/12 text-violet-800 dark:text-violet-300",
    },
  }

/** A line's source as a small label; hover or focus shows what it means and, from the notes, where. */
function Source({ tag, terms }: { tag?: string; terms: string }) {
  const research = useContext(ResearchNotes)
  const src = tag ? SOURCES[tag] : undefined
  if (!src) return null
  const quotes =
    tag === "workbook" || tag === "web" || tag === "notes"
      ? quoteFrom(research, terms)
      : []
  return (
    <span
      tabIndex={0}
      className="group/src relative ml-1.5 inline-flex align-middle outline-none"
    >
      <span
        className={cn(
          "cursor-help rounded-full px-1.5 py-0.5 text-[11px] leading-none font-medium",
          src.tone
        )}
      >
        {src.label}
      </span>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 hidden w-72 -translate-x-1/2 rounded-xl bg-foreground px-3 py-2.5 text-left text-xs leading-snug font-normal text-background shadow-lg group-hover/src:block group-focus/src:block"
      >
        {src.about}
        {quotes.map((q, i) => (
          <span key={i} className="mt-1.5 block opacity-80">
            “{q}”
          </span>
        ))}
        {(tag === "workbook" || tag === "web") && quotes.length === 0 && (
          <span className="mt-1.5 block opacity-80">
            The exact words weren’t found in the research notes.
          </span>
        )}
      </span>
    </span>
  )
}

/** Correct an AI text by hand: the whole text in a box that fits it, then Save or Cancel. */
function EditText({
  initial,
  what,
  onSave,
  onCancel,
}: {
  initial: string
  what: string
  onSave: (text: string) => Promise<void>
  onCancel: () => void
}) {
  const [text, setText] = useState(initial)
  const [saving, setSaving] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight + 2}px`
  }, [text])
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        Edit the {what}. Keep the section names and the “- term | note” lines so
        it still shows in sections. Writing it again later replaces your edit.
      </p>
      <Textarea
        ref={box}
        aria-label={`Edit the ${what}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="field-sizing-fixed min-h-40 resize-y overflow-hidden rounded-xl bg-background font-mono text-[13px] leading-relaxed md:text-[13px]"
      />
      <div className="flex gap-2">
        <Button
          className={cn("h-10 rounded-full px-4", PRESS)}
          disabled={saving || !text.trim() || text.trim() === initial.trim()}
          onClick={async () => {
            setSaving(true)
            try {
              await onSave(text)
            } finally {
              setSaving(false)
            }
          }}
        >
          {saving && <Spinner data-icon="inline-start" />}
          Save
        </Button>
        <Button
          variant="ghost"
          className={cn("h-10 rounded-full px-4", PRESS)}
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </div>
  )
}

/** The story's section names, as the screen shows them: plainer about what each holds and where it comes from. */
const HEADINGS: [RegExp, string][] = [
  [
    /^key and heavy-duty terms$/i,
    "Key terms, and where they match Tallman’s workbook",
  ],
  [/^how requests sound$/i, "Example customer requests (written by the AI)"],
  [
    /^when it.?s not this category$/i,
    "Not this category: similar names filed elsewhere",
  ],
]
const heading = (label: string) =>
  HEADINGS.find(([re]) => re.test(label.trim()))?.[1] ?? label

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
function BlockView({ b, full = false }: { b: Block; full?: boolean }) {
  const label = b.label.toLowerCase()
  const n = b.items.length
  const items = b.items.map(untag)

  if (label.startsWith("keyword"))
    return (
      <Fold label={`Keywords (${tags(b.text).length})`}>
        <div className="flex flex-wrap gap-1.5">
          {tags(b.text).map((k) => (
            <Tag key={k}>{k}</Tag>
          ))}
        </div>
      </Fold>
    )

  // Plain "- " lines without "|" parts (older summaries): a simple list.
  if (n && b.items.every((it) => it.length === 1))
    return (
      <section className="flex flex-col gap-2">
        <BlockTitle icon={BookOpenIcon}>{heading(b.label)}</BlockTitle>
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
          {heading(b.label)}
        </BlockTitle>
        {b.text && (
          <p className="max-w-[75ch] text-sm text-pretty text-muted-foreground">
            {b.text}
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {items.map(({ parts: [name, ...note], tag }, i) => (
            <div key={i} className="rounded-2xl bg-muted/70 px-4 py-3">
              <div className="flex flex-wrap gap-1.5">
                {tags(name).map((t) => (
                  <Tag key={t} strong>
                    {t}
                  </Tag>
                ))}
              </div>
              {(note.length > 0 || tag) && (
                <p className="mt-2 text-sm text-pretty text-muted-foreground">
                  {note.join(" · ")}
                  <Source tag={tag} terms={name} />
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
          {heading(b.label)}
        </BlockTitle>
        {b.text && (
          <p className="max-w-[75ch] text-sm text-pretty text-muted-foreground">
            {b.text}
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {items.map(({ parts: [said, ...to], tag }, i) => (
            <div key={i} className="flex flex-col gap-2">
              <p className="self-start rounded-2xl rounded-bl-md bg-muted px-4 py-2.5 text-[15px] text-pretty">
                “{unquote(said)}”
              </p>
              {(to.length > 0 || tag) && (
                <p className="flex items-start gap-1.5 pl-2 text-sm text-muted-foreground">
                  <ArrowRightIcon className="mt-0.5 size-3.5 shrink-0" />
                  <span className="text-pretty">
                    {to.join(" · ")}
                    <Source tag={tag} terms={to.join(", ")} />
                  </span>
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
          {heading(b.label)}
        </BlockTitle>
        {b.text && (
          <p className="max-w-[75ch] text-sm text-pretty text-muted-foreground">
            {b.text}
          </p>
        )}
        <div className="flex flex-col divide-y rounded-2xl border">
          {items.map(({ parts: [what, where, ...why], tag }, i) => (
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
                <Source tag={tag} terms={what} />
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
          {heading(b.label)}
        </BlockTitle>
        {b.text && (
          <p className="max-w-[75ch] text-sm text-pretty text-muted-foreground">
            {b.text}
          </p>
        )}
        <dl className="flex flex-col divide-y rounded-2xl border">
          {items.map(({ parts: [term, ...note], tag }, i) => (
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
                <Source tag={tag} terms={term} />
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
          {heading(b.label)}
        </BlockTitle>
      )}
      {full ? <Prose>{b.text}</Prose> : <Lead text={b.text} />}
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

/** One side of an Ask answer: where it points (the server reads the opening lines), its first paragraph, and the rest. */
function picked(side: AskSide | null) {
  const body = side?.text ?? ""
  const cut = body.search(/\n\s*\n/)
  return {
    category: side?.category ?? null,
    productType: side?.product_type ?? null,
    lead: cut < 0 ? body : body.slice(0, cut).trim(),
    more: cut < 0 ? "" : body.slice(cut).trim(),
  }
}

/** The question with the customer's words that point to a category marked. */
function Marked({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return text
  const esc = [...words]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  const parts = text.split(new RegExp(`(${esc.join("|")})`, "gi"))
  return parts.map((part, i) =>
    i % 2 ? (
      <mark
        key={i}
        className="rounded-sm bg-brand/15 [box-decoration-break:clone] px-0.5 text-inherit"
      >
        {part}
      </mark>
    ) : (
      part
    )
  )
}

function Fold({
  label,
  children,
  open = false,
}: {
  label: string
  children: ReactNode
  open?: boolean
}) {
  return (
    <details className="group" open={open}>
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
  const [tree] = useLoad<CategoryTree>("/admin/categories")
  const [data, reload] = useLoad<CategorySummaries>(
    c ? `/admin/summaries/${encodeURIComponent(c)}` : null
  )
  const view = data?.id === c ? data : null
  const person = view?.people.find((x) => x.rep_id === who)
  const [notesDirty, setNotesDirty] = useState(false)
  const side = !person && !!view?.people.length
  // The category picked, whether "c" is the category itself or one of its subcategories.
  const top = tree?.find(
    (t) => t.id === c || t.subcategories.some((x) => x.id === c)
  )
  const started = new Map((o?.categories ?? []).map((x) => [x.id, x.started]))
  /** A name, with how many people answered in it quietly on the right. */
  const option = (id: string, name: string) => {
    const n = started.get(id)
    return {
      value: id,
      label: (
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate">{prettyName(name)}</span>
          {!!n && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {people(n)}
            </span>
          )}
        </span>
      ),
    }
  }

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

      <div className="mt-6 flex flex-col gap-3">
        {/* Category, then (when it has them) the whole category or one subcategory: read as a path. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Select
            value={top?.id ?? ""}
            onValueChange={(v) => setParams(v ? { c: v } : {})}
            aria-label="Category"
            className="w-full sm:w-72"
            options={[
              { value: "", label: "Pick a category" },
              ...(tree ?? []).map((x) => option(x.id, x.name)),
            ]}
          />
          {top && top.subcategories.length > 0 && (
            <>
              <ChevronRightIcon
                aria-hidden
                className="hidden size-4 shrink-0 text-faint sm:block"
              />
              <Select
                value={c}
                onValueChange={(v) => setParams({ c: v })}
                aria-label={`Subcategory of ${top.name}`}
                className="w-full sm:w-72"
                options={[
                  { value: top.id, label: "Whole category" },
                  ...top.subcategories.map((x) => option(x.id, x.name)),
                ]}
              />
            </>
          )}
        </div>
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
          {/* The people first (one person, or everyone's summaries), then the story, then the test. */}
          {/* What the story is written from: the people's summaries and the research notes, side by side
              when there are summaries to list; otherwise the notes run full width below. */}
          <div
            className={cn(
              side && "lg:grid lg:grid-cols-2 lg:items-start lg:gap-8"
            )}
          >
            <div className="min-w-0">
              {person ? (
                <PersonSummary
                  key={person.rep_id}
                  view={view}
                  person={person}
                  onClose={() => setParams({ c })}
                  onChange={reload}
                />
              ) : (
                <PeopleSection
                  key={`people-${view.id}`}
                  view={view}
                  narrow={side}
                  onChange={reload}
                />
              )}
            </div>
            <ResearchPanel
              key={`notes-${view.id}`}
              view={view}
              onChange={reload}
              onDirty={setNotesDirty}
              side={side}
            />
          </div>
          <StoryCard
            key={`story-${view.id}`}
            view={view}
            notesDirty={notesDirty}
            onChange={reload}
          />
          <AskCard key={`ask-${view.id}`} view={view} />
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

/**
 * Research notes read as text: a line ending in ":" is a heading, "- " lines are
 * items, and an item "NAME (note): a, b, c" shows its name, note and contents apart.
 */
function ResearchView({ text }: { text: string }) {
  const lines = text.split("\n")
  const out: ReactNode[] = []
  let items: ReactNode[] = []
  const flush = () => {
    if (items.length)
      out.push(
        <ul
          key={`u${out.length}`}
          className="grid items-start gap-x-8 gap-y-2 @md:grid-cols-2 @4xl:grid-cols-3"
        >
          {items}
        </ul>
      )
    items = []
  }
  lines.forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return flush()
    if (line.startsWith("- ")) {
      const body = line.slice(2)
      const m = body.match(/^([^:()]+?)\s*(?:\(([^)]*)\))?:\s+(.+)$/)
      const list = m ? m[3].split(/,\s+/) : []
      items.push(
        <li key={i} className="text-[13px] leading-relaxed">
          {m ? (
            <details className="group/item">
              <summary className="flex cursor-pointer list-none items-baseline gap-1.5 select-none [&::-webkit-details-marker]:hidden">
                <ChevronDownIcon className="size-3.5 shrink-0 -rotate-90 self-center text-muted-foreground transition-transform duration-150 group-open/item:rotate-0" />
                <span className="font-medium">{m[1]}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                  {list.length}
                </span>
              </summary>
              <div className="mt-1.5 ml-5">
                {m[2] && (
                  <p className="text-xs text-muted-foreground">{m[2]}</p>
                )}
                <ul className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
                  {list.map((x, j) => (
                    <li key={j}>{x}</li>
                  ))}
                </ul>
              </div>
            </details>
          ) : (
            <span className="text-pretty">{body}</span>
          )}
        </li>
      )
      return
    }
    flush()
    out.push(
      line.endsWith(":") && line.length <= 60 ? (
        <h4
          key={i}
          className="mt-4 text-[11px] font-medium tracking-wide text-muted-foreground uppercase first:mt-0"
        >
          {line.slice(0, -1)}
        </h4>
      ) : (
        <p
          key={i}
          className={cn(
            "text-[13px] leading-relaxed text-pretty",
            line.endsWith(":") && "text-xs text-muted-foreground italic"
          )}
        >
          {line.endsWith(":") ? line.slice(0, -1) : line}
        </p>
      )
    )
  })
  flush()
  return <div className="flex flex-col gap-2">{out}</div>
}

/**
 * The category's research notes: read as text, edited in place. Sits beside the people's
 * summaries (below them on narrow screens), the other thing the story is written from.
 */
function ResearchPanel({
  view,
  onChange,
  onDirty,
  side,
}: {
  view: CategorySummaries
  onChange: () => void
  onDirty: (dirty: boolean) => void
  /** Beside the people's summaries (sticky, half width) rather than full width below them. */
  side: boolean
}) {
  const [draft, setDraft] = useState(view.research)
  const [editingNotes, setEditingNotes] = useState(!view.research)
  const [saving, setSaving] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  // Grow the box to its whole text. CSS field-sizing does this in Chrome only; elsewhere the box
  // stayed five lines tall and the notes looked cut off.
  const fit = () => {
    const el = box.current
    if (!el || !el.offsetParent) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight + 2}px`
  }
  useLayoutEffect(fit, [draft, editingNotes])
  const dirty = draft.trim() !== view.research
  const tooLong = draft.length > MAX_RESEARCH
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  const save = async () => {
    setSaving(true)
    try {
      await api(`/admin/categories/${encodeURIComponent(view.id)}/research`, {
        method: "PUT",
        json: { text: draft },
      })
      toast.success("Research notes saved.")
      setEditingNotes(!draft.trim())
      onChange()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t save. Try again."))
    } finally {
      setSaving(false)
    }
  }

  return (
    <aside
      aria-label="Research notes"
      className={cn(
        CARD,
        "@container mt-8 flex animate-rise flex-col overflow-hidden bg-card",
        side && "lg:sticky lg:top-20 lg:mt-10 lg:max-h-[calc(100dvh-8.5rem)]"
      )}
      style={rise(2)}
    >
      <div className="flex items-center gap-2 px-5 pt-5 pb-3">
        <div className="min-w-0">
          <h2 className="font-heading text-xl">Research notes</h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {view.research
              ? `${view.research.length.toLocaleString("en-US")} characters · the story is written from these and the summaries`
              : "None yet"}
          </p>
        </div>
        {!editingNotes && (
          <Button
            variant="outline"
            className={cn("ml-auto h-8 rounded-full px-3 text-xs", PRESS)}
            onClick={() => setEditingNotes(true)}
          >
            {view.research ? "Edit" : "Add notes"}
          </Button>
        )}
      </div>

      {editingNotes ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pb-5">
          <p className="text-xs text-pretty text-muted-foreground">
            What this category’s products are and do, from the catalog or
            product sheets. The story takes what the category is from these
            notes, and how customers talk from the answers.
          </p>
          <Textarea
            ref={box}
            aria-label="Research notes text"
            placeholder="Product names, ratings, how they’re used, and which lookalike products belong to other categories."
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-invalid={tooLong || undefined}
            className="mt-3 field-sizing-fixed min-h-40 shrink-0 resize-y overflow-hidden rounded-xl bg-background text-[13px] leading-relaxed"
          />
          <div className="sticky bottom-0 -mx-5 mt-2 flex flex-wrap items-center gap-2 bg-card px-5 py-2">
            <Button
              className={cn("h-9 rounded-full px-4", PRESS)}
              disabled={!dirty || tooLong || saving}
              onClick={save}
            >
              {saving && <Spinner data-icon="inline-start" />}
              Save
            </Button>
            <Button
              variant="ghost"
              className={cn("h-9 rounded-full px-3", PRESS)}
              disabled={saving}
              onClick={() => {
                setDraft(view.research)
                setEditingNotes(false)
              }}
            >
              Cancel
            </Button>
            <span
              className={cn(
                "ml-auto text-xs tabular-nums",
                tooLong ? "text-destructive" : "text-muted-foreground"
              )}
            >
              {draft.length.toLocaleString("en-US")} /{" "}
              {MAX_RESEARCH.toLocaleString("en-US")}
            </span>
          </div>
          {dirty && (
            <p className="mt-1 text-xs text-muted-foreground">
              Save the notes before writing the story.
            </p>
          )}
        </div>
      ) : view.research ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">
          <ResearchView text={view.research} />
        </div>
      ) : (
        <p className="px-5 pb-5 text-sm text-pretty text-muted-foreground">
          What this category’s products are and do, from the catalog or product
          sheets. The story takes what the category is from these notes.
        </p>
      )}

      <p className="border-t border-border/60 px-5 py-3 text-xs text-muted-foreground">
        How the story is written is the Story prompt under{" "}
        <Link
          to="/admin/prompt?p=story"
          className="underline underline-offset-4 hover:text-foreground"
        >
          Prompt
        </Link>
        .
      </p>
    </aside>
  )
}

/** The category story, written from the people's summaries and the research notes. */
function StoryCard({
  view,
  notesDirty,
  onChange,
}: {
  view: CategorySummaries
  notesDirty: boolean
  onChange: () => void
}) {
  const [writing, setWriting] = useState(false)
  const canWrite = view.people.length > 0 || !!view.research
  const bs = view.story ? blocks(view.story.text) : []

  const [editing, setEditing] = useState(false)
  const write = async () => {
    if (
      view.story?.edited_at &&
      !window.confirm("Writing the story again replaces your edits. Go ahead?")
    )
      return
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
          title={`${prettyPath(view.name)} story`}
          note={
            view.story
              ? `Written ${shortDate(view.story.written_at)} from ${[
                  view.people.length &&
                    `${people(view.people.length)}’s answers`,
                  view.research && "the research notes",
                ]
                  .filter(Boolean)
                  .join(
                    " and "
                  )}.${view.story.edited_at ? ` Edited by hand ${shortDate(view.story.edited_at)}.` : ""}`
              : "What it does, what customers call it, key terms, how requests sound, and what it’s not."
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          {view.story?.stale && (
            <Badge variant="secondary">New answers or notes since</Badge>
          )}
          {notesDirty && (
            <Badge variant="outline">Save the research notes first</Badge>
          )}
          {view.story && !editing && (
            <>
              <Button
                variant="ghost"
                className={cn("h-10 rounded-full px-3.5", PRESS)}
                onClick={() => setEditing(true)}
              >
                <PencilIcon data-icon="inline-start" />
                Edit
              </Button>
              <Button
                variant="ghost"
                className={cn("h-10 rounded-full px-3.5", PRESS)}
                onClick={() => copy(view.story!.text)}
              >
                <CopyIcon data-icon="inline-start" />
                Copy
              </Button>
            </>
          )}
          <Button
            className={cn("h-10 rounded-full px-4", PRESS)}
            disabled={!canWrite || notesDirty || writing}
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

      {view.story && editing ? (
        <EditText
          initial={view.story.text}
          what="story"
          onCancel={() => setEditing(false)}
          onSave={async (text) => {
            try {
              await api(`/admin/stories/${encodeURIComponent(view.id)}`, {
                method: "PUT",
                json: { text },
              })
              toast.success("Story saved.")
              setEditing(false)
              onChange()
            } catch (e) {
              toast.error(errorText(e, "Couldn’t save. Try again."))
            }
          }}
        />
      ) : view.story ? (
        <>
          <Counts bs={bs} />
          <ResearchNotes.Provider value={view.research}>
            {bs.map((b, i) => (
              <BlockView key={i} b={b} />
            ))}
          </ResearchNotes.Provider>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {canWrite
            ? "Not written yet. Add research notes beside the summaries if you have them, then Write story."
            : "Add research notes beside the summaries, or wait for answers, to write a story."}
        </p>
      )}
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
  const [ta, tb] = sides.map((s) => s.productType?.toLowerCase() ?? "")
  const verdict =
    a && b ? (a !== b ? "differ" : ta !== tb ? "type" : "same") : null
  const name = (cat: string) => (/^none$/i.test(cat) ? "No category" : cat)
  const path = (s: (typeof sides)[number]) =>
    [name(s.category!), s.productType].filter(Boolean).join(" › ")
  const words = answer
    ? [...(answer.summaries?.words ?? []), ...(answer.stories?.words ?? [])]
    : []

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
              ...(view
                ? [{ value: "one", label: `Only ${prettyPath(view.name)}` }]
                : []),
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
              “<Marked text={answer.q} words={words} />”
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
                  ? `Both point to ${path(sides[0])}`
                  : verdict === "type"
                    ? `Both point to ${name(sides[0].category!)}, but to different product types`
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
                      <div className="flex flex-col items-start gap-2">
                        <div className="font-heading text-2xl leading-tight">
                          {name(s.category)}
                        </div>
                        {s.productType && (
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="text-muted-foreground">
                              Product type
                            </span>
                            <span className="rounded-full bg-brand/12 px-3 py-1 font-medium text-brand">
                              {s.productType}
                            </span>
                          </div>
                        )}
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
  narrow = false,
  onChange,
}: {
  view: CategorySummaries
  /** Half the page wide (research notes beside it): one card per row. */
  narrow?: boolean
  onChange: () => void
}) {
  const [writing, setWriting] = useState(false)
  const todo = view.people.filter((p) => !p.summary || p.summary.stale).length
  const written = view.people.filter((p) => p.summary)

  const summarize = async () => {
    // The ones about to be rewritten: all of them ("Write all again"), or the missing and out-of-date ones.
    const edited = view.people.filter(
      (p) => p.summary?.edited_at && (todo === 0 || p.summary.stale)
    ).length
    if (
      edited &&
      !window.confirm(
        `This replaces ${edited === 1 ? "1 summary" : `${edited} summaries`} edited by hand. Go ahead?`
      )
    )
      return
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
                        (p) =>
                          `${prettyPath(view.name)} · ${p.name}\n\n${p.summary!.text}`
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
          Nobody has answered in {prettyPath(view.name)} yet.
        </p>
      )}
      <div
        className={cn(
          "mt-5 grid items-start gap-5 md:grid-cols-2",
          narrow && "lg:grid-cols-1"
        )}
      >
        {view.people.map((p, i) => {
          const bs = p.summary ? blocks(p.summary.text) : []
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
                <div className="flex flex-col gap-5">
                  {bs.map((b, j) => (
                    <BlockView key={j} b={b} />
                  ))}
                </div>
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

/** One person in this category: their summary in full, then their own words (unchanged) and keywords, folded. */
function PersonSummary({
  view,
  person,
  onClose,
  onChange,
}: {
  view: CategorySummaries
  person: CategorySummaries["people"][number]
  onClose: () => void
  onChange: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [rep] = useLoad<RepDetail>(
    `/admin/reps/${encodeURIComponent(person.rep_id)}`
  )
  const turns = (rep?.sessions ?? [])
    .filter((x) => x.category_id === view.id)
    .flatMap((x) => x.turns)
    .sort((a, b) => a.answered_at.localeCompare(b.answered_at))
  const bs = person.summary ? blocks(person.summary.text) : []
  const keywords = bs.find((b) => b.label.toLowerCase().startsWith("keyword"))
  const main = bs.filter((b) => b !== keywords)
  return (
    <Card className={cn(CARD, "mt-8 animate-rise gap-6 px-6 py-6 sm:px-8")}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-muted text-sm font-medium">
          {person.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[17px] font-medium tracking-tight">
            {person.name} in {prettyPath(view.name)}
          </h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            {plural(person.answers, "answer")}
            {person.summary &&
              ` · summary written ${shortDate(person.summary.written_at)}`}
            {person.summary?.edited_at &&
              ` · edited by hand ${shortDate(person.summary.edited_at)}`}
          </span>
        </div>
        {person.summary?.stale && (
          <Badge variant="secondary">Answered more since</Badge>
        )}
        {person.summary && !editing && (
          <Button
            variant="ghost"
            className={cn("h-10 rounded-full px-3.5", PRESS)}
            onClick={() => setEditing(true)}
          >
            <PencilIcon data-icon="inline-start" />
            Edit
          </Button>
        )}
        <Button
          variant="ghost"
          className={cn("h-10 rounded-full px-3.5", PRESS)}
          onClick={onClose}
        >
          Close
        </Button>
      </div>

      {person.summary && editing ? (
        <EditText
          initial={person.summary.text}
          what={`summary for ${person.name}`}
          onCancel={() => setEditing(false)}
          onSave={async (text) => {
            try {
              await api(
                `/admin/summaries/${encodeURIComponent(view.id)}/${encodeURIComponent(person.rep_id)}`,
                { method: "PUT", json: { text } }
              )
              toast.success("Summary saved.")
              setEditing(false)
              onChange()
            } catch (e) {
              toast.error(errorText(e, "Couldn’t save. Try again."))
            }
          }}
        />
      ) : person.summary ? (
        <div className="flex flex-col gap-6">
          {main.map((b, i) => (
            <BlockView key={i} b={b} full />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No summary written yet. Summarize, further down, writes it.
        </p>
      )}

      <div className="flex flex-col gap-4 border-t pt-5">
        {/* Exactly what they entered: never changed, so they can check it against the summary. */}
        <Fold
          open
          label={`What they said, word for word${turns.length ? ` (${turns.length})` : ""}`}
        >
          {!rep ? (
            <Spinner className="text-muted-foreground" />
          ) : turns.length === 0 ? (
            <p className="text-sm text-muted-foreground">No answers found.</p>
          ) : (
            <div className="flex flex-col gap-6">
              {turns.map((t) => (
                <TurnView key={t.id} t={t} />
              ))}
            </div>
          )}
        </Fold>
        {keywords && (
          <Fold label={`Keywords (${tags(keywords.text).length})`}>
            <div className="flex flex-wrap gap-1.5">
              {tags(keywords.text).map((k) => (
                <Tag key={k}>{k}</Tag>
              ))}
            </div>
          </Fold>
        )}
      </div>
    </Card>
  )
}
