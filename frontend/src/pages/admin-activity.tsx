import { useState } from "react"

import { Card } from "@/components/ui/card"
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

type Change = {
  at: string
  who: string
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

type Activity = {
  days: number
  usage: Usage[]
  errors: {
    at: string
    purpose: string
    model: string
    error: string
    who: string
  }[]
  changes: Change[]
}

const PURPOSE: Record<string, string> = {
  interviewer: "Interviewer, one call per answer",
  speech_to_text: "Speech to text",
  voice: "Voice mode, spoken questions",
  summary: "Summaries",
  story: "Category stories",
  ask: "Test a customer question, one call per side",
}

/** What each change was, by the endpoint that made it. */
const ACTION: Record<string, string> = {
  setup: "Set up their account",
  sign_in: "Signed in",
  sign_out: "Signed out",
  start_session: "Started a part",
  chat: "Answered",
  add_more: "Added to an answer",
  upload_audio: "Recorded audio",
  pause: "Paused",
  confirm: "Confirmed the read-back",
  admin_login: "Admin signed in",
  admin_logout: "Admin signed out",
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

/** Every change made in the tool and what the AI costs, from the audit and usage logs. */
export function AdminActivity() {
  const [days, setDays] = useState("30")
  const [a] = useLoad<Activity>(`/admin/activity?days=${days}`)

  return (
    <main className="pb-12">
      <header className="flex animate-rise flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-4xl tracking-[-0.02em]">Activity</h1>
          <p className="mt-2 max-w-3xl text-[15px] text-pretty text-muted-foreground">
            Every change made in the tool: who made it, when, and whether it
            worked. And every AI call: what it was for, the tokens and the cost
            OpenRouter reports. Passwords and keys are never kept.
          </p>
        </div>
        <Select
          value={days}
          onValueChange={(v) => setDays(v)}
          aria-label="Period"
          options={[
            { value: "1", label: "Today" },
            { value: "7", label: "Last 7 days" },
            { value: "30", label: "Last 30 days" },
            { value: "90", label: "Last 90 days" },
          ]}
        />
      </header>

      {!a ? (
        <Spinner className="mt-10 text-muted-foreground" />
      ) : (
        <>
          <UsageCard a={a} />
          <ChangesCard changes={a.changes} />
        </>
      )}
    </main>
  )
}

function UsageCard({ a }: { a: Activity }) {
  const total = a.usage.reduce(
    (t, u) => ({
      calls: t.calls + u.calls,
      failed: t.failed + u.failed,
      tokens_in: t.tokens_in + u.tokens_in,
      tokens_out: t.tokens_out + u.tokens_out,
      cost: t.cost + u.cost,
      priced: t.priced + u.priced,
    }),
    { calls: 0, failed: 0, tokens_in: 0, tokens_out: 0, cost: 0, priced: 0 }
  )
  return (
    <Card
      className={cn(CARD, "mt-8 animate-rise gap-4 px-6 py-6 sm:px-8")}
      style={rise(1)}
    >
      <div>
        <h2 className="font-heading text-2xl">AI usage</h2>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">
          {a.days === 1 ? "Today" : `The last ${a.days} days`}:{" "}
          {num(total.calls)} calls, {money(total.cost)}.
          {total.priced < total.calls &&
            ` Cost known for ${num(total.priced)} of ${num(total.calls)} calls (OpenRouter gives none for some audio calls).`}
        </p>
      </div>
      {a.usage.length === 0 ? (
        <p className="text-sm text-muted-foreground">No AI calls yet.</p>
      ) : (
        <Table className="tabular-nums">
          <TableHeader>
            <TableRow>
              <TableHead>What for</TableHead>
              <TableHead className="text-right">Calls</TableHead>
              <TableHead className="text-right">Failed</TableHead>
              <TableHead className="text-right">Tokens in</TableHead>
              <TableHead className="text-right">Tokens out</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead className="text-right">Avg time</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {a.usage.map((u) => (
              <TableRow key={u.purpose}>
                <TableCell>
                  <div>{PURPOSE[u.purpose] ?? u.purpose}</div>
                  <div className="font-mono text-[11px] text-faint">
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
                <TableCell className="text-right">
                  {(u.ms / 1000).toFixed(1)} s
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {a.errors.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-destructive select-none">
            Latest AI failures ({a.errors.length})
          </summary>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {a.errors.map((e, i) => (
              <li key={i} className="rounded-xl bg-muted/70 px-3 py-2">
                <div className="text-xs text-muted-foreground">
                  {fmtDate(e.at)} · {PURPOSE[e.purpose] ?? e.purpose} · {e.who}{" "}
                  · <span className="font-mono">{e.model}</span>
                </div>
                <div className="mt-1 font-mono text-xs break-words">
                  {e.error}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}

function ChangesCard({ changes }: { changes: Change[] }) {
  return (
    <Card
      className={cn(CARD, "mt-6 animate-rise gap-4 px-6 py-6 sm:px-8")}
      style={rise(2)}
    >
      <div>
        <h2 className="font-heading text-2xl">Changes</h2>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">
          The latest {changes.length === 300 ? "300 " : ""}changes, newest
          first. Open one to see exactly what was sent.
        </p>
      </div>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {changes.map((c, i) => {
            const failed = c.status >= 400
            const shown = {
              ...(c.detail ?? {}),
              ...(c.body ? { sent: c.body } : {}),
            }
            return (
              <li key={i}>
                <details className="group py-2.5">
                  <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm select-none [&::-webkit-details-marker]:hidden">
                    <span className="w-36 shrink-0 text-xs text-muted-foreground tabular-nums">
                      {fmtDate(c.at)}
                    </span>
                    <span className="w-32 shrink-0 truncate font-medium">
                      {c.who}
                    </span>
                    <span className="min-w-0 flex-1">
                      {(c.action && ACTION[c.action]) ??
                        `${c.method} ${c.path}`}
                      {typeof c.detail?.name === "string" && (
                        <span className="text-muted-foreground">
                          {" "}
                          · {c.detail.name}
                        </span>
                      )}
                    </span>
                    <span
                      className={cn(
                        "text-xs tabular-nums",
                        failed
                          ? "font-medium text-destructive"
                          : "text-muted-foreground"
                      )}
                    >
                      {failed ? `Failed (${c.status})` : "Done"} · {c.ms} ms
                    </span>
                  </summary>
                  <div className="mt-2 rounded-xl bg-muted/70 px-3 py-2 font-mono text-xs">
                    <div className="text-muted-foreground">
                      {c.method} {c.path}
                      {c.query ? `?${c.query}` : ""}
                    </div>
                    {Object.keys(shown).length > 0 && (
                      <pre className="mt-1 break-words whitespace-pre-wrap">
                        {JSON.stringify(shown, null, 2)}
                      </pre>
                    )}
                  </div>
                </details>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
