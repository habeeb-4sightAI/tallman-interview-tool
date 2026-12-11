import type { UIMessage } from "ai"

// ── Shapes returned by the FastAPI backend ────────────────────

export type Status = {
  state: "not_started" | "in_progress" | "done"
  done: number
  total: number
  skipped: number
}

export type Home = {
  name: string
  role: string | null
  email: string | null
  first_visit: boolean
  last_active_at: string | null
  sections: { id: string; title: string; status: Status }[]
  categories: {
    id: string
    name: string
    subcategories: string[]
    status: Status
  }[]
  resume: {
    session_id: string
    title: string
    label: string
    revisit: boolean
    status: Status
    next_question: string | null
    follow_up: boolean
  } | null
  totals: {
    questions_done: number
    questions_total: number
    sections_done: number
    sections_total: number
    skipped: number
    categories_done: number
    categories_started: number
  }
}

export type ReadbackItem = {
  question_id: string
  question: string
  answers: {
    q: string
    a: string
    status: "answered" | "skipped" | "dont_know"
    follow: boolean
  }[]
}

/** Metadata on each chat message (AI SDK UIMessage metadata). */
export type Meta = {
  kind: "question" | "readback" | "done" | "stop" | "answer"
  turn_type?: "main" | "follow_up" | "more_detail"
  question_id?: string
  optional?: boolean
  progress?: { done: number; total: number }
  readback?: ReadbackItem[]
  action?: "answer" | "skip" | "dont_know" | "aside"
  input_mode?: "typed" | "voice" | "mixed" | null
  audio_ids?: string[]
  stt_text?: string | null
}

export type ChatMessage = UIMessage<Meta>

export type SessionView = {
  id: string
  status: "in_progress" | "paused" | "complete"
  label: string
  title: string
  next: { section: string; title: string } | null
  first_name: string
  subcategories: string[]
  messages: ChatMessage[]
  /** Already filled in by the server; null when the person has no name. Missing from older servers. */
  greeting?: string | null
  /** Voice mode's spoken lines. Missing from older servers. */
  voice?: VoiceLines
}

export type VoiceLines = {
  sorry_unclear: string[]
  sorry_connection: string
  sorry_server: string
  give_up: string
  nudge: string
  nudge_seconds: number
  end_of_part: string
}

export type Turn = {
  id: string
  question_id: string
  turn_type: "main" | "follow_up" | "more_detail" | "aside"
  question_text: string
  /** Exactly what the interviewer said, acknowledgment included. */
  shown_text?: string | null
  intent?: string | null
  answer_text: string
  answer_status: "answered" | "skipped" | "dont_know" | "aside"
  answer_word_count: number
  input_mode: "typed" | "voice" | "mixed" | null
  stt_text: string | null
  audio_ids: string[]
  /** Each recording's length in ms, in audio_ids order (null when it wasn't measured). */
  audio_ms?: (number | null)[]
  model: string | null
  answered_at: string
}

export type Overview = {
  can_send_email: boolean
  rows: {
    id: string
    name: string
    email: string | null
    role: string | null
    password_set_at: string | null
    invite_token: string
    invited_at: string | null
    invite_method: "email" | "draft" | null
    last_active_at: string | null
    sections_done: number
    sections_started: number
    cats_done: number
    cats_started: number
    answered: number
    avg_words: number | null
    over25: number | null
  }[]
  part_a: number
  categories: {
    id: string
    name: string
    started: number
    done: number
    answers: number
  }[]
  insights: {
    funnel: {
      added: number
      invited: number
      signed_up: number
      started: number
      general_done: number
      in_category: number
    }
    active_7d: number
    answers_7d: number
    skipped: number
    dont_know: number
  }
  totals: {
    people: number
    answers: number
    over25: number | null
    voice: number | null
    follow_ups: number
  }
}

export type StatSummary = {
  started: number
  done: number
  in_progress: number
  active_7d: number
  answers: number
  avg_words: number | null
  over25: number | null
  voice: number | null
  skipped: number
  dont_know: number
  follow_ups: number
  last_at: string | null
}

/** GET /admin/stats: scope "" lists categories; "general" or a category id gives detail. */
export type Stats =
  | { scope: ""; categories: ({ id: string; name: string } & StatSummary)[] }
  | {
      scope: string
      label: string
      summary: StatSummary
      sections_total: number | null
      parts: ({ id: string; name: string } & StatSummary)[]
      people: {
        id: string
        name: string
        done: boolean
        sections_done: number | null
        answers: number
        avg_words: number | null
        skipped: number
        dont_know: number
        last_at: string | null
      }[]
    }

export type InvitePreview = {
  to: string
  subject: string
  body: string
  can_send: boolean
}

export type RepDetail = {
  name: string
  role: string | null
  email: string | null
  last_active_at: string | null
  sessions: {
    id: string
    title: string
    /** null for a general interview section. */
    category_id: string | null
    revisit: boolean
    status: string
    started_at: string
    turns: Turn[]
    confirmations: {
      id: string
      rep_edit: string | null
      confirmed_at: string
      /** An admin ticked it to go into the summary and story. */
      in_summary: boolean
    }[]
  }[]
}

export type BankQuestion = {
  id: string // "G3.2" or "C7"
  text: string
  version: number
  optional: boolean
  short_ok: boolean
  /** Category ("C") questions only: the categories it is asked in; [] = every category. */
  category_ids: string[]
  /** Distinct people who have been asked it. */
  asked: number
}

export type QuestionBank = {
  sections: {
    id: string // "G1".."G10", then "C"
    title: string
    part: "A" | "B"
    /** Active, in asking order (for "C": shared first, then single-category ones). */
    questions: BankQuestion[]
    /** No longer asked, answers kept. */
    removed: BankQuestion[]
  }[]
  /** `skip`: shared category questions switched off for that category. */
  categories: { id: string; name: string; skip: string[] }[]
}

export type PromptInfo = {
  /** What the model gets now. */
  text: string
  /** The built-in prompt. */
  default: string
  /** True when an edited prompt is saved. */
  custom: boolean
  updated_at: string | null
  model: string
  /** Read-only example of what is sent with each answer. */
  turn_example: string
  /** The active version in the server's prompt collection. */
  version?: number
}

/** GET /admin/summaries/{category}: everyone who answered there, with their summary. */
export type CategorySummaries = {
  id: string
  name: string
  people: {
    rep_id: string
    name: string
    answers: number
    /** null = not written yet; stale = they answered more after it was written. */
    summary: {
      text: string
      written_at: string
      stale: boolean
      /** Set when an admin corrected it by hand; writing it again clears it. */
      edited_at?: string | null
    } | null
  }[]
  /** What the category's products are and do; the story is written from it and the answers. */
  research: string
  /** One story for the category; stale = new answers or research since it was written. */
  story: {
    text: string
    written_at: string
    stale: boolean
    edited_at?: string | null
  } | null
}

/** POST /admin/ask: the same question answered from the summaries and from the stories (null = none written). */
export type AskAnswer = { summaries: string | null; stories: string | null }

export type SettingField = {
  key: string
  label: string
  hint: string
  type: "text" | "long" | "lines" | "number"
  /** "lines": one string, one item per line. */
  value: string | number
  default: string | number
  /** An edited value is saved. */
  custom: boolean
  min?: number
  max?: number
  /** e.g. ["{total}", "{n}"] */
  placeholders?: string[]
}

export type SettingsInfo = {
  groups: { id: string; title: string; note: string; fields: SettingField[] }[]
}

// ── Fetch helpers ─────────────────────────────────────────────

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T>(
  path: string,
  init: RequestInit & { json?: unknown } = {}
): Promise<T> {
  const { json, headers, ...rest } = init
  const res = await fetch(`/api${path}`, {
    ...rest,
    method: rest.method ?? (json !== undefined ? "POST" : "GET"),
    headers: {
      ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
  if (!res.ok) throw new ApiError(res.status, await res.text())
  return res.json() as Promise<T>
}

export const textOf = (m: ChatMessage) =>
  m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")

export const fmtDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "–"

/** Orb colors are canvas fills, so they need concrete hex values (brand, light and dark). */
/** Catalog names arrive in capitals ("FULL BODY HARNESS"). Title-case them for reading; real abbreviations stay as they are. */
const ABBREVIATIONS = new Set(["ACSR", "CU/AL", "PPE", "LED", "URD"])
const SMALL = new Set(["and", "of", "the", "for", "in", "on"])
export const prettyName = (name: string) =>
  name
    .split(" ")
    .map((w, i) =>
      ABBREVIATIONS.has(w.toUpperCase())
        ? w.toUpperCase()
        : i > 0 && SMALL.has(w.toLowerCase())
          ? w.toLowerCase()
          : w.replace(
              /[^-/]+/g,
              (part) =>
                part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
            )
    )
    .join(" ")

export const brandHex = () => "#C4161C"
