import { CopyIcon, SparklesIcon } from "lucide-react"
import { useState } from "react"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Select } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { api, type CategorySummaries, type Overview } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  CARD,
  errorText,
  plural,
  rise,
  shortDate,
  useLoad,
} from "@/pages/admin"

const PRESS =
  "transition-[background-color,color,scale] duration-150 active:scale-[0.96]"
const summaries = (n: number) => `${n} ${n === 1 ? "summary" : "summaries"}`
const people = (n: number) => (n === 1 ? "1 person" : `${n} people`)

/** One AI summary per person per category, and a box to test what they can answer. */
export function AdminSummaries() {
  const [params, setParams] = useSearchParams()
  const c = params.get("c") ?? ""
  const [o] = useLoad<Overview>("/admin/overview")
  const [data, reload] = useLoad<CategorySummaries>(
    c ? `/admin/summaries/${encodeURIComponent(c)}` : null
  )
  const view = data?.id === c ? data : null
  const [writing, setWriting] = useState(false)
  const [question, setQuestion] = useState("")
  const [everywhere, setEverywhere] = useState(false)
  const [asking, setAsking] = useState(false)
  const [answer, setAnswer] = useState<{ q: string; a: string } | null>(null)

  const todo =
    view?.people.filter((p) => !p.summary || p.summary.stale).length ?? 0
  const written = view?.people.filter((p) => p.summary) ?? []

  const summarize = async () => {
    setWriting(true)
    try {
      const r = await api<{ written: number; failed: number }>(
        `/admin/summaries/${encodeURIComponent(c)}`,
        { json: { redo: todo === 0 } }
      )
      if (r.failed)
        toast.error(`${summaries(r.failed)} couldn’t be written. Try again.`)
      else toast.success(`Wrote ${summaries(r.written)}.`)
      reload()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t write the summaries. Try again."))
    } finally {
      setWriting(false)
    }
  }

  const ask = async () => {
    const q = question.trim()
    setAsking(true)
    try {
      const r = await api<{ answer: string }>("/admin/ask", {
        json: { question: q, category_id: everywhere || !c ? null : c },
      })
      setAnswer({ q, a: r.answer })
    } catch (e) {
      toast.error(errorText(e, "Couldn’t get an answer. Try again."))
    } finally {
      setAsking(false)
    }
  }

  const copyAll = async () => {
    await navigator.clipboard.writeText(
      written
        .map((p) => `${view!.name} · ${p.name}\n\n${p.summary!.text}`)
        .join("\n\n---\n\n")
    )
    toast.success("Copied.")
  }

  return (
    <main>
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">Summaries</h1>
        <p className="mt-2 max-w-3xl text-[15px] text-pretty text-muted-foreground">
          The AI writes one summary per person per category from everything they
          said there. Ask a question to see whether the summaries can answer it.
        </p>
      </header>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Select
          value={c}
          onValueChange={(v) => {
            setParams(v ? { c: v } : {})
            setAnswer(null)
          }}
          aria-label="Category"
          className="w-full sm:w-80"
          options={[
            { value: "", label: "Pick a category" },
            ...(o?.categories ?? []).map((x) => ({
              value: x.id,
              label: x.started ? `${x.name} · ${x.started}` : x.name,
            })),
          ]}
        />
        {view && view.people.length > 0 && (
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
        )}
        {written.length > 0 && (
          <Button
            variant="outline"
            className={cn("h-10 rounded-full px-4", PRESS)}
            onClick={copyAll}
          >
            <CopyIcon data-icon="inline-start" />
            Copy all
          </Button>
        )}
      </div>

      <Card
        className={cn(CARD, "mt-8 animate-rise gap-3 px-6 py-6 sm:px-8")}
        style={rise(1)}
      >
        <h2 className="font-heading text-2xl">Ask the summaries</h2>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (question.trim() && !asking) ask()
          }}
        >
          <Textarea
            aria-label="Question"
            placeholder="For example: a customer asks for a shotgun stick. Which category is that?"
            value={question}
            maxLength={2000}
            onChange={(e) => setQuestion(e.target.value)}
            className="min-h-20 rounded-xl"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={everywhere || !c ? "all" : "one"}
              onValueChange={(v) => setEverywhere(v === "all")}
              aria-label="Which summaries"
              disabled={!c}
              options={[
                ...(view ? [{ value: "one", label: `Only ${view.name}` }] : []),
                { value: "all", label: "Every category" },
              ]}
            />
            <Button
              type="submit"
              className={cn("h-10 rounded-full px-4", PRESS)}
              disabled={!question.trim() || asking}
            >
              {asking && <Spinner data-icon="inline-start" />}
              Ask
            </Button>
          </div>
        </form>
        {answer && (
          <div className="mt-2 rounded-xl bg-muted p-4">
            <p className="text-sm text-muted-foreground">{answer.q}</p>
            <p className="mt-2 text-[15px] leading-relaxed whitespace-pre-wrap">
              {answer.a}
            </p>
          </div>
        )}
      </Card>

      {!c && (
        <p className="mt-10 text-muted-foreground">
          Pick a category to see its summaries.
        </p>
      )}
      {c && !view && <Spinner className="mt-10 text-muted-foreground" />}
      {view && view.people.length === 0 && (
        <p className="mt-10 text-muted-foreground">
          Nobody has answered in {view.name} yet.
        </p>
      )}
      <div className="mt-6 grid items-start gap-5 md:grid-cols-2">
        {view?.people.map((p, i) => (
          <Card
            key={p.rep_id}
            className={cn(CARD, "animate-rise gap-3 px-6")}
            style={rise(Math.min(i + 2, 6))}
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-medium tracking-tight">
                {p.name}
              </h2>
              <span className="text-sm text-muted-foreground tabular-nums">
                {plural(p.answers, "answer")}
                {p.summary && ` · written ${shortDate(p.summary.written_at)}`}
              </span>
              {p.summary?.stale && (
                <Badge variant="secondary">Answered more since</Badge>
              )}
            </div>
            {p.summary ? (
              <p className="text-[15px] leading-relaxed whitespace-pre-wrap">
                {p.summary.text}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">Not written yet.</p>
            )}
          </Card>
        ))}
      </div>
    </main>
  )
}
