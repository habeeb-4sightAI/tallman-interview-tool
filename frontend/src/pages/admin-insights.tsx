import { ArrowLeftIcon, ChevronRightIcon } from "lucide-react"
import { Link, useSearchParams } from "react-router"
import { AnimatedCounter } from "@/components/ui/animated-counter"
import { Card } from "@/components/ui/card"
import { Select } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { fmtDate, type Overview, type StatSummary, type Stats } from "@/lib/api"
import { cn } from "@/lib/utils"
import { CARD, rise, shortDate, useLoad } from "./admin"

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

/** Overall: where people are (a row of steps), then a few numbers about answers. */
export function OverallStats({ o }: { o: Overview }) {
  const f = o.insights.funnel
  const i = o.insights
  const steps: [string, number][] = [
    ["Added", f.added],
    ["Invited", f.invited],
    ["Signed up", f.signed_up],
    ["Started", f.started],
    ["Finished general", f.general_done],
  ]
  return (
    <section className="flex animate-rise flex-col gap-4" style={rise(1)}>
      <Heading
        title="Overall"
        sub="Everyone, across the general interview and all categories."
      />
      <Card className={cn(CARD, "gap-0 py-0")}>
        <ol className="grid grid-cols-2 gap-px overflow-hidden rounded-t-3xl bg-border sm:grid-cols-5">
          {steps.map(([label, n], idx) => (
            <li
              key={label}
              className="relative bg-card px-5 py-4 last:col-span-2 sm:last:col-span-1"
            >
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="mt-1 text-2xl font-medium tracking-tight tabular-nums">
                <AnimatedCounter value={n} />
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                {idx === 0 ? "people" : `${pct(n, f.added)}%`}
              </p>
              {idx > 0 && (
                <ChevronRightIcon
                  aria-hidden
                  className="absolute top-1/2 -left-2 hidden size-4 -translate-y-1/2 rounded-full bg-card text-muted-foreground sm:block"
                />
              )}
            </li>
          ))}
        </ol>
        <div className="grid grid-cols-2 gap-6 border-t border-border px-5 py-4 sm:grid-cols-4">
          <Num
            label="Answers"
            value={o.totals.answers}
            note={`${i.answers_7d} this week · ${i.skipped + i.dont_know} skipped`}
          />
          <Num
            label="Active this week"
            value={i.active_7d}
            note={`${f.in_category} working in a category`}
          />
          <Num
            label="Detailed answers"
            value={o.totals.over25}
            suffix="%"
            note="25 words or more"
          />
          <Num
            label="Spoken"
            value={o.totals.voice}
            suffix="%"
            note="of all answers"
          />
        </div>
      </Card>
    </section>
  )
}

/** Category-wise: every category as a card, or one scope with its questions and people. */
export function Breakdown({ o }: { o: Overview }) {
  const [params, setParams] = useSearchParams()
  const scope = params.get("stats") ?? ""
  const [s] = useLoad<Stats>(`/admin/stats?scope=${encodeURIComponent(scope)}`)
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
    <section className="flex animate-rise flex-col gap-4" style={rise(2)}>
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
                  ? current.label
                  : "…"
            }
            sub={
              !scope
                ? "Pick a category to see its questions and who is answering."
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
              .map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
      </div>
      {!current ? (
        <Spinner className="mt-4 text-muted-foreground" />
      ) : "categories" in current ? (
        <CategoryGrid rows={current.categories} onPick={setScope} />
      ) : (
        <ScopeDetail s={current} />
      )}
    </section>
  )
}

function CategoryGrid({
  rows,
  onPick,
}: {
  rows: ({ id: string; name: string } & StatSummary)[]
  onPick: (id: string) => void
}) {
  if (rows.length === 0)
    return <p className="text-sm text-muted-foreground">No categories yet.</p>
  const active = rows
    .filter((r) => r.started > 0)
    .sort((a, b) => b.started - a.started || b.answers - a.answers)
  const idle = rows.filter((r) => r.started === 0)
  const most = Math.max(1, ...active.map((r) => r.started))
  return (
    <div className="flex flex-col gap-4">
      {active.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nobody has started a category yet.
        </p>
      ) : (
        <>
          <Legend />
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {active.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onPick(r.id)}
                  className={cn(
                    CARD,
                    "group/cat flex w-full flex-col gap-3 bg-card p-4 text-left transition-shadow hover:ring-1 hover:ring-foreground/15"
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{r.name}</span>
                    <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/cat:translate-x-0.5" />
                  </span>
                  <span className="text-sm tabular-nums">
                    {r.started} {r.started === 1 ? "person" : "people"}
                    <span className="text-muted-foreground">
                      {" "}
                      · {r.done} finished
                    </span>
                  </span>
                  <Bar done={r.done} going={r.in_progress} of={most} />
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {join(
                      answers(r.answers),
                      words(r.avg_words),
                      r.last_at && `last ${shortDate(r.last_at)}`
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {idle.length > 0 && (
        <p className="text-sm text-muted-foreground">
          <span className="text-foreground">Not started yet:</span>{" "}
          {idle.map((r, k) => (
            <span key={r.id}>
              {k > 0 && ", "}
              <button
                type="button"
                className="hover:text-foreground hover:underline"
                onClick={() => onPick(r.id)}
              >
                {r.name}
              </button>
            </span>
          ))}
        </p>
      )}
    </div>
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
                      to={`/admin/rep/${p.id}`}
                      className="text-sm font-medium hover:underline"
                    >
                      {p.name}
                    </Link>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {join(answers(p.answers), words(p.avg_words))}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-xs tabular-nums">
                    <p className={p.done ? "text-ok" : "text-foreground"}>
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
