import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  LogOutIcon,
  RotateCcwIcon,
  SearchIcon,
} from "lucide-react"
import { useEffect, useState } from "react"
import { useNavigate } from "react-router"

import { Logo } from "@/components/logo"
import { AnimatedCounter } from "@/components/ui/animated-counter"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  api,
  ApiError,
  fmtDate,
  prettyName,
  prettyPath,
  type Home,
  type Status,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import { Notice } from "./notice"

const rise = (i: number) => ({ "--i": i }) as React.CSSProperties
type Start = (section: string, categoryId?: string, revisit?: boolean) => void

export function HomePage() {
  const navigate = useNavigate()
  const [home, setHome] = useState<Home | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    api<Home>("/me")
      .then(setHome)
      .catch((e) =>
        e instanceof ApiError && e.status === 401
          ? navigate("/", { replace: true })
          : setFailed(true)
      )
  }, [navigate])

  const start: Start = async (section, categoryId, revisit = false) => {
    setBusy(`${section}|${categoryId ?? ""}|${revisit}`)
    try {
      const { session_id } = await api<{ session_id: string }>("/me/sessions", {
        json: { section, category_id: categoryId ?? null, revisit },
      })
      navigate(`/s/${session_id}`)
    } catch {
      toast.error("Couldn’t open that. Try again.")
      setBusy(null)
    }
  }
  const isBusy = (section: string, categoryId?: string, revisit = false) =>
    busy === `${section}|${categoryId ?? ""}|${revisit}`

  if (failed)
    return (
      <Notice
        title="Couldn’t load your interview."
        body="Check your connection and reload the page."
      />
    )
  if (!home)
    return (
      <div className="flex min-h-page items-center justify-center">
        <Spinner className="text-muted-foreground" />
      </div>
    )

  const t = home.totals
  // The section to point at: the one they left off in, else the first one not finished.
  const current =
    home.resume?.label ??
    home.sections.find((s) => s.status.state === "in_progress")?.id ??
    home.sections.find((s) => s.status.state !== "done")?.id

  return (
    <div className="min-h-page">
      <TopBar name={home.name} role={home.role} email={home.email} />

      <main className="mx-auto max-w-6xl px-5 pt-8 pb-24 sm:px-8 sm:pt-12">
        <header className="animate-rise">
          <h1 className="font-heading text-4xl leading-[1.05] tracking-[-0.02em] text-balance sm:text-5xl">
            Hi {home.name.split(" ")[0]}.
          </h1>
          <p className="mt-3 max-w-2xl text-[17px] leading-relaxed text-pretty text-muted-foreground">
            {t.questions_done === 0 && t.categories_started === 0
              ? "We want to learn how you help customers, from the first message to the closed deal, in your own words. Everything saves as you go."
              : `You’ve answered ${t.questions_done} of ${t.questions_total} questions in the general interview and started ${t.categories_started} of ${home.categories.length} product categories. Last active ${fmtDate(home.last_active_at)}.`}
          </p>
        </header>

        <div className="mt-8 grid gap-6 lg:mt-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
          <div className="flex min-w-0 flex-col gap-6">
            <NextUp home={home} start={start} isBusy={isBusy} />
            <ProgressCard home={home} className="lg:hidden" />
            <GeneralInterview
              home={home}
              current={current}
              start={start}
              isBusy={isBusy}
            />
          </div>
          <aside className="flex flex-col gap-6 lg:sticky lg:top-20 lg:self-start">
            <ProgressCard home={home} className="hidden lg:flex" />
            <Categories home={home} start={start} isBusy={isBusy} />
            <HowItWorks open={home.first_visit} />
          </aside>
        </div>
      </main>
    </div>
  )
}

function TopBar({
  name,
  role,
  email,
}: {
  name: string
  role: string | null
  email: string | null
}) {
  const navigate = useNavigate()
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("")
  return (
    <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-5 sm:px-8">
        <Logo className="h-9" />
        <span className="text-sm font-medium tracking-tight text-muted-foreground">
          Discovery
        </span>
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                className="h-10 gap-2.5 rounded-full pr-1 pl-3"
                aria-label="Account menu"
              />
            }
          >
            <span className="hidden text-sm font-normal text-muted-foreground sm:inline">
              {name}
            </span>
            <Avatar>
              <AvatarFallback className="bg-muted text-xs">
                {initials}
              </AvatarFallback>
            </Avatar>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex flex-col gap-0.5 py-2">
                <span className="text-sm font-medium text-foreground">
                  {name}
                </span>
                {role && <span className="font-normal">{role}</span>}
                {email && <span className="truncate font-normal">{email}</span>}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={async () => {
                  await api("/logout", { json: {} }).catch(() => {})
                  navigate("/", { replace: true })
                }}
              >
                <LogOutIcon />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}

/** The single most useful next step: resume exactly where they stopped, or start the next section. */
function NextUp(p: {
  home: Home
  start: Start
  isBusy: (s: string, c?: string) => boolean
}) {
  const navigate = useNavigate()
  const r = p.home.resume
  const nextSection =
    p.home.sections.find((s) => s.status.state === "in_progress") ??
    p.home.sections.find((s) => s.status.state === "not_started")

  let eyebrow: string,
    title: string,
    label: string,
    status: Status | null,
    preview: string | null,
    cta: string,
    go: () => void
  if (r) {
    eyebrow = r.revisit
      ? "Pick up where you left off · skipped questions"
      : "Pick up where you left off"
    title = prettyPath(r.title)
    label = r.label
    status = r.status
    preview = r.next_question
      ? `${r.follow_up ? "A follow-up is waiting: " : "Next: "}${r.next_question}`
      : "All answered. Check your answers and confirm."
    cta = r.next_question ? "Continue" : "Review and confirm"
    go = () => navigate(`/s/${r.session_id}`)
  } else if (nextSection) {
    const started = nextSection.status.state === "in_progress"
    eyebrow = started
      ? "Pick up where you left off"
      : p.home.first_visit
        ? "Start here"
        : "Up next"
    title = nextSection.title
    label = nextSection.id
    status = nextSection.status
    preview = started
      ? null
      : `${nextSection.status.total} questions. Answer as many as you like.`
    cta = started ? "Continue" : "Start"
    go = () => p.start(nextSection.id)
  } else {
    return (
      <Card
        className="animate-rise rounded-3xl bg-primary px-2 py-7 text-primary-foreground ring-0 sm:px-4"
        style={rise(1)}
      >
        <CardHeader>
          <CardDescription className="text-primary-foreground/60">
            General interview
          </CardDescription>
          <CardTitle className="font-heading text-3xl font-normal">
            All ten sections done. Thank you.
          </CardTitle>
          <CardDescription className="text-[15px] text-primary-foreground/70">
            If you have time, pick a product category you know well.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const busy = p.isBusy(label)
  return (
    <Card
      className="animate-rise gap-0 rounded-3xl bg-primary px-6 py-6 text-primary-foreground ring-0 sm:px-8 sm:py-7"
      style={rise(1)}
    >
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm text-primary-foreground/60">{eyebrow}</span>
        <span className="font-mono text-xs text-primary-foreground/50">
          {label}
        </span>
      </div>
      <h2 className="mt-2 text-2xl font-medium tracking-tight text-balance">
        {title}
      </h2>
      {status && (
        <div className="mt-5 flex items-center gap-3 text-sm text-primary-foreground/70 tabular-nums">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-primary-foreground/15">
            <span
              className="block h-full rounded-full bg-brand transition-[width] duration-700 ease-soft"
              style={{
                width: `${(status.done / Math.max(status.total, 1)) * 100}%`,
              }}
            />
          </span>
          {status.done} of {status.total} answered
        </div>
      )}
      {preview && (
        <p className="mt-5 line-clamp-2 font-heading text-lg leading-snug text-pretty text-primary-foreground/80">
          {preview}
        </p>
      )}
      <div className="mt-6">
        <Button
          onClick={go}
          disabled={busy}
          className="h-11 gap-2 rounded-full bg-primary-foreground px-5 text-[15px] text-primary hover:bg-primary-foreground/90 active:scale-[0.96]"
        >
          {busy ? <Spinner data-icon="inline-start" /> : null}
          {cta}
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </Card>
  )
}

function ProgressCard({ home, className }: { home: Home; className?: string }) {
  const t = home.totals
  const pct = Math.round(
    (t.questions_done / Math.max(t.questions_total, 1)) * 100
  )
  const stats: [string, React.ReactNode][] = [
    [
      "Sections",
      <>
        <AnimatedCounter value={t.sections_done} /> / {t.sections_total}
      </>,
    ],
    [
      "Questions",
      <>
        <AnimatedCounter value={t.questions_done} /> / {t.questions_total}
      </>,
    ],
    [
      "Categories",
      <>
        <AnimatedCounter value={t.categories_done} /> / {home.categories.length}
      </>,
    ],
    ["Skipped", <AnimatedCounter value={t.skipped} />],
  ]
  return (
    <Card
      className={cn("animate-rise rounded-3xl ring-0 shadow-card", className)}
      style={rise(2)}
    >
      <CardHeader>
        <CardTitle className="text-base">Your progress</CardTitle>
        <CardDescription>Done or answered, out of the total</CardDescription>
      </CardHeader>
      <CardContent className="flex items-center gap-6">
        <Ring value={pct} />
        <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3">
          {stats.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="mt-0.5 text-base font-medium tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}

function Ring({ value, size = 96 }: { value: number; size?: number }) {
  const r = size / 2 - 6
  const c = 2 * Math.PI * r
  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${value}% of the general interview answered`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={6}
          className="stroke-muted"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={6}
          strokeLinecap="round"
          className="stroke-brand transition-[stroke-dashoffset] duration-1000 ease-soft"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - value / 100)}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-xl font-medium tracking-tight tabular-nums">
        <AnimatedCounter value={value} suffix="%" />
      </span>
    </div>
  )
}

/** Part A as a vertical path: done, where you are, and what's left. */
function GeneralInterview(p: {
  home: Home
  current?: string
  start: Start
  isBusy: (s: string, c?: string, r?: boolean) => boolean
}) {
  const sections = p.home.sections
  return (
    <Card
      className="animate-rise gap-2 rounded-3xl py-6 ring-0 shadow-card"
      style={rise(3)}
    >
      <CardHeader className="px-6">
        <CardTitle className="font-heading text-2xl font-normal tracking-[-0.01em]">
          General interview
        </CardTitle>
        <CardDescription>
          Ten short sections, in any order. Same questions for everyone.
        </CardDescription>
        <CardAction className="text-sm text-muted-foreground tabular-nums">
          {p.home.totals.sections_done} of {sections.length} done
        </CardAction>
      </CardHeader>
      <CardContent className="px-3 sm:px-4">
        <ol>
          {sections.map((s, i) => {
            const st = s.status
            const here = s.id === p.current
            const action =
              st.state === "done"
                ? "Review"
                : st.state === "in_progress" || here
                  ? "Continue"
                  : "Start"
            return (
              <li key={s.id} className="relative">
                {i < sections.length - 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-[46px] bottom-[-10px] left-[29px] w-px",
                      st.state === "done" ? "bg-ok/40" : "bg-border"
                    )}
                  />
                )}
                <button
                  type="button"
                  onClick={() => p.start(s.id)}
                  disabled={p.isBusy(s.id)}
                  className={cn(
                    "group relative flex w-full items-center gap-4 rounded-2xl px-3 py-3 text-left transition-colors duration-150 hover:bg-muted/70",
                    here && "bg-muted/70"
                  )}
                >
                  <Node s={st} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="w-7 shrink-0 font-mono text-xs text-faint">
                        {s.id}
                      </span>
                      <span className="text-[15px] leading-snug font-medium text-pretty">
                        {s.title}
                      </span>
                    </span>
                    <span className="mt-0.5 block pl-9 text-sm text-muted-foreground tabular-nums">
                      {here && st.state !== "done" && (
                        <span className="mr-2 text-brand">You’re here ·</span>
                      )}
                      {st.state === "not_started" && `${st.total} questions`}
                      {st.state === "in_progress" &&
                        `${st.done} of ${st.total} answered`}
                      {st.state === "done" &&
                        (st.skipped ? `Done · ${st.skipped} skipped` : "Done")}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "hidden shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm transition-colors sm:inline-flex",
                      action === "Continue"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground group-hover:text-foreground"
                    )}
                  >
                    {p.isBusy(s.id) ? <Spinner /> : action}
                    {action !== "Review" && (
                      <ArrowRightIcon className="size-3.5" />
                    )}
                  </span>
                  <ArrowRightIcon
                    className="size-4 shrink-0 text-faint sm:hidden"
                    aria-hidden
                  />
                </button>
                {st.state === "done" && st.skipped > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mb-1 ml-[60px] h-8 rounded-full px-2.5 text-brand hover:text-brand"
                    onClick={() => p.start(s.id, undefined, true)}
                    disabled={p.isBusy(s.id, undefined, true)}
                  >
                    <RotateCcwIcon data-icon="inline-start" />
                    Revisit {st.skipped} skipped
                  </Button>
                )}
              </li>
            )
          })}
        </ol>
      </CardContent>
    </Card>
  )
}

/** Status dot on the path: check when done, a progress ring when started, empty when not. */
function Node({ s }: { s: Status }) {
  if (s.state === "done")
    return (
      <span className="relative z-[1] flex size-9 shrink-0 items-center justify-center rounded-full bg-ok/12 text-ok">
        <CheckIcon className="size-4" strokeWidth={2.5} />
      </span>
    )
  const r = 15
  const c = 2 * Math.PI * r
  return (
    <span className="relative z-[1] flex size-9 shrink-0 items-center justify-center rounded-full bg-card">
      <svg width={36} height={36} className="-rotate-90" aria-hidden>
        <circle
          cx={18}
          cy={18}
          r={r}
          fill="none"
          strokeWidth={2}
          className="stroke-border"
        />
        {s.state === "in_progress" && (
          <circle
            cx={18}
            cy={18}
            r={r}
            fill="none"
            strokeWidth={2.5}
            strokeLinecap="round"
            className="stroke-brand"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - s.done / Math.max(s.total, 1))}
          />
        )}
      </svg>
    </span>
  )
}

type Filter = "all" | "started" | "done"

const dot = (state: Status["state"]) =>
  cn(
    "size-2 shrink-0 rounded-full",
    state === "done"
      ? "bg-ok"
      : state === "in_progress"
        ? "bg-brand"
        : "bg-border"
  )

function Categories(p: {
  home: Home
  start: Start
  isBusy: (s: string, c?: string) => boolean
}) {
  const [q, setQ] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [open, setOpen] = useState<string | null>(null)
  const cats = p.home.categories
  const needle = q.trim().toLowerCase()
  const counts = {
    all: cats.length,
    started: cats.filter((c) => c.state === "in_progress").length,
    done: cats.filter((c) => c.state === "done").length,
  }
  // Search the category names and the subcategories inside them, so "carabiner" opens Fall Protection at Carabiners.
  const shown = cats
    .filter(
      (c) =>
        filter === "all" ||
        (filter === "started" ? c.state === "in_progress" : c.state === "done")
    )
    .map((c) => ({
      ...c,
      hits:
        needle && !c.name.toLowerCase().includes(needle)
          ? c.subcategories.filter((s) => s.name.toLowerCase().includes(needle))
          : null,
    }))
    .filter((c) => !c.hits || c.hits.length > 0)

  /** One interview to start: a whole category (with a line under it), or one subcategory. */
  const part = (
    id: string,
    label: string,
    status: Status,
    line?: { text: string; hit: boolean }
  ) => (
    <button
      type="button"
      onClick={() => p.start("C", id)}
      disabled={p.isBusy("C", id)}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl px-2 text-left transition-colors hover:bg-muted/70",
        line ? "min-h-12 py-2" : "min-h-11 py-1.5"
      )}
    >
      <span className={dot(status.state)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{label}</span>
        {line && (
          <span
            className={cn(
              "block truncate text-xs",
              line.hit ? "text-brand" : "text-muted-foreground"
            )}
          >
            {line.text}
          </span>
        )}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {p.isBusy("C", id) ? (
          <Spinner />
        ) : status.state === "done" ? (
          "Done"
        ) : status.state === "in_progress" ? (
          `${status.done}/${status.total}`
        ) : (
          <ArrowRightIcon className="size-3.5 text-faint transition-[translate,color] group-hover:translate-x-0.5 group-hover:text-foreground" />
        )}
      </span>
    </button>
  )

  return (
    <Card
      className="animate-rise gap-4 rounded-3xl ring-0 shadow-card"
      style={rise(4)}
    >
      <CardHeader>
        <CardTitle className="font-heading text-2xl font-normal tracking-[-0.01em]">
          Product categories
        </CardTitle>
        <CardDescription>
          Pick a category you know well to talk about all of it, or open its
          list to pick just one subcategory. About ten questions each.
        </CardDescription>
      </CardHeader>
      {cats.length === 0 ? (
        <CardContent>
          <Empty className="rounded-2xl bg-muted p-6">
            <EmptyHeader>
              <EmptyTitle>No categories yet</EmptyTitle>
              <EmptyDescription>
                They will show up here once the list is loaded.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      ) : (
        <CardContent className="flex flex-col gap-3">
          <InputGroup className="h-10 rounded-full">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Category or product type"
              aria-label="Search categories and product types"
              className="text-base md:text-sm"
            />
          </InputGroup>
          <ToggleGroup
            value={[filter]}
            onValueChange={(v) => v[0] && setFilter(v[0] as Filter)}
            variant="outline"
            size="sm"
            spacing={1}
            className="w-full"
          >
            {(["all", "started", "done"] as const).map((f) => (
              <ToggleGroupItem
                key={f}
                value={f}
                className="flex-1 rounded-full capitalize tabular-nums"
              >
                {f} <span className="text-muted-foreground">{counts[f]}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ul className="-mx-2 max-h-[26rem] overflow-y-auto">
            {shown.length === 0 && (
              <li className="px-2 py-6 text-center text-sm text-muted-foreground">
                Nothing here.
              </li>
            )}
            {shown.map((c) => {
              const n = c.subcategories.length
              // What's in it, so they recognise the category; the matched subcategories when searching.
              const line =
                n === 0
                  ? undefined
                  : {
                      text: c.hits
                        ? c.hits.map((s) => prettyName(s.name)).join(", ")
                        : `${c.subcategories
                            .slice(0, 2)
                            .map((s) => prettyName(s.name))
                            .join(", ")}${n > 2 ? ` +${n - 2}` : ""}`,
                      hit: !!c.hits,
                    }
              const expanded = n > 0 && (open === c.id || c.hits !== null)
              const subsStarted = c.subcategories.some(
                (s) => s.status.state !== "not_started"
              )
              // The row starts the whole category; the count beside it opens the subcategories to pick one instead.
              return (
                <li key={c.id}>
                  <div className="flex items-center gap-1">
                    <div className="min-w-0 flex-1">
                      {part(c.id, c.name, c.status, line)}
                    </div>
                    {n > 0 && (
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "Hide" : "Show"} the ${n} subcategories of ${c.name}`}
                        onClick={() => setOpen(open === c.id ? null : c.id)}
                        className={cn(
                          "flex h-10 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs tabular-nums transition-colors hover:bg-muted/70 hover:text-foreground",
                          subsStarted ? "text-brand" : "text-muted-foreground"
                        )}
                      >
                        {n}
                        <ChevronDownIcon
                          className={cn(
                            "size-4 transition-transform duration-200",
                            expanded && "rotate-180"
                          )}
                        />
                      </button>
                    )}
                  </div>
                  {expanded && (
                    <ul className="mb-2 ml-[0.8125rem] border-l border-border/70 pl-2">
                      {(c.hits ?? c.subcategories).map((s) => (
                        <li key={s.id}>
                          {part(s.id, prettyName(s.name), s.status)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        </CardContent>
      )}
    </Card>
  )
}

function HowItWorks({ open }: { open: boolean }) {
  return (
    <details
      open={open}
      className="group animate-rise rounded-3xl bg-muted px-6 py-5"
      style={rise(5)}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium [&::-webkit-details-marker]:hidden">
        How this works
        <ChevronDownIcon className="size-4 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <ul className="mt-4 flex flex-col gap-3 text-sm leading-relaxed text-muted-foreground">
        {[
          "Type your answers, or tap Talk and have a spoken conversation. Detail helps most, so longer is better.",
          "Skip anything. Stop any time and pick up later: just sign in again.",
          "Please don’t type or say customer names or prices.",
          "Your answers, including voice recordings, are stored and read by the project team. Recordings are turned into text by a speech-to-text service.",
        ].map((t) => (
          <li key={t} className="flex gap-3">
            <span className="mt-[0.6em] size-1 shrink-0 rounded-full bg-faint" />
            <span className="text-pretty">{t}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}
