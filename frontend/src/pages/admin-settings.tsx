import { useEffect, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { api, type SettingField, type SettingsInfo } from "@/lib/api"
import { cn } from "@/lib/utils"
import { CARD, errorText, plural, rise, useLoad } from "@/pages/admin"

const PRESS =
  "transition-[background-color,color,scale] duration-150 active:scale-[0.96]"

/** A "lines" value as the server keeps it: each line trimmed, blank lines dropped. */
const tidy = (f: SettingField, v: string) =>
  f.type === "lines"
    ? v
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n")
    : v.trim()

/** Same value for this field: numbers as numbers, text after tidying. */
const same = (f: SettingField, a: string, b: string | number) =>
  f.type === "number"
    ? a.trim() !== "" && Number(a) === Number(b)
    : tidy(f, a) === tidy(f, String(b))

/** A number box that is empty or out of range; the server would refuse it anyway. */
const badNumber = (f: SettingField, v: string) => {
  if (f.type !== "number") return false
  const n = Number(v)
  return (
    v.trim() === "" ||
    !Number.isFinite(n) ||
    (f.min !== undefined && n < f.min) ||
    (f.max !== undefined && n > f.max)
  )
}

export function AdminSettings() {
  const [info, reload] = useLoad<SettingsInfo>("/admin/settings")
  /** Only fields whose box differs from the loaded value. */
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [lastCount, setLastCount] = useState(0)

  const fields = info?.groups.flatMap((g) => g.fields) ?? []
  // After a save the reloaded values catch up with the edits, so compare rather than trust the keys.
  const changed = fields.filter(
    (f) => f.key in edits && !same(f, edits[f.key], f.value)
  )
  const count = changed.length
  const invalid = changed.some((f) => badNumber(f, edits[f.key]))
  if (count && count !== lastCount) setLastCount(count) // keeps the bar's text while it fades out

  const dirty = count > 0
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  if (!info) return <Spinner className="mt-10 text-muted-foreground" />

  const box = (f: SettingField) => edits[f.key] ?? String(f.value)
  const set = (f: SettingField, v: string) =>
    setEdits((prev) => {
      const next = { ...prev }
      if (same(f, v, f.value)) delete next[f.key]
      else next[f.key] = v
      return next
    })

  const save = async () => {
    setBusy(true)
    try {
      await api("/admin/settings", {
        method: "PUT",
        json: {
          values: Object.fromEntries(
            changed.map((f) => [
              f.key,
              f.type === "number"
                ? Number(edits[f.key])
                : tidy(f, edits[f.key]),
            ])
          ),
        },
      })
      toast.success("Saved. It applies from the next answer.")
      reload()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t save. Try again."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="pb-12">
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">Settings</h1>
        <p className="mt-2 max-w-3xl text-[15px] text-pretty text-muted-foreground">
          Everything the interviewer says and the limits it works within. A
          change applies from the next answer, with no restart.
        </p>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[230px_minmax(0,1fr)]">
        <nav aria-label="Groups" className="hidden lg:block">
          <ul className="sticky top-20 flex flex-col gap-0.5">
            {info.groups.map((g) => (
              <li key={g.id}>
                <a
                  href={`#g-${g.id}`}
                  className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                >
                  <span className="min-w-0 flex-1 truncate">{g.title}</span>
                  {g.fields.some((f) => changed.includes(f)) && (
                    <span
                      className="size-2 shrink-0 rounded-full bg-brand"
                      aria-label="Unsaved changes"
                    />
                  )}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-6">
          {info.groups.map((g, i) => (
            <Card
              key={g.id}
              id={`g-${g.id}`}
              className={cn(
                CARD,
                "animate-rise scroll-mt-20 py-6 [--card-spacing:--spacing(6)] sm:[--card-spacing:--spacing(8)]"
              )}
              style={rise(Math.min(i, 5))}
            >
              <CardHeader>
                <CardTitle className="font-heading text-2xl font-normal text-balance">
                  {g.title}
                </CardTitle>
                {g.note && (
                  <CardDescription className="text-pretty">
                    {g.note}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent className="flex flex-col">
                {g.fields.map((f) => (
                  <FieldRow
                    key={f.key}
                    f={f}
                    value={box(f)}
                    touched={changed.includes(f)}
                    onChange={(v) => set(f, v)}
                  />
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* One save bar for the page. A transition, not keyframes, so it can reverse mid-way. */}
      <div
        inert={!dirty}
        className={cn(
          "fixed inset-x-0 bottom-0 z-30 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] transition-[opacity,translate] duration-200 ease-out sm:px-8",
          dirty ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"
        )}
      >
        <div className="mx-auto flex max-w-md items-center gap-2 rounded-full bg-card p-2 pl-5 shadow-card">
          <span className="flex-1 text-sm tabular-nums">
            {plural(lastCount, "change")}
          </span>
          <Button
            variant="ghost"
            className={cn("h-10 rounded-full px-4", PRESS)}
            disabled={busy}
            onClick={() => setEdits({})}
          >
            Discard
          </Button>
          <Button
            className={cn("h-10 rounded-full px-5", PRESS)}
            disabled={busy || invalid}
            onClick={save}
          >
            {busy && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </div>
      </div>
    </main>
  )
}

function FieldRow({
  f,
  value,
  touched,
  onChange,
}: {
  f: SettingField
  value: string
  touched: boolean
  onChange: (value: string) => void
}) {
  const id = `setting-${f.key}`
  const range =
    f.min !== undefined && f.max !== undefined ? `${f.min} to ${f.max}` : null
  return (
    <div className="flex flex-col gap-2 border-t py-5 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex min-h-6 items-center gap-3">
        <label htmlFor={id} className="flex-1 text-[15px] font-medium">
          {f.label}
          {f.custom && !touched && (
            <Badge variant="secondary" className="ml-2 align-middle">
              Edited
            </Badge>
          )}
        </label>
        {!same(f, value, f.default) && (
          <Button
            variant="ghost"
            className={cn(
              "-my-2 -mr-3 h-10 rounded-full px-3 text-muted-foreground",
              PRESS
            )}
            onClick={() => onChange(String(f.default))}
          >
            Reset
          </Button>
        )}
      </div>
      {f.hint && (
        <p className="-mt-1 text-sm text-pretty text-muted-foreground">
          {f.hint}
        </p>
      )}

      {f.type === "number" ? (
        <div className="flex items-center gap-3">
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            min={f.min}
            max={f.max}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={badNumber(f, value) || undefined}
            className="h-10 w-28 tabular-nums"
          />
          {range && (
            <span className="text-sm text-muted-foreground tabular-nums">
              {range}
            </span>
          )}
        </div>
      ) : (
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={f.type === "long" ? 14 : f.type === "lines" ? 4 : 2}
          className={cn(
            "leading-relaxed",
            f.type !== "text" && "field-sizing-fixed resize-y"
          )}
        />
      )}

      {(f.type === "lines" || f.placeholders?.length) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
          {f.type === "lines" && <span>One per line</span>}
          {!!f.placeholders?.length && (
            <span className="flex flex-wrap items-center gap-1.5">
              You can use:
              {f.placeholders.map((ph) => (
                <code
                  key={ph}
                  className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                >
                  {ph}
                </code>
              ))}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
