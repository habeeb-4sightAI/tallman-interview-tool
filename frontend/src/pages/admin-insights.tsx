import {
  ArrowLeftIcon,
  ChartColumnIcon,
  ChevronDownIcon,
  Columns2Icon,
  CornerDownRightIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
import { useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { AnimatedCounter } from "@/components/ui/animated-counter"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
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
import { Select } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  api,
  fmtDate,
  prettyName,
  prettyPath,
  type Overview,
  type StatSummary,
  type Stats,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  CARD,
  ConfirmRemove,
  DialogButtons,
  errorText,
  ItemDialog,
  RenameCategory,
  removeCategory,
  rise,
  shortDate,
  useLoad,
  type Removal,
} from "./admin"

const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0)
const words = (n: number | null) => (n == null ? null : `${n} words avg`)
const answers = (n: number) => `${n} ${n === 1 ? "answer" : "answers"}`
const join = (...xs: (string | null | false | undefined)[]) =>
  xs.filter(Boolean).join(" · ")

function Heading({ title, sub }: { title: string; sub?: string }) {
  return (
    <div>
      <h2 className="font-heading text-2xl">{title}</h2>
      {sub && <p className="mt-1 text-sm text-muted-foreground">{sub}</p>}
    </div>
  )
}

/** One big number with a label above and a short note below. */
function Num({
  label,
  value,
  suffix,
  note,
}: {
  label: string
  value: number | null
  suffix?: string
  note?: string
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-medium tracking-tight tabular-nums">
        {value == null ? (
          "–"
        ) : (
          <AnimatedCounter value={value} suffix={suffix} />
        )}
      </p>
      {note && (
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
          {note}
        </p>
      )}
    </div>
  )
}

/** Finished (green) then in progress (red) out of `of`, as one thin bar. */
function Bar({ done, going, of }: { done: number; going: number; of: number }) {
  const w = (n: number) => `${of ? (n / of) * 100 : 0}%`
  return (
    <div className="flex h-1.5 gap-[2px] overflow-hidden rounded-full bg-muted">
      {done > 0 && (
        <div className="rounded-full bg-ok" style={{ width: w(done) }} />
      )}
      {going > 0 && (
        <div className="rounded-full bg-brand" style={{ width: w(going) }} />
      )}
    </div>
  )
}

function Legend() {
  return (
    <div className="flex gap-4 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-ok" /> Finished
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-brand" /> In progress
      </span>
    </div>
  )
}

/** Overall: where people are and how they answer, as one strip of numbers. */
export function OverallStats({ o }: { o: Overview }) {
  const f = o.insights.funnel
  const i = o.insights
  const cells: {
    label: string
    value: number | null
    suffix?: string
    note: string
  }[] = [
    {
      label: "Signed up",
      value: f.signed_up,
      note: `of ${f.added} added · ${f.invited} invited`,
    },
    {
      label: "Started",
      value: f.started,
      note: `${f.in_category} in a category`,
    },
    {
      label: "Finished general",
      value: f.general_done,
      note: `${pct(f.general_done, f.started)}% of those started`,
    },
    {
      label: "Answers",
      value: o.totals.answers,
      note: `${i.answers_7d} this week · ${i.skipped + i.dont_know} skipped`,
    },
    {
      label: "Detailed",
      value: o.totals.over25,
      suffix: "%",
      note: "25 words or more",
    },
    {
      label: "Spoken",
      value: o.totals.voice,
      suffix: "%",
      note: `${i.active_7d} active this week`,
    },
  ]
  return (
    <section className="animate-rise" style={rise(2)}>
      <Card className={cn(CARD, "overflow-hidden py-0")}>
        <ul className="grid grid-cols-2 gap-px bg-border/70 sm:grid-cols-3 lg:grid-cols-6">
          {cells.map((c) => (
            <li key={c.label} className="bg-card px-5 py-4">
              <Num {...c} />
            </li>
          ))}
        </ul>
      </Card>
    </section>
  )
}

/** Category-wise: every category as a card, or one scope with its questions and people. */
export function Breakdown({
  o,
  onChanged,
}: {
  o: Overview
  /** After a category is added, renamed or removed. */
  onChanged: () => void
}) {
  const [params, setParams] = useSearchParams()
  const scope = params.get("stats") ?? ""
  const [s, reload] = useLoad<Stats>(
    `/admin/stats?scope=${encodeURIComponent(scope)}`
  )
  const setScope = (v: string) =>
    setParams(
      (p) => {
        if (v) p.set("stats", v)
        else p.delete("stats")
        return p
      },
      { replace: true }
    )
  const current = s && s.scope === scope ? s : null

  return (
    <section className="flex animate-rise flex-col gap-4" style={rise(3)}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          {scope ? (
            <button
              type="button"
              onClick={() => setScope("")}
              className="mb-1 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeftIcon className="size-3.5" /> All categories
            </button>
          ) : null}
          <Heading
            title={
              !scope
                ? "By category"
                : current && "label" in current
                  ? prettyPath(current.label)
                  : "…"
            }
            sub={
              !scope
                ? "Open a category to see its questions and who is answering. Its menu compares, renames or removes it."
                : scope === "general"
                  ? "Every person’s first interview, section by section."
                  : undefined
            }
          />
        </div>
        <Select
          value={scope}
          onValueChange={setScope}
          aria-label="Show stats for"
          className="w-64"
          options={[
            { value: "", label: "All categories" },
            { value: "general", label: "General interview" },
            ...[...o.categories]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((c) => ({ value: c.id, label: prettyPath(c.name) })),
          ]}
        />
      </div>
      {!current ? (
        <Spinner className="mt-4 text-muted-foreground" />
      ) : "categories" in current ? (
        <CategoryTable
          rows={current.categories}
          cats={o.categories}
          onPick={setScope}
          onChanged={() => {
            reload()
            onChanged()
          }}
        />
      ) : (
        <ScopeDetail s={current} />
      )}
    </section>
  )
}

type Row = { id: string; name: string } & StatSummary
type Group = { top?: Row; subs: Row[]; key: string; name: string }

/** Every category as one table row, its subcategories nested under it: the ones with answers, or the ones nobody
 * has started. Each row opens its questions and people; its menu compares, renames or removes it. */
function CategoryTable({
  rows,
  cats,
  onPick,
  onChanged,
}: {
  rows: Row[]
  cats: Overview["categories"]
  onPick: (id: string) => void
  onChanged: () => void
}) {
  const navigate = useNavigate()
  const [all, setAll] = useState(false)
  const [view, setView] = useState<"live" | "idle">("live")
  const [renaming, setRenaming] = useState<
    Overview["categories"][number] | null
  >(null)
  const [removing, setRemoving] = useState<Removal | null>(null)
  const [adding, setAdding] = useState<true | null>(null)
  const parentOf = new Map(cats.map((c) => [c.id, c.parent_id]))
  const catById = new Map(cats.map((c) => [c.id, c]))
  const byId = new Map(rows.map((r) => [r.id, r]))
  const groups = new Map<string, Group>()
  for (const r of rows) {
    const p = parentOf.get(r.id) ?? null
    const key = p ?? r.id
    const top = byId.get(key)
    const g = groups.get(key) ?? {
      key,
      top,
      subs: [],
      name: top?.name ?? r.name.split(" › ")[0]!,
    }
    if (p && r.started > 0) g.subs.push(r)
    groups.set(key, g)
  }
  const reach = (g: Group) =>
    Math.max(g.top?.started ?? 0, ...g.subs.map((x) => x.started))
  const size = (g: Group) =>
    (g.top?.answers ?? 0) + g.subs.reduce((n, x) => n + x.answers, 0)
  const live = [...groups.values()]
    .filter((g) => reach(g) > 0)
    .sort((a, b) => reach(b) - reach(a) || size(b) - size(a))
  const idle = [...groups.values()]
    .filter((g) => reach(g) === 0)
    .sort((a, b) => a.name.localeCompare(b.name))
  const most = Math.max(1, ...live.map(reach))
  const shown = view === "idle" ? idle : all ? live : live.slice(0, LIVE_FIRST)

  const menu = (r: Row, sub: boolean) => {
    const c = catById.get(r.id)
    const name = prettyPath(r.name)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="size-9 rounded-full text-muted-foreground"
              aria-label={`More for ${name}`}
            />
          }
        >
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem onClick={() => onPick(r.id)}>
            <ChartColumnIcon />
            Questions and people
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              navigate(`/admin/compare?q=C1&c=${encodeURIComponent(r.id)}`)
            }
          >
            <Columns2Icon />
            Compare answers
          </DropdownMenuItem>
          {!sub && c && (
            <DropdownMenuItem onClick={() => setRenaming(c)}>
              <PencilIcon />
              Rename…
            </DropdownMenuItem>
          )}
          {c && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setRemoving(removeCategory(c))}
              >
                <Trash2Icon />
                Remove {sub ? "subcategory" : "category"}…
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const line = (r: Row, sub: boolean) => (
    <TableRow
      key={r.id}
      className="group/cat cursor-pointer"
      onClick={() => onPick(r.id)}
    >
      <TableCell className={cn("py-3", sub ? "pl-10" : "pl-5")}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onPick(r.id)
          }}
          className={cn(
            "flex max-w-72 items-center gap-2 text-left underline-offset-4 group-hover/cat:underline",
            sub ? "text-muted-foreground" : "font-medium"
          )}
        >
          {sub && <CornerDownRightIcon className="size-3.5 shrink-0" />}
          <span
            className={cn("truncate", sub && "text-foreground")}
            title={prettyPath(r.name)}
          >
            {prettyName(sub ? r.name.split(" › ").at(-1)! : r.name)}
          </span>
        </button>
      </TableCell>
      <TableCell className="w-56">
        {r.started > 0 ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm">
              {r.started} {r.started === 1 ? "person" : "people"}
              <span className="text-muted-foreground">
                {" "}
                · {r.done} finished
              </span>
            </span>
            <Bar done={r.done} going={r.in_progress} of={most} />
          </div>
        ) : (
          <span className="text-muted-foreground">
            {view === "idle" ? "Nobody yet" : "Subcategories only"}
          </span>
        )}
      </TableCell>
      <TableCell className="text-right">{r.answers || "–"}</TableCell>
      <TableCell className="text-right">{r.avg_words ?? "–"}</TableCell>
      <TableCell className="text-right">
        {r.voice == null ? "–" : `${r.voice}%`}
      </TableCell>
      <TableCell
        className="pl-6 text-muted-foreground"
        title={r.last_at ? fmtDate(r.last_at) : undefined}
      >
        {r.last_at ? shortDate(r.last_at) : "–"}
      </TableCell>
      <TableCell className="w-12 pr-3" onClick={(e) => e.stopPropagation()}>
        {menu(r, sub)}
      </TableCell>
    </TableRow>
  )

  const tab = (id: "live" | "idle", label: string, n: number) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === id}
      onClick={() => setView(id)}
      className={cn(
        "flex h-8 items-center gap-2 rounded-full px-3.5 text-sm font-medium transition-[background-color,color,box-shadow,scale] active:scale-[0.96]",
        view === id
          ? "bg-card text-foreground shadow-card"
          : "text-muted-foreground hover:text-foreground"
      )}
    >
      {label}
      <span className="text-xs font-normal text-muted-foreground tabular-nums">
        {n}
      </span>
    </button>
  )

  return (
    <Card className={cn(CARD, "gap-0 overflow-hidden py-0")}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div
          role="tablist"
          aria-label="Which categories"
          className="flex gap-1 rounded-full bg-muted p-1"
        >
          {tab("live", "With answers", live.length)}
          {tab("idle", "Not started", idle.length)}
        </div>
        <Button
          variant="ghost"
          className="h-9 rounded-full px-3 text-muted-foreground active:scale-[0.96]"
          onClick={() => setAdding(true)}
        >
          <PlusIcon data-icon="inline-start" />
          Add categories
        </Button>
      </div>
      {shown.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-muted-foreground">
          {view === "idle"
            ? "Every category has been started."
            : "Nobody has started a category yet."}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="h-10 pl-5">Category</TableHead>
              <TableHead>People</TableHead>
              <TableHead className="text-right">Answers</TableHead>
              <TableHead className="text-right">Words avg</TableHead>
              <TableHead className="text-right">Spoken</TableHead>
              <TableHead className="pl-6">Last answer</TableHead>
              <TableHead>
                <span className="sr-only">Menu</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular-nums">
            {shown.map((g) => [
              g.top && line(g.top, false),
              ...g.subs.map((x) => line(x, true)),
            ])}
          </TableBody>
        </Table>
      )}
      {view === "live" && live.length > LIVE_FIRST && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="flex h-11 w-full items-center justify-center gap-1.5 border-t text-sm text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        >
          {all
            ? "Show fewer"
            : `Show all ${live.length} categories with answers`}
          <ChevronDownIcon
            className={cn("size-4 transition-transform", all && "rotate-180")}
          />
        </button>
      )}

      <ItemDialog item={adding} onClose={() => setAdding(null)}>
        {() => (
          <AddCategories
            onClose={() => setAdding(null)}
            onDone={() => {
              setAdding(null)
              onChanged()
            }}
          />
        )}
      </ItemDialog>
      <ItemDialog item={renaming} onClose={() => setRenaming(null)}>
        {(category) => (
          <RenameCategory
            category={category}
            onClose={() => setRenaming(null)}
            onDone={() => {
              setRenaming(null)
              onChanged()
            }}
          />
        )}
      </ItemDialog>
      <ItemDialog item={removing} onClose={() => setRemoving(null)}>
        {(removal) => (
          <ConfirmRemove
            removal={removal}
            onClose={() => setRemoving(null)}
            onDone={() => {
              setRemoving(null)
              onChanged()
            }}
          />
        )}
      </ItemDialog>
    </Card>
  )
}

const LIVE_FIRST = 6

function AddCategories({
  onClose,
  onDone,
}: {
  onClose: () => void
  onDone: () => void
}) {
  const [names, setNames] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          const { added } = await api<{ added: number }>("/admin/categories", {
            json: { names: names.split("\n") },
          })
          toast.success(
            `${added} ${added === 1 ? "category" : "categories"} added`
          )
          onDone()
        } catch (err) {
          toast.error(errorText(err, "Couldn’t add. Try again."))
        } finally {
          setBusy(false)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className="font-heading text-2xl font-normal">
          Add categories
        </DialogTitle>
        <DialogDescription>
          One per line. Names already in the list are skipped. Add their
          subcategories on the Categories page.
        </DialogDescription>
      </DialogHeader>
      <Textarea
        value={names}
        onChange={(e) => setNames(e.target.value)}
        rows={5}
        autoFocus
        aria-label="Category names, one per line"
      />
      <DialogButtons onClose={onClose} busy={busy} disabled={!names.trim()}>
        Add categories
      </DialogButtons>
    </form>
  )
}

function ScopeDetail({ s }: { s: Extract<Stats, { summary: StatSummary }> }) {
  const m = s.summary
  const general = s.sections_total != null
  return (
    <div className="flex flex-col gap-6">
      <Card className={cn(CARD, "py-0")}>
        <div className="grid grid-cols-2 gap-6 px-5 py-4 sm:grid-cols-4">
          <Num
            label="People"
            value={m.started}
            note={`${m.in_progress} still in progress`}
          />
          <Num
            label="Finished"
            value={m.done}
            note={m.started ? `${pct(m.done, m.started)}% of them` : undefined}
          />
          <Num
            label="Answers"
            value={m.answers}
            note={`${m.active_7d} ${m.active_7d === 1 ? "person" : "people"} active this week`}
          />
          <Num
            label="Words per answer"
            value={m.avg_words}
            note={join(
              m.voice != null && `${m.voice}% spoken`,
              m.skipped + m.dont_know > 0 &&
                `${m.skipped + m.dont_know} skipped`
            )}
          />
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className={cn(CARD, "gap-3 self-start p-5")}>
          <h3 className="font-medium">{general ? "Sections" : "Questions"}</h3>
          {general && <Legend />}
          {s.parts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing answered yet.
            </p>
          ) : (
            <ol className="flex flex-col divide-y divide-border/60">
              {s.parts.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-col gap-1.5 py-3 first:pt-1"
                >
                  {general ? (
                    <span className="text-sm">{p.name}</span>
                  ) : (
                    <Link
                      to={`/admin/compare?q=${p.id}&c=${s.scope}`}
                      className="text-sm hover:underline"
                    >
                      <span className="text-muted-foreground">{p.id}</span>{" "}
                      {p.name}
                    </Link>
                  )}
                  {general && (
                    <Bar
                      done={p.done}
                      going={p.started - p.done}
                      of={Math.max(m.started, 1)}
                    />
                  )}
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {join(
                      general && `${p.done} of ${m.started} finished`,
                      answers(p.answers),
                      words(p.avg_words),
                      p.skipped + p.dont_know > 0 &&
                        `${p.skipped + p.dont_know} skipped`
                    )}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card className={cn(CARD, "gap-3 self-start p-5")}>
          <h3 className="font-medium">
            People{" "}
            <span className="font-normal text-muted-foreground">
              {s.people.length}
            </span>
          </h3>
          {s.people.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nobody has started yet.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border/60">
              {s.people.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center gap-3 py-3 first:pt-1"
                >
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      p.done ? "bg-ok" : "bg-brand"
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/admin/rep/${p.id}?c=${encodeURIComponent(s.scope)}`}
                      className="text-sm font-medium hover:underline"
                    >
                      {p.name}
                    </Link>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {join(answers(p.answers), words(p.avg_words))}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-xs tabular-nums">
                    <p className={p.done ? "text-ok-deep" : "text-foreground"}>
                      {p.done
                        ? "Finished"
                        : general
                          ? `${p.sections_done} of ${s.sections_total} sections`
                          : "In progress"}
                    </p>
                    <p
                      className="text-muted-foreground"
                      title={p.last_at ? fmtDate(p.last_at) : undefined}
                    >
                      {p.last_at ? `last ${shortDate(p.last_at)}` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
