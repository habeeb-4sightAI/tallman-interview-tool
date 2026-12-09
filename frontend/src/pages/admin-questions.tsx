import {
  ArrowDownIcon,
  ArrowUpIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
  Trash2Icon,
} from "lucide-react"
import { useState } from "react"
import { Link, useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  api,
  fmtDate,
  prettyName,
  type BankQuestion,
  type PromptInfo,
  type QuestionBank,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  CARD,
  DialogButtons,
  errorText,
  ItemDialog,
  plural,
  rise,
  useLoad,
} from "@/pages/admin"

type Section = QuestionBank["sections"][number]
type Names = Map<string, string>

const PRESS =
  "transition-[background-color,color,scale] duration-150 active:scale-[0.96]"
const MAX_QUESTION = 600
const MAX_PROMPT = 20000

const MAX_TITLE = 80

const qPath = (id: string) => `/admin/question-bank/${encodeURIComponent(id)}`
const sPath = (id: string) => `/admin/sections/${encodeURIComponent(id)}`
type Dir = "up" | "down"
/** "1 person" / "3 people": plural() would say "persons". */
const people = (n: number) => (n === 1 ? "1 person" : `${n} people`)
/** "1 category" / "3 categories": plural() would say "categorys". */
const categories = (n: number, word = "category") =>
  `${n} ${word.replace(/category$/, n === 1 ? "category" : "categories")}`

// ── Questions ─────────────────────────────────────────────────

type Tab = "general" | "category"
type Adding = { section: Section; categories: string[] }
type Editing = { section: Section; q: BankQuestion }

export function AdminQuestions() {
  const [bank, reload] = useLoad<QuestionBank>("/admin/question-bank")
  // Where you are lives in the URL, so a reload keeps it.
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState("")
  const [adding, setAdding] = useState<Adding | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [removing, setRemoving] = useState<BankQuestion | null>(null)
  const [addingSection, setAddingSection] = useState(false)
  const [renaming, setRenaming] = useState<Section | null>(null)
  const [removingSection, setRemovingSection] = useState<Section | null>(null)

  if (!bank) return <Spinner className="mt-10 text-muted-foreground" />

  const tab: Tab = params.get("tab") === "category" ? "category" : "general"
  const pick = params.get("cat") ?? "" // "" = shared, asked in every category
  const go = (next: Record<string, string | null>) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p)
        for (const [k, v] of Object.entries(next))
          if (v) out.set(k, v)
          else out.delete(k)
        return out
      },
      { replace: true }
    )

  const names: Names = new Map(
    bank.categories.map((c) => [c.id, prettyName(c.name)])
  )
  const generalSections = bank.sections.filter((s) => s.id !== "C")
  const catSection = bank.sections.find((s) => s.id === "C")
  const general = generalSections.reduce((n, s) => n + s.questions.length, 0)
  const catQs = catSection?.questions ?? []
  const sharedQs = catQs.filter((q) => q.category_ids.length === 0)
  const single = catQs.length - sharedQs.length
  const current =
    generalSections.find((s) => s.id === params.get("s")) ?? generalSections[0]

  const skipOf = (cid: string) =>
    bank.categories.find((c) => c.id === cid)?.skip ?? []
  const skip = skipOf(pick)
  /** Questions the interviewer asks in one category. */
  const askedIn = (cid: string) =>
    sharedQs.filter((q) => !skipOf(cid).includes(q.id)).length +
    catQs.filter((q) => q.category_ids.includes(cid)).length
  const customised = (cid: string) =>
    skipOf(cid).length > 0 || catQs.some((q) => q.category_ids.includes(cid))
  /** Shared question id → number of categories that switched it off. */
  const offIn = new Map<string, number>()
  for (const c of bank.categories)
    for (const id of c.skip) offIn.set(id, (offIn.get(id) ?? 0) + 1)

  const q = query.trim().toLowerCase()
  const matches = (x: BankQuestion) =>
    !q || x.id.toLowerCase().includes(q) || x.text.toLowerCase().includes(q)

  /** Ask a shared category question in the picked category, or not. */
  const setSkip = async (x: BankQuestion, off: boolean) => {
    try {
      await api(
        `/admin/categories/${encodeURIComponent(pick)}/skip/${encodeURIComponent(x.id)}`,
        { method: "PUT", json: { skip: off } }
      )
      reload()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t change that. Try again."))
    }
  }

  /** Swap a question or section with its neighbour; the reload shows it. */
  const move = async (path: string, dir: Dir, category?: string) => {
    try {
      await api(`${path}/move`, {
        json: { dir, category_id: category || null },
      })
      reload()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t move. Try again."))
    }
  }
  const card = (s: Section, i: number) => (
    <SectionCard
      key={s.id}
      s={s}
      i={i}
      names={names}
      pick={pick}
      skip={skip}
      onSkip={setSkip}
      offIn={offIn}
      matches={matches}
      searching={!!q}
      first={s.id === generalSections[0]?.id}
      last={s.id === generalSections.at(-1)?.id}
      onMove={move}
      onRename={() => setRenaming(s)}
      onRemoveSection={() => setRemovingSection(s)}
      onAdd={() =>
        setAdding({
          section: s,
          categories: s.id === "C" && pick ? [pick] : [],
        })
      }
      onEdit={(x) => setEditing({ section: s, q: x })}
      onRemove={setRemoving}
      onRestored={reload}
    />
  )

  // General: one section at a time, or every section with a match while searching.
  const found = generalSections.filter((s) => s.questions.some(matches))
  const generalCards = q ? found : current ? [current] : []
  const catFound = catQs.some(matches)

  const navItem = (
    key: string,
    active: boolean,
    onClick: () => void,
    label: React.ReactNode,
    count: number,
    lead?: React.ReactNode
  ) => (
    <li key={key}>
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? "true" : undefined}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground",
          active && "bg-muted text-foreground hover:bg-muted"
        )}
      >
        {lead}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="shrink-0 text-xs tabular-nums">{count}</span>
      </button>
    </li>
  )
  const dot = (on: boolean, title: string) => (
    <span
      title={on ? title : undefined}
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        on ? "bg-primary" : "bg-transparent"
      )}
    />
  )

  return (
    <main>
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">Questions</h1>
        <p className="mt-2 max-w-3xl text-[15px] text-pretty text-muted-foreground tabular-nums">
          {general} in the general interview, {sharedQs.length} asked in every
          category{single > 0 && `, ${single} for chosen categories only`}. A
          change applies from the next question each person is asked.
        </p>
      </header>

      <div
        className="mt-6 flex animate-rise flex-wrap items-center justify-between gap-3"
        style={rise(1)}
      >
        <div
          role="tablist"
          aria-label="Which questions"
          className="flex gap-1 rounded-full bg-muted/60 p-1 text-sm"
        >
          {(
            [
              ["general", "General interview", general],
              ["category", "Category questions", catQs.length],
            ] as const
          ).map(([id, label, n]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => go({ tab: id === "general" ? null : id })}
              className={cn(
                "flex items-center gap-2 rounded-full px-3.5 py-1.5 text-muted-foreground transition-[background-color,color,scale] duration-150 hover:text-foreground active:scale-[0.96]",
                tab === id && "bg-background text-foreground shadow-xs"
              )}
            >
              {label}
              <span className="text-xs text-faint tabular-nums">{n}</span>
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
            placeholder="Search questions"
            aria-label="Search questions"
            className="h-9 rounded-full pr-9 pl-9"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-[250px_minmax(0,1fr)]">
        {/* Left: what to show. Small screens get a dropdown instead. */}
        <nav
          aria-label={tab === "general" ? "Sections" : "Categories"}
          className="hidden lg:block"
        >
          <div className="sticky top-20 flex max-h-[calc(100dvh-6rem)] flex-col">
            {tab === "general" ? (
              <>
                <ul className="flex flex-col gap-0.5 overflow-y-auto">
                  {generalSections.map((s) =>
                    navItem(
                      s.id,
                      !q && s.id === current?.id,
                      () => {
                        setQuery("")
                        go({ s: s.id })
                      },
                      s.title,
                      s.questions.length,
                      <span className="w-7 shrink-0 font-mono text-xs text-faint">
                        {s.id}
                      </span>
                    )
                  )}
                </ul>
                <Button
                  variant="ghost"
                  className={cn(
                    "mt-2 h-9 justify-start rounded-xl px-2.5 text-muted-foreground",
                    PRESS
                  )}
                  onClick={() => setAddingSection(true)}
                >
                  <PlusIcon data-icon="inline-start" />
                  Add a section
                </Button>
              </>
            ) : (
              <>
                <ul className="flex flex-col gap-0.5">
                  {navItem(
                    "shared",
                    pick === "",
                    () => go({ cat: null }),
                    "All categories",
                    catQs.length,
                    dot(false, "")
                  )}
                </ul>
                <h3 className="mt-4 mb-1 px-2.5 text-xs font-medium text-muted-foreground">
                  Set up one category
                </h3>
                <ul className="-mr-2 flex flex-col gap-0.5 overflow-y-auto pr-2">
                  {[...names].map(([id, name]) =>
                    navItem(
                      id,
                      pick === id,
                      () => go({ cat: id }),
                      name,
                      askedIn(id),
                      dot(customised(id), "Set up differently from the rest")
                    )
                  )}
                </ul>
              </>
            )}
          </div>
        </nav>

        <div className="flex min-w-0 flex-col gap-6">
          <div className="lg:hidden">
            {tab === "general" ? (
              <Select
                value={current?.id ?? ""}
                onValueChange={(v) => {
                  setQuery("")
                  go({ s: v })
                }}
                aria-label="Section"
                size="lg"
                className="w-full"
                options={generalSections.map((s) => ({
                  value: s.id,
                  label: `${s.id} · ${s.title}`,
                }))}
              />
            ) : (
              <Select
                value={pick}
                onValueChange={(v) => go({ cat: v || null })}
                aria-label="Category"
                size="lg"
                className="w-full"
                options={[
                  { value: "", label: "All categories" },
                  ...[...names].map(([id, name]) => ({
                    value: id,
                    label: `${name} (${askedIn(id)})`,
                  })),
                ]}
              />
            )}
          </div>

          {tab === "general" ? (
            generalCards.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No general questions match “{query.trim()}”.
              </p>
            ) : (
              generalCards.map(card)
            )
          ) : catSection && (!q || catFound) ? (
            card(catSection, 0)
          ) : (
            <p className="text-sm text-muted-foreground">
              No category questions match “{query.trim()}”.
            </p>
          )}

          {tab === "general" && (
            <Button
              variant="ghost"
              className={cn(
                "h-12 w-full rounded-3xl border-dashed border-faint/50 text-muted-foreground lg:hidden",
                PRESS
              )}
              onClick={() => setAddingSection(true)}
            >
              <PlusIcon data-icon="inline-start" />
              Add a section
            </Button>
          )}
        </div>
      </div>

      <ItemDialog item={adding} onClose={() => setAdding(null)}>
        {(a) => (
          <QuestionForm
            section={a.section}
            categories={a.categories}
            names={names}
            onClose={() => setAdding(null)}
            onDone={() => {
              setAdding(null)
              reload()
            }}
          />
        )}
      </ItemDialog>
      <ItemDialog item={editing} onClose={() => setEditing(null)}>
        {(e) => (
          <QuestionForm
            section={e.section}
            q={e.q}
            categories={e.q.category_ids}
            names={names}
            onClose={() => setEditing(null)}
            onDone={() => {
              setEditing(null)
              reload()
            }}
          />
        )}
      </ItemDialog>
      <ItemDialog
        item={addingSection || null}
        onClose={() => setAddingSection(false)}
      >
        {() => (
          <SectionForm
            onClose={() => setAddingSection(false)}
            onDone={() => {
              setAddingSection(false)
              reload()
            }}
          />
        )}
      </ItemDialog>
      <ItemDialog item={renaming} onClose={() => setRenaming(null)}>
        {(s) => (
          <SectionForm
            s={s}
            onClose={() => setRenaming(null)}
            onDone={() => {
              setRenaming(null)
              reload()
            }}
          />
        )}
      </ItemDialog>
      <ItemDialog
        item={removingSection}
        onClose={() => setRemovingSection(null)}
      >
        {(s) => (
          <RemoveSection
            s={s}
            onClose={() => setRemovingSection(null)}
            onDone={() => {
              setRemovingSection(null)
              reload()
            }}
          />
        )}
      </ItemDialog>
      <ItemDialog item={removing} onClose={() => setRemoving(null)}>
        {(q) => (
          <RemoveQuestion
            q={q}
            onClose={() => setRemoving(null)}
            onDone={() => {
              setRemoving(null)
              reload()
            }}
          />
        )}
      </ItemDialog>
    </main>
  )
}

function SectionCard({
  s,
  i,
  names,
  pick,
  skip,
  onSkip,
  offIn,
  matches,
  searching,
  first,
  last,
  onMove,
  onRename,
  onRemoveSection,
  onAdd,
  onEdit,
  onRemove,
  onRestored,
}: {
  s: Section
  i: number
  names: Names
  pick: string
  /** Shared questions switched off for the picked category. */
  skip: string[]
  onSkip: (q: BankQuestion, off: boolean) => void
  /** Shared question id → categories that switched it off. */
  offIn: Map<string, number>
  /** Search filter; rows that don't match are hidden. */
  matches: (q: BankQuestion) => boolean
  searching: boolean
  /** First / last of the general sections. */
  first: boolean
  last: boolean
  onMove: (path: string, dir: Dir, category?: string) => void
  onRename: () => void
  onRemoveSection: () => void
  onAdd: () => void
  onEdit: (q: BankQuestion) => void
  onRemove: (q: BankQuestion) => void
  onRestored: () => void
}) {
  const isCat = s.id === "C"
  const row = (q: BankQuestion, badge?: string, toggle?: Toggle) => {
    if (!matches(q)) return null
    const isShared = q.category_ids.length === 0
    const off = !toggle && isCat && isShared ? offIn.get(q.id) : 0
    // A question moves within its own scope: shared among shared, the others among the
    // ones for chosen categories (or, with a category picked, among that category's own).
    const scope = isShared ? shared : pick ? pickOwn : own
    return (
      <QuestionRow
        key={q.id}
        q={q}
        badge={badge}
        first={scope[0] === q}
        last={scope.at(-1) === q}
        onMove={(dir) => onMove(qPath(q.id), dir, isCat ? pick : undefined)}
        onEdit={() => onEdit(q)}
        onRemove={() => onRemove(q)}
        toggle={toggle}
        note={off ? `Off in ${categories(off)}` : undefined}
      />
    )
  }
  const hasAny = s.questions.length + s.removed.length > 0
  const shared = s.questions.filter((q) => q.category_ids.length === 0)
  const own = s.questions.filter((q) => q.category_ids.length > 0)
  const pickName = names.get(pick) ?? "this category"
  const pickOwn = own.filter((q) => q.category_ids.includes(pick))
  /** "Anchoring", "Anchoring, Blocks", "Anchoring, Blocks +3". */
  const catLabel = (ids: string[]) => {
    const n = ids.map((id) => names.get(id) ?? id)
    return n.length <= 2
      ? n.join(", ")
      : `${n.slice(0, 2).join(", ")} +${n.length - 2}`
  }
  const shown =
    isCat && pick
      ? [...shared.filter((q) => !skip.includes(q.id)), ...pickOwn]
      : s.questions

  return (
    <Card
      id={`q-${s.id}`}
      className={cn(CARD, "animate-rise scroll-mt-20 gap-4 px-6 py-6 sm:px-8")}
      style={rise(Math.min(i, 5))}
    >
      <div className="flex items-baseline gap-3">
        <span className="font-mono text-xs text-faint">{s.id}</span>
        <h2 className="min-w-0 flex-1 font-heading text-2xl leading-tight text-balance">
          {isCat ? (pick ? pickName : "All categories") : s.title}
        </h2>
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
          {plural(shown.length, "question")}
        </span>
        {!isCat && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="-my-2 -mr-3 size-10 shrink-0 self-center rounded-full text-muted-foreground"
                  aria-label={`More for ${s.id}`}
                />
              }
            >
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem onClick={onRename}>
                <PencilIcon />
                Rename…
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={first}
                onClick={() => onMove(sPath(s.id), "up")}
              >
                <ArrowUpIcon />
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={last}
                onClick={() => onMove(sPath(s.id), "down")}
              >
                <ArrowDownIcon />
                Move down
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={hasAny}
                onClick={onRemoveSection}
                className="items-start"
              >
                <Trash2Icon className="mt-0.5" />
                <span className="flex flex-col">
                  Remove section…
                  {hasAny && (
                    <span className="text-xs text-muted-foreground">
                      Remove its questions first
                    </span>
                  )}
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {isCat && !pick ? (
        <>
          <GroupLabel>Asked in every category</GroupLabel>
          <ul className="-mx-3 -mt-2">{shared.map((q) => row(q))}</ul>
          <GroupLabel>Only in chosen categories</GroupLabel>
          {own.length === 0 ? (
            <p className="-mt-2 text-sm text-pretty text-muted-foreground">
              Add a question and choose categories to ask it only there.
            </p>
          ) : (
            <ul className="-mx-3 -mt-2">
              {own.map((q) => row(q, catLabel(q.category_ids)))}
            </ul>
          )}
        </>
      ) : isCat ? (
        <>
          <p className="-mt-1 text-sm text-pretty text-muted-foreground">
            What the interviewer asks in {pickName}, in this order. Switch off a
            shared question to leave it out here only.
          </p>
          <GroupLabel>Asked in every category</GroupLabel>
          <ul className="-mx-3 -mt-2">
            {shared.map((q) =>
              row(q, undefined, {
                on: !skip.includes(q.id),
                where: pickName,
                onChange: (on) => onSkip(q, !on),
              })
            )}
          </ul>
          <GroupLabel>{`Added for ${pickName}`}</GroupLabel>
          {pickOwn.length === 0 ? (
            <p className="-mt-2 text-sm text-pretty text-muted-foreground">
              None yet. Add a question to ask it only in {pickName}.
            </p>
          ) : (
            <ul className="-mx-3 -mt-2">
              {pickOwn.map((q) =>
                row(
                  q,
                  q.category_ids.length > 1
                    ? `Also in ${categories(q.category_ids.length - 1, "other category")}`
                    : undefined
                )
              )}
            </ul>
          )}
        </>
      ) : shown.length === 0 ? (
        <p className="text-sm text-pretty text-muted-foreground">
          No questions yet. People don’t see this section until it has one.
        </p>
      ) : (
        <ul className="-mx-3">
          {shown.map((q) =>
            row(
              q,
              q.category_ids.length
                ? `Only ${catLabel(q.category_ids)}`
                : undefined
            )
          )}
        </ul>
      )}

      {!searching && (
        <Button
          variant="ghost"
          className={cn(
            "-ml-3 h-10 self-start rounded-full px-3 text-muted-foreground",
            PRESS
          )}
          onClick={onAdd}
        >
          <PlusIcon data-icon="inline-start" />
          {isCat && pick ? `Add a question for ${pickName}` : "Add a question"}
        </Button>
      )}

      {s.removed.length > 0 && (
        <details className="group/removed border-t pt-2">
          <summary className="flex min-h-10 cursor-pointer list-none items-center text-sm text-muted-foreground tabular-nums hover:text-foreground [&::-webkit-details-marker]:hidden">
            Removed ({s.removed.length})
          </summary>
          <ul className="-mx-3 mt-1">
            {s.removed.map((q) => (
              <li
                key={q.id}
                className="flex items-start gap-3 rounded-xl px-3 py-2"
              >
                <span className="mt-0.5 w-10 shrink-0 font-mono text-xs text-faint">
                  {q.id}
                </span>
                <div className="min-w-0 flex-1 pt-px text-[15px] leading-snug text-pretty text-muted-foreground">
                  {q.text}
                  {q.category_ids.length > 0 && (
                    <Badge variant="outline" className="ml-2 align-middle">
                      {catLabel(q.category_ids)}
                    </Badge>
                  )}
                </div>
                <RestoreButton q={q} onDone={onRestored} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}

function GroupLabel({ children }: { children: string }) {
  return (
    <h3 className="text-xs font-medium text-muted-foreground">{children}</h3>
  )
}

/** On/off for a shared question in the picked category. */
type Toggle = { on: boolean; where: string; onChange: (on: boolean) => void }

function QuestionRow({
  q,
  badge,
  first,
  last,
  onMove,
  onEdit,
  onRemove,
  toggle,
  note,
}: {
  q: BankQuestion
  badge?: string
  first: boolean
  last: boolean
  onMove: (dir: Dir) => void
  onEdit: () => void
  onRemove: () => void
  toggle?: Toggle
  note?: string
}) {
  const off = toggle && !toggle.on
  const meta = [
    off && `Not asked in ${toggle.where}`,
    note,
    q.optional && "Optional",
    q.short_ok && "Short answer is fine",
    q.version > 1 && `v${q.version}`,
    q.asked > 0 && `Asked to ${people(q.asked)}`,
  ].filter(Boolean)
  return (
    <li className="group/q flex items-start gap-3 rounded-xl py-1.5 pr-1 pl-3 transition-colors hover:bg-muted/70">
      <span className="mt-2.5 w-10 shrink-0 font-mono text-xs text-faint">
        {q.id}
      </span>
      <div className="min-w-0 flex-1 py-2">
        <p
          className={cn(
            "text-[15px] leading-snug text-pretty transition-colors",
            off && "text-muted-foreground line-through decoration-faint"
          )}
        >
          {q.text}
          {badge && (
            <Badge variant="secondary" className="ml-2 align-middle">
              {badge}
            </Badge>
          )}
        </p>
        {meta.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
            {meta.map((m) => (
              <span key={m as string}>{m}</span>
            ))}
          </div>
        )}
      </div>
      {toggle && (
        <Switch
          checked={toggle.on}
          onCheckedChange={toggle.onChange}
          aria-label={`Ask ${q.id} in ${toggle.where}`}
          title={
            toggle.on
              ? `Asked in ${toggle.where}`
              : `Not asked in ${toggle.where}`
          }
          className="mt-3"
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="size-10 shrink-0 rounded-full text-muted-foreground opacity-0 group-focus-within/q:opacity-100 group-hover/q:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 [@media(hover:none)]:opacity-100"
              aria-label={`More for ${q.id}`}
            />
          }
        >
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem disabled={first} onClick={() => onMove("up")}>
            <ArrowUpIcon />
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem disabled={last} onClick={() => onMove("down")}>
            <ArrowDownIcon />
            Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onEdit}>
            <PencilIcon />
            Edit…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onRemove}>
            <Trash2Icon />
            Remove…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}

function RestoreButton({ q, onDone }: { q: BankQuestion; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="outline"
      className={cn("h-10 shrink-0 rounded-full px-3.5", PRESS)}
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          await api(`${qPath(q.id)}/restore`, { json: {} })
          toast.success(`${q.id} is asked again`)
          onDone()
        } catch (e) {
          toast.error(errorText(e, "Couldn’t restore. Try again."))
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <RotateCcwIcon data-icon="inline-start" />
      )}
      Restore
    </Button>
  )
}

/** Add (no `s`) or rename (with `s`) a section of the general interview. */
function SectionForm({
  s,
  onClose,
  onDone,
}: {
  s?: Section
  onClose: () => void
  onDone: () => void
}) {
  const [title, setTitle] = useState(s?.title ?? "")
  const [busy, setBusy] = useState(false)
  const t = title.trim()
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          if (s) {
            await api(sPath(s.id), { method: "PATCH", json: { title: t } })
            toast.success(`Saved ${s.id}`)
          } else {
            const r = await api<{ ok: boolean; id: string }>(
              "/admin/sections",
              { json: { title: t } }
            )
            toast.success(`Added ${r.id}`)
          }
          onDone()
        } catch (err) {
          toast.error(errorText(err, "Couldn’t save. Try again."))
        } finally {
          setBusy(false)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className="font-heading text-2xl font-normal">
          {s ? `Rename ${s.id}` : "Add a section"}
        </DialogTitle>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="section-title">Title</FieldLabel>
        <Input
          id="section-title"
          autoFocus
          maxLength={MAX_TITLE}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="h-10"
        />
      </Field>
      {!s && (
        <DialogDescription className="text-pretty">
          It’s added after the last section. You can move it up afterwards.
        </DialogDescription>
      )}
      <DialogButtons
        onClose={onClose}
        busy={busy}
        disabled={!t || t.length > MAX_TITLE || t === s?.title}
      >
        {s ? "Save" : "Add section"}
      </DialogButtons>
    </form>
  )
}

function RemoveSection({
  s,
  onClose,
  onDone,
}: {
  s: Section
  onClose: () => void
  onDone: () => void
}) {
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await api(sPath(s.id), { method: "DELETE" })
          toast.success(`Removed ${s.id}`)
          onDone()
        } catch (err) {
          toast.error(errorText(err, "Couldn’t remove. Try again."))
        } finally {
          setBusy(false)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className="font-heading text-2xl font-normal text-balance">
          Remove {s.id} · {s.title}?
        </DialogTitle>
        <DialogDescription>
          It has no questions, so nothing else is deleted.
        </DialogDescription>
      </DialogHeader>
      <DialogButtons onClose={onClose} busy={busy} disabled={false} destructive>
        {!busy && <Trash2Icon data-icon="inline-start" />}
        Remove section
      </DialogButtons>
    </form>
  )
}

/** Add (no `q`) or edit (with `q`) one question. */
/** "Ask it in": every category, or a chosen set (several at once). */
function CategoryPicker({
  names,
  chosen,
  onChosen,
  value,
  onChange,
}: {
  names: Names
  chosen: boolean
  onChosen: (chosen: boolean) => void
  value: string[]
  onChange: (ids: string[]) => void
}) {
  const [find, setFind] = useState("")
  const all = [...names]
  const f = find.trim().toLowerCase()
  const visible = f ? all.filter(([, n]) => n.toLowerCase().includes(f)) : all
  const toggle = (id: string, on: boolean) =>
    onChange(on ? [...value, id] : value.filter((x) => x !== id))
  const seg = (on: boolean) =>
    cn(
      "flex-1 rounded-full px-3 py-1.5 text-sm text-muted-foreground transition-[background-color,color,scale] duration-150 hover:text-foreground active:scale-[0.96]",
      on && "bg-background text-foreground shadow-xs"
    )
  return (
    <Field>
      <FieldLabel>Ask it in</FieldLabel>
      <div
        role="radiogroup"
        aria-label="Ask it in"
        className="flex gap-1 rounded-full bg-muted/60 p-1"
      >
        <button
          type="button"
          role="radio"
          aria-checked={!chosen}
          className={seg(!chosen)}
          onClick={() => onChosen(false)}
        >
          Every category
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={chosen}
          className={seg(chosen)}
          onClick={() => onChosen(true)}
        >
          Chosen categories{chosen && value.length > 0 && ` · ${value.length}`}
        </button>
      </div>
      {chosen && (
        <div className="overflow-hidden rounded-xl border border-input">
          <div className="flex items-center gap-2 border-b px-3">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={find}
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              placeholder="Find a category"
              aria-label="Find a category"
              className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            <button
              type="button"
              className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
              onClick={() =>
                onChange([...new Set([...value, ...visible.map(([id]) => id)])])
              }
            >
              {f ? "Select shown" : "Select all"}
            </button>
            <span className="text-xs text-faint">·</span>
            <button
              type="button"
              className="shrink-0 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
              disabled={value.length === 0}
              onClick={() => onChange([])}
            >
              Clear
            </button>
          </div>
          <ul className="max-h-52 overflow-y-auto p-1">
            {visible.map(([id, name]) => (
              <li key={id}>
                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm hover:bg-muted/70">
                  <input
                    type="checkbox"
                    checked={value.includes(id)}
                    onChange={(e) => toggle(id, e.target.checked)}
                    className="size-4 shrink-0 accent-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                </label>
              </li>
            ))}
            {visible.length === 0 && (
              <li className="px-2.5 py-2 text-sm text-muted-foreground">
                No category matches “{find.trim()}”.
              </li>
            )}
          </ul>
        </div>
      )}
      {chosen && value.length === 0 && (
        <FieldDescription>Choose at least one category.</FieldDescription>
      )}
    </Field>
  )
}

function QuestionForm({
  section,
  q,
  categories,
  names,
  onClose,
  onDone,
}: {
  section: Section
  q?: BankQuestion
  categories: string[]
  names: Names
  onClose: () => void
  onDone: () => void
}) {
  const isCat = section.id === "C"
  const [text, setText] = useState(q?.text ?? "")
  const [optional, setOptional] = useState(q?.optional ?? false)
  const [shortOk, setShortOk] = useState(q?.short_ok ?? false)
  const [cats, setCats] = useState<string[]>(categories)
  const [chosen, setChosen] = useState(categories.length > 0) // false = every category
  const [busy, setBusy] = useState(false)
  const wording = text.trim()
  const categoryIds = isCat && chosen ? cats : []
  const sameSet = (a: string[], b: string[]) =>
    a.length === b.length && a.every((x) => b.includes(x))
  const valid =
    !!wording &&
    wording.length <= MAX_QUESTION &&
    !(isCat && chosen && cats.length === 0)
  const changed = q
    ? wording !== q.text ||
      optional !== q.optional ||
      shortOk !== q.short_ok ||
      !sameSet(categoryIds, q.category_ids)
    : true

  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!valid || !changed || busy) return // Enter submits even while Save is disabled
        setBusy(true)
        const body = {
          text: wording,
          optional,
          short_ok: shortOk,
          category_ids: categoryIds,
        }
        try {
          if (q) {
            await api(qPath(q.id), { method: "PATCH", json: body })
            toast.success(`Saved ${q.id}`)
          } else {
            const r = await api<{ ok: boolean; id: string }>(
              "/admin/question-bank",
              { json: { section: section.id, ...body } }
            )
            toast.success(`Added ${r.id}`)
          }
          onDone()
        } catch (err) {
          toast.error(errorText(err, "Couldn’t save. Try again."))
        } finally {
          setBusy(false)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className="font-heading text-2xl font-normal text-balance">
          {q
            ? `Edit ${q.id}`
            : isCat
              ? "Add a category question"
              : `Add a question to ${section.id} · ${section.title}`}
        </DialogTitle>
      </DialogHeader>
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="question-text">Question</FieldLabel>
          <Textarea
            id="question-text"
            autoFocus
            onFocus={(e) => {
              const end = e.currentTarget.value.length // caret after the wording, not before
              e.currentTarget.setSelectionRange(end, end)
            }}
            onKeyDown={(e) => {
              // A question is one line: Enter saves, Shift+Enter still breaks the line.
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
                return
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }}
            rows={3}
            maxLength={MAX_QUESTION}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="text-[15px] leading-snug md:text-[15px]"
          />
          {q && q.asked > 0 && wording !== q.text && (
            <FieldDescription className="text-pretty">
              {q.asked === 1 ? "1 person was" : `${q.asked} people were`} asked
              the current wording. Their answers keep it. From now on people get
              the new wording.
            </FieldDescription>
          )}
        </Field>
        {isCat && (
          <CategoryPicker
            names={names}
            chosen={chosen}
            onChosen={setChosen}
            value={cats}
            onChange={setCats}
          />
        )}
        <div className="flex flex-col">
          <Check
            checked={optional}
            onChange={setOptional}
            label="Optional"
            hint="The Skip button says “Skip (optional)”."
          />
          <Check
            checked={shortOk}
            onChange={setShortOk}
            label="A short answer is fine"
            hint="No nudge for more detail when the answer is brief."
          />
        </div>
      </FieldGroup>
      {!q && (
        <DialogDescription className="text-pretty">
          {categoryIds.length
            ? "It’s asked after the questions every category gets."
            : "It’s added at the end of this section."}
        </DialogDescription>
      )}
      <DialogButtons
        onClose={onClose}
        busy={busy}
        disabled={!valid || !changed}
      >
        {q ? "Save" : "Add question"}
      </DialogButtons>
    </form>
  )
}

function Check(p: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  hint: string
}) {
  return (
    <label className="flex min-h-10 cursor-pointer items-start gap-3 py-1.5">
      <input
        type="checkbox"
        checked={p.checked}
        onChange={(e) => p.onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-foreground"
      />
      <span className="text-sm">
        <span className="font-medium">{p.label}</span>
        <span className="block text-pretty text-muted-foreground">
          {p.hint}
        </span>
      </span>
    </label>
  )
}

function RemoveQuestion({
  q,
  onClose,
  onDone,
}: {
  q: BankQuestion
  onClose: () => void
  onDone: () => void
}) {
  const [busy, setBusy] = useState(false)
  const asked = q.asked > 0
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          const r = await api<{ ok: boolean; deleted: boolean }>(qPath(q.id), {
            method: "DELETE",
          })
          toast.success(
            r.deleted ? `Removed ${q.id}` : `${q.id} is no longer asked`
          )
          onDone()
        } catch (err) {
          toast.error(errorText(err, "Couldn’t remove. Try again."))
        } finally {
          setBusy(false)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className="font-heading text-2xl font-normal">
          Remove this question?
        </DialogTitle>
      </DialogHeader>
      <blockquote className="rounded-xl bg-muted p-4 font-heading text-[17px] leading-snug text-pretty">
        <span className="mr-2 font-mono text-xs text-faint">{q.id}</span>“
        {q.text}”
      </blockquote>
      <DialogDescription className="text-pretty">
        {asked
          ? `${q.asked === 1 ? "1 person has" : `${q.asked} people have`} already been asked this. Their answers stay in transcripts and exports. It just stops being asked, and you can restore it later.`
          : "Nobody has been asked this yet, so it’s deleted for good."}
      </DialogDescription>
      <DialogButtons
        onClose={onClose}
        busy={busy}
        disabled={false}
        destructive={!asked}
      >
        {!busy && !asked && <Trash2Icon data-icon="inline-start" />}
        {asked ? "Stop asking" : "Remove"}
      </DialogButtons>
    </form>
  )
}

// ── Prompt ────────────────────────────────────────────────────

const PROMPTS = {
  interviewer: {
    tab: "Interviewer",
    title: "Interviewer prompt",
    about: "The standing instruction the AI interviewer gets on every turn.",
  },
  summary: {
    tab: "Summary",
    title: "Summary prompt",
    about:
      "How the AI writes one person’s summary of a category from everything they said there.",
  },
  story: {
    tab: "Story",
    title: "Story prompt",
    about:
      "How the AI writes one category’s story from everyone’s answers and the research notes: the five sections, a rule for each, and worked examples.",
  },
  ask: {
    tab: "Answering",
    title: "Answering prompt",
    about:
      "How the AI answers a question from the summaries or the stories, under Summaries.",
  },
} as const
type PromptName = keyof typeof PROMPTS

export function AdminPrompt() {
  const [params, setParams] = useSearchParams()
  const p = params.get("p")
  const name: PromptName =
    p === "summary" || p === "story" || p === "ask" ? p : "interviewer"
  const [info, reload] = useLoad<PromptInfo>(`/admin/prompt?name=${name}`)
  const [text, setText] = useState("")
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resetting, setResetting] = useState(false)
  // Follow the loaded prompt (first load and after a save) without an effect.
  if (info && info.text !== saved) {
    setSaved(info.text)
    setText(info.text)
  }

  if (!info) return <Spinner className="mt-10 text-muted-foreground" />

  const dirty = text.trim() !== info.text // the saved text is always trimmed
  const tooLong = text.length > MAX_PROMPT
  const canSave = dirty && !!text.trim() && !tooLong
  const canReset = info.custom // unsaved edits on the built-in one: Discard covers it

  const save = async (value: string, reset: boolean) => {
    setBusy(true)
    try {
      const r = await api<{
        ok: boolean
        custom: boolean
        version?: number
      }>(`/admin/prompt?name=${name}`, {
        method: "PUT",
        json: { text: value },
      })
      if (reset) {
        setText(value) // the box may already have held the built-in text
        toast.success("Back to the built-in prompt.")
      } else
        toast.success(
          r.custom
            ? r.version !== undefined
              ? `Saved as version ${r.version}.${name === "interviewer" ? " It applies from the next answer." : ""}`
              : "Saved."
            : "That’s the built-in prompt."
        )
      reload()
      return true
    } catch (e) {
      toast.error(errorText(e, "Couldn’t save. Try again."))
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex flex-col gap-8">
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">
          {PROMPTS[name].title}
        </h1>
        <p className="mt-2 max-w-3xl text-[15px] text-pretty text-muted-foreground">
          {PROMPTS[name].about} Model:{" "}
          <span className="font-mono text-[13px] text-foreground">
            {info.model}
          </span>
          .
        </p>
        <div
          className="mt-4 flex flex-wrap gap-1 text-sm"
          role="group"
          aria-label="Prompt"
        >
          {(Object.keys(PROMPTS) as PromptName[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={k === name}
              onClick={() => setParams(k === "interviewer" ? {} : { p: k })}
              className={cn(
                "h-10 rounded-full px-3.5 text-muted-foreground hover:text-foreground",
                PRESS,
                k === name && "bg-muted text-foreground"
              )}
            >
              {PROMPTS[k].tab}
            </button>
          ))}
        </div>
      </header>

      <Card
        className={cn(CARD, "animate-rise gap-3 px-6 py-6 sm:px-8")}
        style={rise(1)}
      >
        <Badge variant="secondary" className="tabular-nums">
          {info.version !== undefined && `Version ${info.version} · `}
          {info.custom ? `Edited ${fmtDate(info.updated_at)}` : "Built-in"}
        </Badge>
        <Textarea
          aria-label="Prompt"
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={tooLong || undefined}
          className="field-sizing-fixed min-h-[28rem] resize-y rounded-xl p-4 font-mono text-[13px] leading-relaxed md:text-[13px]"
        />
        <div
          className={cn(
            "self-end text-xs tabular-nums",
            tooLong ? "text-destructive" : "text-muted-foreground"
          )}
        >
          {text.length.toLocaleString("en-US")} /{" "}
          {MAX_PROMPT.toLocaleString("en-US")}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className={cn("h-10 rounded-full px-4", PRESS)}
            disabled={!canSave || busy}
            onClick={() => save(text, false)}
          >
            {busy && <Spinner data-icon="inline-start" />}
            Save
          </Button>
          {dirty && (
            <Button
              variant="outline"
              className={cn("h-10 rounded-full px-4", PRESS)}
              disabled={busy}
              onClick={() => setText(info.text)}
            >
              Discard changes
            </Button>
          )}
          {canReset && (
            <Button
              variant="ghost"
              className={cn(
                "h-10 rounded-full px-4 text-muted-foreground sm:ml-auto",
                PRESS
              )}
              disabled={busy}
              onClick={() => setResetting(true)}
            >
              <RotateCcwIcon data-icon="inline-start" />
              Back to built-in
            </Button>
          )}
        </div>
      </Card>

      {name === "interviewer" && (
        <section
          className="grid animate-rise items-start gap-6 lg:grid-cols-2"
          style={rise(2)}
        >
          <Card className={CARD}>
            <CardHeader>
              <CardTitle className="font-heading text-2xl font-normal">
                What this prompt can’t change
              </CardTitle>
              <CardDescription>These are set elsewhere.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="flex list-disc flex-col gap-2 pl-5 text-[15px] leading-snug text-pretty marker:text-faint">
                <li>
                  The questions, their wording and their order. Edit those under{" "}
                  <Link
                    to="/admin/questions"
                    className="underline underline-offset-4 hover:text-muted-foreground"
                  >
                    Questions
                  </Link>
                  .
                </li>
                <li>
                  How many follow-ups a question gets, and when a short answer
                  is asked for more detail. Set those under{" "}
                  <Link
                    to="/admin/settings"
                    className="underline underline-offset-4 hover:text-muted-foreground"
                  >
                    Settings
                  </Link>
                  .
                </li>
                <li>
                  The fixed sentences: the answers about the interview itself,
                  the goodbye, the voice-mode apologies. Edit those under{" "}
                  <Link
                    to="/admin/settings"
                    className="underline underline-offset-4 hover:text-muted-foreground"
                  >
                    Settings
                  </Link>
                  .
                </li>
                <li>
                  The words the interviewer never says. A reply that uses one,
                  or asks a question outside a follow-up, is dropped before it’s
                  spoken.
                </li>
              </ul>
            </CardContent>
          </Card>
          <Card className={cn(CARD, "min-w-0")}>
            <CardHeader>
              <CardTitle className="font-heading text-2xl font-normal">
                What the AI gets with each answer
              </CardTitle>
              <CardDescription className="text-pretty">
                An example. The real one carries what was said earlier in this
                part of the interview, the current question, the conversation on
                it so far and the person’s latest words.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <pre className="max-h-96 overflow-auto rounded-xl bg-muted p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                {info.turn_example}
              </pre>
            </CardContent>
          </Card>
        </section>
      )}

      <ItemDialog
        item={resetting ? info : null}
        onClose={() => setResetting(false)}
      >
        {(p) => (
          <form
            className="contents"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await save(p.default, true)) setResetting(false)
            }}
          >
            <DialogHeader>
              <DialogTitle className="font-heading text-2xl font-normal">
                Go back to the built-in prompt?
              </DialogTitle>
              <DialogDescription>
                The built-in prompt becomes the one in use. Your edited versions
                stay stored.
              </DialogDescription>
            </DialogHeader>
            <DialogButtons
              onClose={() => setResetting(false)}
              busy={busy}
              disabled={false}
            >
              Use built-in
            </DialogButtons>
          </form>
        )}
      </ItemDialog>
    </main>
  )
}
