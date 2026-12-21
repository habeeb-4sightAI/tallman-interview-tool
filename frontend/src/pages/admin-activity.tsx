import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useSearchParams } from "react-router"

import { AnimatedCounter } from "@/components/ui/animated-counter"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Select } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { fmtDate } from "@/lib/api"
import { cn } from "@/lib/utils"
import { CARD, rise, useLoad } from "@/pages/admin"

type Usage = {
  purpose: string
  calls: number
  failed: number
  tokens_in: number
  tokens_out: number
  cost: number
  /** Calls OpenRouter reported a cost for. */
  priced: number
  ms: number
  models: string[]
}

/** GET /admin/activity: the period at a glance. */
type Activity = {
  days: number
  usage: Usage[]
  changes: number
  changes_failed: number
}

type Change = {
  at: string
  who: string
  who_id: string
  action: string | null
  method: string
  path: string
  query?: string | null
  status: number
  ms: number
  body?: unknown
  detail?: Record<string, unknown> | null
  error?: string
}

type Call = {
  at: string
  who: string
  who_id: string
  purpose: string
  model: string
  status: number
  tokens_in?: number | null
  tokens_out?: number | null
  cost?: number | null
  ms: number
  error?: string | null
  audio_bytes?: number
  chars?: number
}

/** GET /admin/logs/{kind}: one page, plus who and what appear in the period for the filter menus. */
type Logs<T> = {
  kind: "changes" | "ai"
  total: number
  page: number
  size: number
  items: T[]
  who: { id: string; label: string; n: number }[]
  what: { id: string; n: number }[]
}

const PURPOSE: Record<string, string> = {
  interviewer: "Interviewer, one call per answer",
  speech_to_text: "Speech to text",
  voice: "Voice mode, spoken questions",
  summary: "Summaries",
  story: "Category stories",
  ask: "Test a customer question",
  practice_answer: "Practice answers (test runs)",
  write: "Other writing",
}

/** What each change was, by the endpoint that made it. */
const ACTION: Record<string, string> = {
  setup: "Set up their account",
  sign_in: "Sign-in",
  sign_out: "Sign-out",
  start_session: "Started a part",
  chat: "Answered",
  add_more: "Added to an answer",
  upload_audio: "Recorded audio",
  pause: "Paused",
  confirm: "Confirmed the read-back",
  admin_login: "Admin sign-in",
  admin_logout: "Admin sign-out",
  admin_add_person: "Added a person",
  admin_invite: "Sent an invite",
  admin_reset: "Reset a password link",
  admin_edit_person: "Edited a person",
  admin_remove_person: "Removed a person",
  admin_add_categories: "Added categories",
  admin_add_subcategories: "Added subcategories",
  admin_edit_subcategory: "Edited a subcategory",
  admin_rename_category: "Renamed a category",
  admin_remove_category: "Removed a category",
  admin_add_question: "Added a question",
  admin_edit_question: "Edited a question",
  admin_remove_question: "Removed a question",
  admin_restore_question: "Restored a question",
  admin_move_question: "Moved a question",
  admin_skip_question: "Changed where a question is asked",
  admin_add_section: "Added a section",
  admin_rename_section: "Renamed a section",
  admin_remove_section: "Removed a section",
  admin_move_section: "Moved a section",
  admin_save_settings: "Changed settings",
  admin_save_prompt: "Saved a prompt",
  admin_write_summaries: "Wrote summaries",
  admin_ask: "Tested a customer question",
  admin_edit_summary: "Edited a summary",
  admin_edit_story: "Edited a story",
  admin_use_correction: "Ticked a read-back note",
  admin_save_research: "Saved research notes",
  admin_write_story: "Wrote a story",
  admin_export: "Downloaded answers",
}

const money = (n: number) =>
  n === 0 ? "$0" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`
const num = (n: number) => n.toLocaleString("en-US")
const duration = (ms: number) =>
  ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
const actionLabel = (c: Change) =>
  (c.action && ACTION[c.action]) ?? `${c.method} ${c.path}`

/** Filters live in the address, so a filtered view survives a reload and can be shared. */
function useFilters() {
  const [params, setParams] = useSearchParams()
  const get = (k: string, fallback = "") => params.get(k) ?? fallback
  /** Any change but a page turn goes back to page 1. */
  const set = (next: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(next)) {
          if (v) p.set(k, v)
          else p.delete(k)
        }
        if (!("page" in next)) p.delete("page")
        return p
      },
      { replace: true }
    )
  return { get, set }
}

/** Every change made in the tool and every AI call, from the audit and usage logs, a page at a time. */
export function AdminActivity() {
  const { get, set } = useFilters()
  const days = get("days", "30")
  const tab = get("tab") === "ai" ? "ai" : "changes"
  const [a] = useLoad<Activity>(`/admin/activity?days=${days}`)
  const calls = a?.usage.reduce((n, u) => n + u.calls, 0) ?? 0
  const aiFailed = a?.usage.reduce((n, u) => n + u.failed, 0) ?? 0
  const cost = a?.usage.reduce((n, u) => n + u.cost, 0) ?? 0

  return (
    <main className="flex flex-col gap-8 pb-12">
      <header className="flex animate-rise flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-4xl tracking-[-0.02em]">Activity</h1>
          <p className="mt-2 max-w-3xl text-[15px] text-pretty text-muted-foreground">
            Every change made in the tool and every AI call: who, when, and
            whether it worked. Filter to what you’re looking for. Passwords and
            keys are never kept.
          </p>
        </div>
        <Select
          value={days}
          onValueChange={(v) => set({ days: v === "30" ? "" : v })}
          aria-label="Period"
          options={[
            { value: "1", label: "Today" },
            { value: "7", label: "Last 7 days" },
            { value: "30", label: "Last 30 days" },
            { value: "90", label: "Last 90 days" },
            { value: "365", label: "Last year" },
          ]}
        />
      </header>

      <Card
        className={cn(CARD, "animate-rise overflow-hidden py-0")}
        style={rise(1)}
      >
        <ul className="grid grid-cols-2 gap-px bg-border/70 lg:grid-cols-3">
          <Stat
            label="Changes"
            value={a?.changes ?? null}
            note={a ? `${num(a.changes_failed)} failed` : ""}
            bad={!!a?.changes_failed}
          />
          <Stat
            label="AI calls"
            value={a ? calls : null}
            note={`${num(aiFailed)} failed`}
            bad={aiFailed > 0}
          />
          <Stat
            label="AI cost"
            value={a ? cost : null}
            format={money}
            note="as OpenRouter reports it"
          />
        </ul>
      </Card>

      <div
        role="tablist"
        aria-label="Log"
        className="flex w-fit animate-rise gap-1 rounded-full bg-muted p-1 text-sm"
        style={rise(2)}
      >
        {(
          [
            ["changes", "Changes", a?.changes],
            ["ai", "AI calls", a ? calls : undefined],
          ] as const
        ).map(([id, label, n]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() =>
              tab !== id &&
              set({
                tab: id === "ai" ? "ai" : "",
                who: "",
                what: "",
                result: "",
                q: "",
              })
            }
            className={cn(
              "flex h-9 items-center gap-2 rounded-full px-4 font-medium transition-[background-color,color,box-shadow,scale] active:scale-[0.96]",
              tab === id
                ? "bg-card text-foreground shadow-card"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
            {n != null && (
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {num(n)}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === "ai" && a && <UsageCard a={a} calls={calls} cost={cost} />}
      <LogCard key={tab} kind={tab} days={days} />
    </main>
  )
}

function Stat({
  label,
  value,
  note,
  format,
  bad,
}: {
  label: string
  value: number | null
  note: string
  format?: (n: number) => string
  bad?: boolean
}) {
  return (
    <li className="bg-card px-5 py-4 last:col-span-2 lg:last:col-span-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-medium tracking-tight tabular-nums">
        {value == null ? (
          "–"
        ) : format ? (
          format(value)
        ) : (
          <AnimatedCounter value={value} />
        )}
      </p>
      <p
        className={cn(
          "mt-0.5 text-xs tabular-nums",
          bad ? "font-medium text-destructive" : "text-muted-foreground"
        )}
      >
        {note}
      </p>
    </li>
  )
}

function UsageCard({
  a,
  calls,
  cost,
}: {
  a: Activity
  calls: number
  cost: number
}) {
  const priced = a.usage.reduce((n, u) => n + u.priced, 0)
  return (
    <Card className={cn(CARD, "animate-rise gap-0 overflow-hidden py-0")}>
      <div className="px-5 pt-5 pb-4">
        <h2 className="font-heading text-2xl">Cost by purpose</h2>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">
          {a.days === 1 ? "Today" : `The last ${a.days} days`}: {num(calls)}{" "}
          calls, {money(cost)}.
          {priced < calls &&
            ` Cost known for ${num(priced)} of ${num(calls)} calls (OpenRouter gives none for some audio calls).`}
        </p>
      </div>
      {a.usage.length === 0 ? (
        <p className="border-t px-5 py-4 text-sm text-muted-foreground">
          No AI calls in this period.
        </p>
      ) : (
        <Table className="border-t tabular-nums">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="h-10 pl-5">What for</TableHead>
              <TableHead className="text-right">Calls</TableHead>
              <TableHead className="text-right">Failed</TableHead>
              <TableHead className="text-right">Tokens in</TableHead>
              <TableHead className="text-right">Tokens out</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead className="pr-5 text-right">Avg time</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {a.usage.map((u) => (
              <TableRow key={u.purpose}>
                <TableCell className="pl-5">
                  <div>{PURPOSE[u.purpose] ?? u.purpose}</div>
                  <div className="font-mono text-xs text-muted-foreground">
                    {u.models.join(", ")}
                  </div>
                </TableCell>
                <TableCell className="text-right">{num(u.calls)}</TableCell>
                <TableCell
                  className={cn(
                    "text-right",
                    u.failed > 0 && "font-medium text-destructive"
                  )}
                >
                  {num(u.failed)}
                </TableCell>
                <TableCell className="text-right">{num(u.tokens_in)}</TableCell>
                <TableCell className="text-right">
                  {num(u.tokens_out)}
                </TableCell>
                <TableCell className="text-right">{money(u.cost)}</TableCell>
                <TableCell className="pr-5 text-right">
                  {(u.ms / 1000).toFixed(1)} s
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  )
}

/** One log, filtered and a page at a time. */
function LogCard({ kind, days }: { kind: "changes" | "ai"; days: string }) {
  const { get, set } = useFilters()
  const who = get("who")
  const what = get("what")
  const result = get("result")
  const q = get("q")
  const page = get("page", "1")
  const [text, setText] = useState(q)
  // Search as they type, once they pause.
  useEffect(() => {
    if (text.trim() === q) return
    const t = setTimeout(() => set({ q: text.trim() }), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])
  const query = new URLSearchParams({ days, who, what, result, q, page })
  const [logs] = useLoad<Logs<Change | Call>>(`/admin/logs/${kind}?${query}`)
  const filtered = !!(who || what || result || q)
  const label = (id: string) =>
    kind === "changes" ? (ACTION[id] ?? id) : (PURPOSE[id] ?? id)

  return (
    <Card
      className={cn(CARD, "animate-rise gap-0 overflow-hidden py-0")}
      style={rise(3)}
    >
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-5 py-4">
        <Select
          value={who}
          onValueChange={(v) => set({ who: v })}
          aria-label="Who"
          className="w-44"
          options={[
            { value: "", label: "Everyone" },
            ...(logs?.who ?? []).map((w) => ({
              value: w.id,
              label: `${w.label} · ${num(w.n)}`,
            })),
          ]}
        />
        <Select
          value={what}
          onValueChange={(v) => set({ what: v })}
          aria-label={kind === "changes" ? "What" : "What for"}
          className="w-60"
          options={[
            {
              value: "",
              label:
                kind === "changes" ? "Every kind of change" : "Every purpose",
            },
            ...(logs?.what ?? []).map((w) => ({
              value: w.id,
              label: `${label(w.id)} · ${num(w.n)}`,
            })),
          ]}
        />
        <Select
          value={result}
          onValueChange={(v) => set({ result: v })}
          aria-label="Result"
          className="w-36"
          options={[
            { value: "", label: "Any result" },
            { value: "ok", label: "Worked" },
            { value: "failed", label: "Failed" },
          ]}
        />
        <InputGroup className="h-9 w-56 bg-background">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              kind === "changes"
                ? "Search names, pages…"
                : "Search models, errors…"
            }
            aria-label="Search"
          />
        </InputGroup>
        {filtered && (
          <Button
            variant="ghost"
            className="h-9 gap-1.5 rounded-full px-3 text-muted-foreground"
            onClick={() => {
              setText("")
              set({ who: "", what: "", result: "", q: "" })
            }}
          >
            <XIcon data-icon="inline-start" />
            Clear filters
          </Button>
        )}
      </div>

      {!logs ? (
        <Spinner className="m-6 text-muted-foreground" />
      ) : logs.items.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-muted-foreground">
          {filtered
            ? "Nothing matches these filters."
            : "Nothing in this period."}
        </p>
      ) : kind === "changes" ? (
        <ChangeList
          items={logs.items as Change[]}
          onWho={(id) => set({ who: id })}
        />
      ) : (
        <CallTable
          items={logs.items as Call[]}
          onWho={(id) => set({ who: id })}
        />
      )}

      {logs && logs.total > 0 && (
        <Pager
          page={logs.page}
          size={logs.size}
          total={logs.total}
          onPage={(n) => set({ page: n === 1 ? "" : String(n) })}
        />
      )}
    </Card>
  )
}

const WHO_BUTTON =
  "max-w-full truncate rounded-md text-left font-medium underline-offset-4 hover:underline"

function ChangeList({
  items,
  onWho,
}: {
  items: Change[]
  onWho: (id: string) => void
}) {
  return (
    <div className="text-sm">
      <div className="grid grid-cols-[9.5rem_9rem_minmax(0,1fr)_10rem] gap-3 border-b bg-muted/40 px-5 py-2.5 text-xs font-medium text-muted-foreground max-md:hidden">
        <span>When</span>
        <span>Who</span>
        <span>What</span>
        <span className="text-right">Result</span>
      </div>
      <ul className="divide-y">
        {items.map((c, i) => {
          const failed = c.status >= 400
          const shown = {
            ...(c.detail ?? {}),
            ...(c.body ? { sent: c.body } : {}),
          }
          return (
            <li key={`${c.at}-${i}`}>
              <details className="group">
                <summary className="grid cursor-pointer list-none grid-cols-[9.5rem_9rem_minmax(0,1fr)_10rem] items-baseline gap-3 px-5 py-3 transition-colors select-none hover:bg-muted/40 max-md:grid-cols-[minmax(0,1fr)_auto] [&::-webkit-details-marker]:hidden">
                  <span className="text-xs text-muted-foreground tabular-nums max-md:order-3 max-md:col-span-2">
                    {fmtDate(c.at)}
                  </span>
                  <span className="min-w-0 max-md:hidden">
                    <button
                      type="button"
                      className={WHO_BUTTON}
                      title={`Only ${c.who}`}
                      onClick={(e) => {
                        e.preventDefault()
                        onWho(c.who_id)
                      }}
                    >
                      {c.who}
                    </button>
                  </span>
                  <span className="min-w-0 truncate">
                    <span className="font-medium md:hidden">{c.who} · </span>
                    {actionLabel(c)}
                    {typeof c.detail?.name === "string" && (
                      <span className="text-muted-foreground">
                        {" "}
                        · {c.detail.name}
                      </span>
                    )}
                  </span>
                  <span className="text-right text-xs tabular-nums">
                    <ResultBadge failed={failed}>
                      {failed ? `Failed ${c.status}` : "Done"}
                    </ResultBadge>
                    <span className="ml-1.5 inline-block w-12 text-muted-foreground">
                      {duration(c.ms)}
                    </span>
                  </span>
                </summary>
                <div className="mx-5 mb-3 rounded-xl bg-muted/70 px-3 py-2 font-mono text-xs">
                  <div className="text-muted-foreground">
                    {c.method} {c.path}
                    {c.query ? `?${c.query}` : ""}
                  </div>
                  {Object.keys(shown).length > 0 && (
                    <pre className="mt-1 break-words whitespace-pre-wrap">
                      {JSON.stringify(shown, null, 2)}
                    </pre>
                  )}
                  {c.error && (
                    <pre className="mt-1 break-words whitespace-pre-wrap text-destructive">
                      {c.error}
                    </pre>
                  )}
                </div>
              </details>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function CallTable({
  items,
  onWho,
}: {
  items: Call[]
  onWho: (id: string) => void
}) {
  return (
    <Table className="tabular-nums">
      <TableHeader>
        <TableRow className="bg-muted/40 hover:bg-muted/40">
          <TableHead className="h-10 pl-5">When</TableHead>
          <TableHead>Who</TableHead>
          <TableHead>What for</TableHead>
          <TableHead className="text-right">Tokens</TableHead>
          <TableHead className="text-right">Cost</TableHead>
          <TableHead className="text-right">Time</TableHead>
          <TableHead className="pr-5 text-right">Result</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((u, i) => (
          <TableRow key={`${u.at}-${i}`} className="align-top">
            <TableCell className="pl-5 text-xs text-muted-foreground">
              {fmtDate(u.at)}
            </TableCell>
            <TableCell className="max-w-36">
              <button
                type="button"
                className={WHO_BUTTON}
                title={`Only ${u.who}`}
                onClick={() => onWho(u.who_id)}
              >
                {u.who}
              </button>
            </TableCell>
            <TableCell className="max-w-80 whitespace-normal">
              <div>{PURPOSE[u.purpose] ?? u.purpose}</div>
              <div className="font-mono text-xs text-muted-foreground">
                {u.model}
              </div>
              {u.error && (
                <div className="mt-1 font-mono text-xs break-words text-destructive">
                  {u.error}
                </div>
              )}
            </TableCell>
            <TableCell className="text-right text-xs">
              {u.tokens_in != null
                ? `${num(u.tokens_in)} → ${num(u.tokens_out ?? 0)}`
                : u.chars != null
                  ? `${num(u.chars)} chars`
                  : "–"}
            </TableCell>
            <TableCell className="text-right text-xs">
              {typeof u.cost === "number" ? money(u.cost) : "–"}
            </TableCell>
            <TableCell className="text-right text-xs">
              {duration(u.ms)}
            </TableCell>
            <TableCell className="pr-5 text-right">
              <ResultBadge failed={!!u.error}>
                {u.error ? "Failed" : "Done"}
              </ResultBadge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function ResultBadge({
  failed,
  children,
}: {
  failed: boolean
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-full px-2 text-xs font-medium",
        failed ? "bg-brand-soft text-brand-deep" : "bg-ok-soft text-ok-deep"
      )}
    >
      {children}
    </span>
  )
}

function Pager({
  page,
  size,
  total,
  onPage,
}: {
  page: number
  size: number
  total: number
  onPage: (n: number) => void
}) {
  const pages = Math.max(1, Math.ceil(total / size))
  const from = (page - 1) * size + 1
  const to = Math.min(total, page * size)
  const go = (n: number) => {
    onPage(n)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }
  const btn =
    "relative size-9 rounded-full text-muted-foreground after:absolute after:-inset-0.5"
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3 text-sm text-muted-foreground tabular-nums">
      <span>
        {num(from)}–{num(to)} of {num(total)}
      </span>
      <nav aria-label="Pages" className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className={btn}
          disabled={page <= 1}
          onClick={() => go(1)}
          aria-label="First page"
        >
          <ChevronsLeftIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={btn}
          disabled={page <= 1}
          onClick={() => go(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeftIcon />
        </Button>
        <span className="px-2 text-foreground">
          Page {page} of {pages}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className={btn}
          disabled={page >= pages}
          onClick={() => go(page + 1)}
          aria-label="Next page"
        >
          <ChevronRightIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={btn}
          disabled={page >= pages}
          onClick={() => go(pages)}
          aria-label="Last page"
        >
          <ChevronsRightIcon />
        </Button>
      </nav>
    </div>
  )
}
