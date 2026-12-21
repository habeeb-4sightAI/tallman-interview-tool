import {
  ActivityIcon,
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  CopyIcon,
  CornerDownRightIcon,
  DownloadIcon,
  FileTextIcon,
  FolderTreeIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  ListChecksIcon,
  LogOutIcon,
  MailIcon,
  MenuIcon,
  MicIcon,
  MoreHorizontalIcon,
  NotebookTextIcon,
  PencilIcon,
  PlusIcon,
  ScrollTextIcon,
  SendIcon,
  Settings2Icon,
  Trash2Icon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  Link,
  NavLink,
  Outlet,
  useNavigate,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router"

import { Logo } from "@/components/logo"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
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
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { PasswordInput } from "@/components/ui/password-input"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import VoiceNote from "@/components/ui/voice-note"
import {
  api,
  ApiError,
  brandHex,
  errorText,
  fmtDate,
  prettyName,
  prettyPath,
  type InvitePreview,
  type Overview,
  type RepDetail,
  type Turn,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import { Breakdown, OverallStats } from "./admin-insights"

type Person = Overview["rows"][number]
type Category = Overview["categories"][number]
export const CARD = "rounded-3xl shadow-card ring-0"
export const rise = (i: number) => ({ "--i": i }) as React.CSSProperties

/** "8:56 PM" for today, "Dec 5" otherwise; the full date is in the tooltip. */
export const shortDate = (iso: string | null) => {
  if (!iso) return "–"
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString("en-US", { timeStyle: "short" })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

/** The admin pages, grouped; the sidebar and the phone menu both list them. */
const NAV: {
  title?: string
  links: { to: string; label: string; icon: LucideIcon; end?: boolean }[]
}[] = [
  {
    links: [
      { to: "/admin", label: "Overview", icon: LayoutDashboardIcon, end: true },
    ],
  },
  {
    title: "Review answers",
    links: [
      { to: "/admin/compare", label: "Compare", icon: Columns2Icon },
      { to: "/admin/summaries", label: "Summaries", icon: NotebookTextIcon },
    ],
  },
  {
    title: "Set up the interview",
    links: [
      { to: "/admin/questions", label: "Questions", icon: ListChecksIcon },
      { to: "/admin/categories", label: "Categories", icon: FolderTreeIcon },
      { to: "/admin/prompt", label: "Prompt", icon: ScrollTextIcon },
    ],
  },
  {
    title: "System",
    links: [
      { to: "/admin/activity", label: "Activity", icon: ActivityIcon },
      { to: "/admin/settings", label: "Settings", icon: Settings2Icon },
    ],
  },
]

function AdminNav({ onPick }: { onPick?: () => void }) {
  const { pathname } = useLocation()
  return (
    <nav aria-label="Admin" className="flex flex-col gap-6">
      {NAV.map((group, i) => (
        <div key={i} className="flex flex-col gap-0.5">
          {group.title && (
            <p className="px-3 pb-1.5 text-xs font-medium text-muted-foreground">
              {group.title}
            </p>
          )}
          {group.links.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={onPick}
              className={({ isActive }) =>
                cn(
                  "group/nav flex h-10 items-center gap-3 rounded-xl px-3 text-sm transition-[background-color,color,box-shadow,scale] duration-150 active:scale-[0.96]",
                  // A person's transcript is part of the overview.
                  isActive ||
                    (to === "/admin" && pathname.startsWith("/admin/rep/"))
                    ? "bg-card font-medium text-foreground shadow-card"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                )
              }
            >
              <Icon
                aria-hidden
                className="size-4 shrink-0 group-aria-[current=page]/nav:text-brand"
              />
              {label}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  )
}

/** On a phone the sidebar slides in from the left. */
function PhoneNav() {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="ghost"
        size="icon"
        className="size-10 shrink-0 rounded-full text-muted-foreground active:scale-[0.96] lg:hidden"
        aria-label="Menu"
        onClick={() => setOpen(true)}
      >
        <MenuIcon />
      </Button>
      <DialogContent className="top-0 left-0 h-dvh w-72 max-w-[85vw] translate-x-0 translate-y-0 content-start gap-6 rounded-none rounded-r-3xl p-4 pt-5 duration-200 sm:max-w-72 data-open:zoom-in-100 data-open:slide-in-from-left data-closed:zoom-out-100 data-closed:slide-out-to-left">
        <DialogTitle className="sr-only">Admin menu</DialogTitle>
        <span className="flex items-center gap-3 px-1">
          <Logo className="h-9" />
          <span className="text-sm font-medium tracking-tight">
            Discovery{" "}
            <span className="font-normal text-muted-foreground">admin</span>
          </span>
        </span>
        <AdminNav onPick={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

/** Shows the sign-in form until /api/admin accepts the cookie. */
export function AdminShell() {
  const [state, setState] = useState<"checking" | "out" | "in">("checking")
  useEffect(() => {
    api("/admin/overview")
      .then(() => setState("in"))
      .catch(() => setState("out"))
  }, [])

  if (state === "checking")
    return (
      <div className="flex min-h-page items-center justify-center">
        <Spinner className="text-muted-foreground" />
      </div>
    )
  if (state === "out") return <SignIn onIn={() => setState("in")} />

  return (
    <div className="min-h-page">
      <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur-md">
        <div className="flex h-14 items-center gap-2 px-3 sm:px-4 lg:px-6">
          <PhoneNav />
          <Link
            to="/admin"
            className="flex items-center gap-3 rounded-md outline-offset-4"
          >
            <Logo className="h-9" />
            <span className="text-sm font-medium tracking-tight">
              Discovery{" "}
              <span className="font-normal text-muted-foreground">admin</span>
            </span>
          </Link>
          <Button
            variant="ghost"
            className="ml-auto h-10 shrink-0 gap-2 rounded-full px-3 text-muted-foreground active:scale-[0.96]"
            onClick={async () => {
              await api("/admin/logout", { json: {} })
              setState("out")
            }}
          >
            <LogOutIcon data-icon="inline-start" />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </div>
      </header>
      <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="hidden border-r lg:block">
          <div className="sticky top-14 h-[calc(100dvh-3.5rem-var(--footer-space))] overflow-y-auto px-3 py-6">
            <AdminNav />
          </div>
        </aside>
        <div className="min-w-0 px-5 pt-8 pb-24 sm:px-8 sm:pt-10">
          <div className="mx-auto max-w-6xl">
            <Outlet />
          </div>
        </div>
      </div>
    </div>
  )
}

function SignIn({ onIn }: { onIn: () => void }) {
  const [key, setKey] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <main className="mx-auto flex min-h-page max-w-sm flex-col justify-center px-6">
      <form
        className="animate-rise"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            await api("/admin/login", { json: { key } })
            onIn()
          } catch (err) {
            toast.error(
              err instanceof ApiError && err.status === 401
                ? "That key didn’t work"
                : "Couldn’t reach the server. Is the backend running?"
            )
          } finally {
            setBusy(false)
          }
        }}
      >
        <Logo className="h-11" />
        <h1 className="mt-6 font-heading text-4xl tracking-[-0.02em]">Admin</h1>
        <FieldGroup className="mt-8">
          <Field>
            <FieldLabel htmlFor="admin-key">Admin key</FieldLabel>
            <PasswordInput
              id="admin-key"
              value={key}
              onChange={setKey}
              strength={false}
              autoComplete="current-password"
            />
          </Field>
          <Button
            type="submit"
            className="h-11 rounded-full"
            disabled={!key || busy}
          >
            {busy && <Spinner data-icon="inline-start" />}
            Sign in
          </Button>
        </FieldGroup>
      </form>
    </main>
  )
}

export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null)
  const load = useCallback(() => {
    if (!path) return
    api<T>(path)
      .then(setData)
      .catch((e) =>
        toast.error(
          e instanceof ApiError && e.status === 401
            ? "Signed out. Reload to sign in."
            : "Couldn’t load."
        )
      )
  }, [path])
  useEffect(load, [load])
  return [data, load] as const
}

export const exportUrl = (params: Record<string, string | undefined>) => {
  const q = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v) as [string, string][]
  )
  return `/api/admin/export?${q}`
}

/** Markdown / CSV / JSON as one joined control. */
function ExportButtons({
  params,
  className,
}: {
  params: Record<string, string | undefined>
  className?: string
}) {
  return (
    <div
      className={cn(
        "inline-flex overflow-hidden rounded-full bg-card shadow-card",
        className
      )}
      role="group"
      aria-label="Download"
    >
      {(["md", "csv", "json"] as const).map((f, i) => (
        <a
          key={f}
          href={exportUrl({ ...params, format: f })}
          className={cn(
            "flex h-10 items-center gap-1.5 px-3.5 text-sm font-medium transition-colors hover:bg-muted",
            i > 0 && "border-l"
          )}
        >
          {i === 0 && <DownloadIcon className="size-4 text-muted-foreground" />}
          {f === "md" ? "Markdown" : f.toUpperCase()}
        </a>
      ))}
    </div>
  )
}

export function AdminOverview() {
  const [o, reload] = useLoad<Overview>("/admin/overview")
  const [inviting, setInviting] = useState<Person | null>(null)
  const [resetting, setResetting] = useState<Person | null>(null)
  const [editing, setEditing] = useState<Person | null>(null)
  const [removing, setRemoving] = useState<Removal | null>(null)
  const [adding, setAdding] = useState<true | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [exportCat, setExportCat] = useState("")

  if (!o) return <Spinner className="mt-10 text-muted-foreground" />

  const signedUp = o.rows.filter((r) => r.password_set_at).length
  const tops = o.categories.filter((c) => !c.parent_id)
  // Whoever was active last comes first: that is who the reviewer looks for.
  const people = [...o.rows].sort(
    (a, b) =>
      (b.last_active_at ?? "").localeCompare(a.last_active_at ?? "") ||
      a.name.localeCompare(b.name)
  )
  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })

  return (
    <main className="flex flex-col gap-10">
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">Overview</h1>
        <p className="mt-2 text-[15px] text-muted-foreground tabular-nums">
          {o.totals.people} {o.totals.people === 1 ? "person" : "people"} added,{" "}
          {signedUp} signed up, {o.totals.answers} answers so far.
        </p>
      </header>

      <section className="animate-rise" style={rise(1)}>
        <Card className={cn(CARD, "gap-0 overflow-hidden py-0")}>
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 pt-5 pb-4">
            <div>
              <h2 className="font-heading text-2xl">People</h2>
              <p className="mt-1 text-sm text-pretty text-muted-foreground">
                Who has done what. Each tick is one of the {tops.length}{" "}
                categories; open a person to see them by name.
              </p>
            </div>
            <Button
              className="h-10 rounded-full px-4 active:scale-[0.96]"
              onClick={() => setAdding(true)}
            >
              <PlusIcon data-icon="inline-start" />
              Add person
            </Button>
          </div>
          {o.rows.length === 0 ? (
            <Empty className="border-t">
              <EmptyHeader>
                <EmptyTitle>No one yet</EmptyTitle>
                <EmptyDescription>
                  Add the first person, then send them their invite.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table className="border-t">
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="h-10 pl-5">Person</TableHead>
                  <TableHead>General interview</TableHead>
                  <TableHead>Categories</TableHead>
                  <TableHead className="text-right">Answers</TableHead>
                  <TableHead className="pl-6">Last active</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="tabular-nums">
                {people.map((r) => (
                  <PersonRow
                    key={r.id}
                    r={r}
                    partA={o.part_a}
                    subCounts={o.sub_counts}
                    tops={tops}
                    open={open.has(r.id)}
                    onToggle={() => toggle(r.id)}
                    onInvite={() => setInviting(r)}
                    onReset={() => setResetting(r)}
                    onEdit={() => setEditing(r)}
                    onRemove={() => setRemoving(removePerson(r))}
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      </section>

      <OverallStats o={o} />
      <Breakdown o={o} />

      <section
        className="grid animate-rise gap-6 lg:grid-cols-2"
        style={rise(5)}
      >
        <CategoryCoverage o={o} onChanged={reload} />
        <Card className={cn(CARD, "self-start")}>
          <CardHeader>
            <CardTitle className="font-heading text-2xl font-normal">
              Export
            </CardTitle>
            <CardDescription>
              Every question and raw answer, with follow-ups and what the
              interviewer said.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <Select
              value={exportCat}
              onValueChange={setExportCat}
              aria-label="What to export"
              className="w-full"
              options={[
                { value: "", label: "All answers" },
                ...o.categories.map((c) => ({
                  value: c.id,
                  label: prettyPath(c.name),
                })),
              ]}
            />
            <ExportButtons params={{ category_id: exportCat }} />
          </CardContent>
        </Card>
      </section>

      <ItemDialog item={adding} onClose={() => setAdding(null)}>
        {() => (
          <AddPerson
            onClose={() => setAdding(null)}
            onAdded={() => {
              setAdding(null)
              reload()
            }}
          />
        )}
      </ItemDialog>
      <InviteDialog
        person={inviting}
        onClose={() => setInviting(null)}
        onDone={() => {
          setInviting(null)
          reload()
        }}
      />
      <ResetDialog
        person={resetting}
        onClose={() => setResetting(null)}
        onDone={(p) => {
          setResetting(null)
          reload()
          setInviting(p) // straight on to sending the new link
        }}
      />
      <ItemDialog item={editing} onClose={() => setEditing(null)}>
        {(person) => (
          <EditPerson
            person={person}
            onClose={() => setEditing(null)}
            onDone={() => {
              setEditing(null)
              reload()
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
              reload()
            }}
          />
        )}
      </ItemDialog>
    </main>
  )
}

function AddPerson({
  onClose,
  onAdded,
}: {
  onClose: () => void
  onAdded: () => void
}) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!name.trim()) return
        setBusy(true)
        try {
          await api("/admin/reps", { json: { name, email } })
        } catch (err) {
          toast.error(
            err instanceof ApiError && err.status === 400
              ? "That email address doesn’t look right"
              : "Couldn’t add. Try again."
          )
          return
        } finally {
          setBusy(false)
        }
        onAdded()
        toast.success("Person added", {
          description: "Use Send invite in their row.",
        })
      }}
    >
      <DialogHeader>
        <DialogTitle className="font-heading text-2xl font-normal">
          Add a person
        </DialogTitle>
        <DialogDescription>
          You can send their invite from their row once they’re added.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="add-name">Name</FieldLabel>
          <Input
            id="add-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="add-email">Email (optional)</FieldLabel>
          <Input
            id="add-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@company.com"
          />
        </Field>
      </FieldGroup>
      <DialogButtons onClose={onClose} busy={busy} disabled={!name.trim()}>
        Add person
      </DialogButtons>
    </form>
  )
}

/** A thin bar with the count next to it: "3 of 10". */
function Meter({
  done,
  total,
  label,
}: {
  done: number
  total: number
  label: string
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className="h-1.5 w-16 overflow-hidden rounded-full bg-muted"
        aria-hidden
      >
        <span
          className={cn(
            "block h-full rounded-full",
            done >= total ? "bg-ok" : "bg-brand"
          )}
          style={{ width: `${(done / Math.max(total, 1)) * 100}%` }}
        />
      </span>
      <span>{label}</span>
    </div>
  )
}

/** "just now", "5 minutes ago", "yesterday", "3 days ago", then the date. */
export const ago = (iso: string | null) => {
  if (!iso) return "Never"
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  const rtf = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" })
  if (s < 60) return "just now"
  if (s < 3600) return rtf.format(-Math.floor(s / 60), "minute")
  if (s < 86400) return rtf.format(-Math.floor(s / 3600), "hour")
  if (s < 7 * 86400) return rtf.format(-Math.floor(s / 86400), "day")
  return shortDate(iso)
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("")

type Worked = Person["categories"][number]
type WorkGroup = { id: string; name: string; self?: Worked; subs: Worked[] }

/** A person's categories with each subcategory under its category, in sheet order. */
const byCategory = (cats: Worked[]) => {
  const groups = new Map<string, WorkGroup>()
  for (const c of cats) {
    const id = c.parent_id ?? c.id
    const g = groups.get(id) ?? { id, name: c.parent ?? c.name, subs: [] }
    if (c.parent_id) g.subs.push(c)
    else g.self = c
    groups.set(id, g)
  }
  return [...groups.values()]
}

const groupDone = (g: WorkGroup) =>
  (g.self?.done ?? true) && g.subs.every((x) => x.done)

type Progress = "done" | "going" | "none"
const STATE: Record<Progress, { label: string; tick: string; pill: string }> = {
  done: { label: "Finished", tick: "bg-ok", pill: "bg-ok-soft text-ok-deep" },
  going: {
    label: "In progress",
    tick: "bg-brand",
    pill: "bg-brand-soft text-brand-deep",
  },
  none: {
    label: "Not started",
    tick: "bg-foreground/12",
    pill: "bg-muted text-muted-foreground",
  },
}

const stateOf = (g: WorkGroup | undefined): Progress =>
  !g ? "none" : groupDone(g) ? "done" : "going"

/** One tick per item, in order, coloured by progress; each names itself on hover. */
function Ticks({
  items,
  label,
  fill,
  className,
}: {
  items: { id: string; name: string | null; state: Progress }[]
  label: string
  /** Share a fixed width (one line however many there are) instead of a fixed tick size. */
  fill?: boolean
  className?: string
}) {
  return (
    <div
      role="img"
      aria-label={label}
      className={cn(
        "flex",
        fill ? "gap-[2px]" : "flex-wrap gap-[3px]",
        className
      )}
    >
      {items.map((x) => (
        <span
          key={x.id}
          title={`${x.name ? `${prettyName(x.name)}: ` : ""}${STATE[x.state].label}`}
          className={cn(
            "h-3.5 rounded-full",
            fill ? "min-w-0 flex-1" : "w-1",
            STATE[x.state].tick
          )}
        />
      ))}
    </div>
  )
}

function StatePill({ state }: { state: Progress }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap",
        STATE[state].pill
      )}
    >
      {STATE[state].label}
    </span>
  )
}

/** What the tick colours mean. */
function TickKey() {
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {(["done", "going", "none"] as const).map((k) => (
        <span key={k} className="flex items-center gap-1.5">
          <span className={cn("h-3 w-1 rounded-full", STATE[k].tick)} />
          {STATE[k].label}
        </span>
      ))}
    </span>
  )
}

/** What a person did last, in words: "Finished Blocks", "Paused General interview · About you". */
const latestText = (l: Person["latest"]) =>
  l &&
  `${l.status === "complete" ? "Finished" : l.status === "paused" ? "Paused" : "Working on"} ${prettyPath(l.title)}`

function PersonRow({
  r,
  partA,
  subCounts,
  tops,
  open,
  onToggle,
  onInvite,
  onReset,
  onEdit,
  onRemove,
}: {
  r: Person
  partA: number
  subCounts: Record<string, number>
  tops: { id: string; name: string }[]
  open: boolean
  onToggle: () => void
  onInvite: () => void
  onReset: () => void
  onEdit: () => void
  onRemove: () => void
}) {
  const navigate = useNavigate()
  const signedUp = !!r.password_set_at
  const groups = byCategory(r.categories)
  const byId = new Map(groups.map((g) => [g.id, g]))
  const ticks = tops.map((t) => ({ ...t, state: stateOf(byId.get(t.id)) }))
  const finished = ticks.filter((t) => t.state === "done").length
  const going = ticks.filter((t) => t.state === "going").length
  const copyLink = async () => {
    await navigator.clipboard.writeText(
      `${location.origin}/i/${r.invite_token}`
    )
    toast.success("Set-password link copied", { description: r.name })
  }
  return (
    <>
      <TableRow
        className={cn(
          "group cursor-pointer",
          open && "bg-muted/30 hover:bg-muted/30"
        )}
        onClick={onToggle}
      >
        <TableCell className="py-3.5 pl-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? "Hide" : "Show"} what ${r.name} has done`}
              onClick={(e) => {
                e.stopPropagation()
                onToggle()
              }}
              className="relative grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-[background-color,color,scale] after:absolute after:-inset-1 hover:bg-muted hover:text-foreground active:scale-[0.96]"
            >
              <ChevronRightIcon
                className={cn(
                  "size-4 transition-transform duration-200",
                  open && "rotate-90"
                )}
              />
            </button>
            <Avatar className="size-9">
              <AvatarFallback className="bg-muted text-xs font-medium">
                {initials(r.name)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Link
                  to={`/admin/rep/${r.id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="truncate font-medium underline-offset-4 hover:underline"
                >
                  {r.name}
                </Link>
              </div>
              <div
                className="max-w-44 truncate text-xs text-muted-foreground"
                title={r.email ?? undefined}
              >
                {r.role || r.email || "No email yet"}
              </div>
              {!signedUp && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onInvite()
                  }}
                  title={
                    r.invited_at
                      ? `Invited ${fmtDate(r.invited_at)}`
                      : undefined
                  }
                  className="mt-1.5 inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-[background-color,scale] hover:bg-muted active:scale-[0.96]"
                >
                  <SendIcon className="size-3" />
                  {r.invited_at ? "Invited · resend" : "Send invite"}
                </button>
              )}
            </div>
          </div>
        </TableCell>
        <TableCell>
          <Meter
            done={r.sections_done}
            total={partA}
            label={`${r.sections_done} of ${partA}`}
          />
          {r.sections_started > r.sections_done && (
            <div className="mt-1 text-xs text-muted-foreground">
              {r.sections_started - r.sections_done} in progress
            </div>
          )}
        </TableCell>
        <TableCell className="w-60">
          <div className="text-sm">
            <span className="font-medium">{finished}</span>
            <span className="text-muted-foreground">
              {" "}
              of {tops.length} finished
              {going > 0 && ` · ${going} in progress`}
            </span>
          </div>
          <Ticks
            items={ticks}
            fill
            className="mt-1.5 w-52"
            label={`${finished} of ${tops.length} categories finished, ${going} in progress`}
          />
        </TableCell>
        <TableCell className="text-right">
          {r.answers}
          {r.voice != null && (
            <div className="text-xs text-muted-foreground">
              {r.voice}% spoken
            </div>
          )}
        </TableCell>
        <TableCell className="max-w-52 pl-6">
          <div title={fmtDate(r.last_active_at)}>{ago(r.last_active_at)}</div>
          {r.latest && (
            <div
              className="truncate text-xs text-muted-foreground"
              title={latestText(r.latest) ?? undefined}
            >
              {latestText(r.latest)}
            </div>
          )}
        </TableCell>
        <TableCell className="w-12 pr-3" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-end">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-10 rounded-full text-muted-foreground"
                    aria-label={`More for ${r.name}`}
                  />
                }
              >
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => navigate(`/admin/rep/${r.id}`)}
                  >
                    <FileTextIcon />
                    Open transcript
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onEdit}>
                    <PencilIcon />
                    Edit details…
                  </DropdownMenuItem>
                  {signedUp ? (
                    <DropdownMenuItem onClick={onReset}>
                      <KeyRoundIcon />
                      Reset password…
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={copyLink}>
                      <CopyIcon />
                      Copy set-password link
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={onRemove}>
                  <Trash2Icon />
                  Remove person…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </TableCell>
      </TableRow>
      {open && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={6} className="bg-muted/30 px-5 pt-1 pb-5">
            <PersonWork
              r={r}
              partA={partA}
              groups={groups}
              subCounts={subCounts}
              total={tops.length}
            />
          </TableCell>
        </TableRow>
      )}
    </>
  )
}

/** Everything one person has done, one small card per compartment, each a way into that part of the transcript. */
function PersonWork({
  r,
  partA,
  groups,
  subCounts,
  total,
}: {
  r: Person
  partA: number
  groups: WorkGroup[]
  subCounts: Record<string, number>
  total: number
}) {
  const to = (c: string) => `/admin/rep/${r.id}?c=${encodeURIComponent(c)}`
  const box =
    "group/card flex flex-col gap-2.5 rounded-2xl bg-card p-4 whitespace-normal shadow-card transition-shadow hover:ring-1 hover:ring-foreground/10"
  const title = (name: string, state: Progress) => (
    <span className="flex items-start justify-between gap-3">
      <span className="min-w-0 leading-snug font-medium text-balance">
        {name}
      </span>
      <StatePill state={state} />
    </span>
  )
  const general: Progress =
    r.sections_done >= partA && partA > 0
      ? "done"
      : r.sections_started
        ? "going"
        : "none"
  return (
    <div className="flex animate-rise flex-col gap-4 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-sm text-pretty">
          <span className="font-medium">{r.name}</span>{" "}
          <span className="text-muted-foreground">
            worked in {groups.length} of {total} categories. Open one to read
            the answers.
          </span>
        </p>
        <TickKey />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Link to={to("general")} className={box}>
          {title("General interview", general)}
          <Meter
            done={r.sections_done}
            total={partA}
            label={`${r.sections_done} of ${partA} sections`}
          />
        </Link>
        {groups.map((g) => {
          const answers =
            (g.self?.answers ?? 0) + g.subs.reduce((n, x) => n + x.answers, 0)
          const last = [g.self, ...g.subs]
            .map((x) => x?.last_at ?? "")
            .sort()
            .at(-1)
          const subTotal = subCounts[g.id] ?? 0
          const subTicks = [
            ...g.subs.map((x) => ({
              id: x.id,
              name: x.name,
              state: (x.done ? "done" : "going") as Progress,
            })),
            ...Array.from(
              { length: Math.max(0, subTotal - g.subs.length) },
              (_, i) => ({
                id: `rest-${i}`,
                name: null,
                state: "none" as Progress,
              })
            ),
          ]
          return (
            <Link key={g.id} to={to(g.id)} className={box}>
              {title(prettyName(g.name), stateOf(g))}
              <span className="text-xs text-muted-foreground tabular-nums">
                {[
                  !g.self && "Subcategories only",
                  plural(answers, "answer"),
                  last && `last ${shortDate(last)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {subTotal > 0 && (
                <div className="flex flex-col gap-2 border-t border-border/70 pt-2.5">
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>Subcategories</span>
                    <span className="tabular-nums">
                      {g.subs.length} of {subTotal} answered
                    </span>
                  </div>
                  <Ticks
                    items={subTicks}
                    label={`${g.subs.length} of ${subTotal} subcategories answered`}
                  />
                  {g.subs.length > 0 && (
                    <ul className="flex flex-col gap-1">
                      {g.subs.map((x) => (
                        <li
                          key={x.id}
                          className="flex items-center gap-2 text-sm"
                        >
                          <span
                            className={cn(
                              "h-3 w-1 shrink-0 rounded-full",
                              STATE[x.done ? "done" : "going"].tick
                            )}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {prettyName(x.name)}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {plural(x.answers, "answer")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </Link>
          )
        })}
      </div>
    </div>
  )
}

/** Which categories people have covered, and a way in to compare their answers. */
function CategoryCoverage({
  o,
  onChanged,
}: {
  o: Overview
  onChanged: () => void
}) {
  const navigate = useNavigate()
  const [names, setNames] = useState("")
  const [renaming, setRenaming] = useState<Category | null>(null)
  const [removing, setRemoving] = useState<Removal | null>(null)
  const started = o.categories.filter((c) => c.started > 0).length
  return (
    <Card className={CARD}>
      <CardHeader>
        <CardTitle className="font-heading text-2xl font-normal">
          Categories
        </CardTitle>
        <CardDescription className="tabular-nums">
          {o.categories.length} loaded.{" "}
          {started === 0
            ? "Nobody has started one yet."
            : `${started} started by at least one person.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {o.categories.length > 0 && (
          <ul className="-mx-2 max-h-72 overflow-y-auto">
            {o.categories.map((c) => (
              <li
                key={c.id}
                className="group/cat flex items-center gap-1 rounded-xl transition-colors hover:bg-muted/70"
              >
                <Link
                  to={`/admin/compare?q=C1&c=${c.id}`}
                  className="flex min-h-10 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 text-[15px]"
                >
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      c.done ? "bg-ok" : c.started ? "bg-brand" : "bg-border"
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {prettyPath(c.name)}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {c.started === 0
                      ? "–"
                      : `${c.started} started${c.done ? ` · ${c.done} done` : ""}`}
                  </span>
                </Link>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-9 shrink-0 rounded-full text-muted-foreground opacity-0 group-focus-within/cat:opacity-100 group-hover/cat:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 [@media(hover:none)]:opacity-100"
                        aria-label={`More for ${c.name}`}
                      />
                    }
                  >
                    <MoreHorizontalIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-52">
                    <DropdownMenuItem
                      onClick={() => navigate(`/admin/compare?q=C1&c=${c.id}`)}
                    >
                      <Columns2Icon />
                      Compare answers
                    </DropdownMenuItem>
                    {!c.parent_id && (
                      <DropdownMenuItem onClick={() => setRenaming(c)}>
                        <PencilIcon />
                        Rename…
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setRemoving(removeCategory(c))}
                    >
                      <Trash2Icon />
                      Remove category…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
        )}
        <details className="group">
          <summary className="cursor-pointer list-none text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            Add categories by name
          </summary>
          <div className="mt-3 flex flex-col items-start gap-3">
            <Textarea
              value={names}
              onChange={(e) => setNames(e.target.value)}
              rows={3}
              placeholder="One category per line. Existing names are kept."
            />
            <Button
              className="rounded-full active:scale-[0.96]"
              disabled={!names.trim()}
              onClick={async () => {
                const { added } = await api<{ added: number }>(
                  "/admin/categories",
                  { json: { names: names.split("\n") } }
                )
                setNames("")
                onChanged()
                toast.success(
                  `${added} ${added === 1 ? "category" : "categories"} added`
                )
              }}
            >
              Add categories
            </Button>
          </div>
        </details>
      </CardContent>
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

export const plural = (n: number, word: string) =>
  `${n} ${word}${n === 1 ? "" : "s"}`

export { errorText }

/**
 * A dialog for one item. It keeps showing the last item while it animates
 * closed, and its body unmounts once closed, so typed text never carries over.
 */
export function ItemDialog<T>(p: {
  item: T | null
  onClose: () => void
  children: (item: T) => ReactNode
}) {
  const [last, setLast] = useState(p.item)
  if (p.item !== null && p.item !== last) setLast(p.item)
  const shown = p.item ?? last
  return (
    <Dialog
      open={p.item !== null}
      onOpenChange={(open) => !open && p.onClose()}
    >
      <DialogContent className="gap-5 rounded-3xl p-6 sm:max-w-md">
        {shown !== null && p.children(shown)}
      </DialogContent>
    </Dialog>
  )
}

export function DialogButtons(p: {
  onClose: () => void
  busy: boolean
  disabled: boolean
  destructive?: boolean
  children: ReactNode
}) {
  return (
    <DialogFooter className="-mx-6 -mb-6 rounded-b-3xl p-4 px-6">
      <Button
        type="button"
        variant="outline"
        className="rounded-full"
        onClick={p.onClose}
      >
        Cancel
      </Button>
      <Button
        type="submit"
        variant={p.destructive ? "destructive" : "default"}
        className="rounded-full"
        disabled={p.busy || p.disabled}
      >
        {p.busy && <Spinner data-icon="inline-start" />}
        {p.children}
      </Button>
    </DialogFooter>
  )
}

function EditPerson({
  person: r,
  onClose,
  onDone,
}: {
  person: Person
  onClose: () => void
  onDone: () => void
}) {
  const [name, setName] = useState(r.name)
  const [role, setRole] = useState(r.role ?? "")
  const [email, setEmail] = useState(r.email ?? "")
  const [busy, setBusy] = useState(false)
  const changed =
    name.trim() !== r.name ||
    role.trim() !== (r.role ?? "") ||
    email.trim() !== (r.email ?? "")
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await api(`/admin/reps/${r.id}`, {
            method: "PATCH",
            json: { name: name.trim(), role: role.trim(), email: email.trim() },
          })
          toast.success("Saved")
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
          Edit {r.name}
        </DialogTitle>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="edit-name">Name</FieldLabel>
          <Input
            id="edit-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="edit-role">Role</FieldLabel>
          <Input
            id="edit-role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="edit-email">Email</FieldLabel>
          <Input
            id="edit-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@company.com"
          />
          {r.password_set_at && (
            <FieldDescription>They sign in with this email.</FieldDescription>
          )}
        </Field>
      </FieldGroup>
      <DialogButtons
        onClose={onClose}
        busy={busy}
        disabled={!name.trim() || !changed}
      >
        Save
      </DialogButtons>
    </form>
  )
}

function RenameCategory({
  category: c,
  onClose,
  onDone,
}: {
  category: Category
  onClose: () => void
  onDone: () => void
}) {
  const [name, setName] = useState(c.name)
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await api(`/admin/categories/${c.id}`, {
            method: "PATCH",
            json: { name: name.trim() },
          })
          toast.success("Renamed", { description: name.trim() })
          onDone()
        } catch (err) {
          toast.error(errorText(err, "Couldn’t rename. Try again."))
        } finally {
          setBusy(false)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className="font-heading text-2xl font-normal">
          Rename {c.name}
        </DialogTitle>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="rename-category">Name</FieldLabel>
        <Input
          id="rename-category"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <FieldDescription>
          Answers stay linked to this category.
        </FieldDescription>
      </Field>
      <DialogButtons
        onClose={onClose}
        busy={busy}
        disabled={!name.trim() || name.trim() === c.name}
      >
        Save
      </DialogButtons>
    </form>
  )
}

/** What a removal deletes and how to word it. */
export type Removal = {
  name: string
  path: string
  body: string
  action: string
  /** Set when answers would be lost: offers a download and asks for the name to be typed. */
  download?: { href: string; label: string }
}

const removePerson = (r: Person): Removal => ({
  name: r.name,
  path: `/admin/reps/${r.id}`,
  action: "Remove person",
  body: r.answered
    ? `This deletes ${r.name}, their answers to ${plural(r.answered, "question")} (follow-ups included) and any voice recordings. It can’t be undone.`
    : "They haven’t answered anything yet. This removes them from the list.",
  download: r.answered
    ? {
        href: exportUrl({ format: "md", rep_id: r.id }),
        label: "Download their answers first",
      }
    : undefined,
})

const removeCategory = (c: Category): Removal => ({
  name: c.name,
  path: `/admin/categories/${c.id}`,
  action: "Remove category",
  body: c.answers
    ? `${c.started === 1 ? "1 person has" : `${c.started} people have`} answered in this category. This deletes the category and their ${plural(c.answers, "answer")} and recordings in it, for everyone. It can’t be undone.`
    : "Nobody has answered in it yet. This removes it from the list people can pick.",
  download: c.answers
    ? {
        href: exportUrl({ format: "md", category_id: c.id }),
        label: "Download these answers first",
      }
    : undefined,
})

export function ConfirmRemove({
  removal: r,
  onClose,
  onDone,
}: {
  removal: Removal
  onClose: () => void
  onDone: () => void
}) {
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const confirmed =
    !r.download || typed.trim().toLowerCase() === r.name.trim().toLowerCase()
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await api(r.path, { method: "DELETE" })
          toast.success("Removed", { description: r.name })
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
          Remove {r.name}?
        </DialogTitle>
        <DialogDescription>{r.body}</DialogDescription>
        {r.download && (
          <a
            href={r.download.href}
            className="inline-flex items-center gap-1.5 self-start text-sm font-medium underline-offset-4 hover:underline"
          >
            <DownloadIcon className="size-4 text-muted-foreground" />
            {r.download.label}
          </a>
        )}
      </DialogHeader>
      {r.download && (
        <Field>
          <FieldLabel htmlFor="remove-confirm">
            Type {r.name} to confirm
          </FieldLabel>
          <Input
            id="remove-confirm"
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
          />
        </Field>
      )}
      <DialogButtons
        onClose={onClose}
        busy={busy}
        disabled={!confirmed}
        destructive
      >
        {!busy && <Trash2Icon data-icon="inline-start" />}
        {r.action}
      </DialogButtons>
    </form>
  )
}

function ResetDialog(p: {
  person: Person | null
  onClose: () => void
  onDone: (person: Person) => void
}) {
  const [busy, setBusy] = useState(false)
  const name = useLastName(p.person)
  return (
    <Dialog open={!!p.person} onOpenChange={(open) => !open && p.onClose()}>
      <DialogContent className="gap-5 rounded-3xl p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-2xl font-normal">
            Reset {name}’s password?
          </DialogTitle>
          <DialogDescription>
            They are signed out on every device and their old link stops
            working. You then send them a new link to set a password. Their
            answers are kept.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="-mx-6 -mb-6 rounded-b-3xl p-4 px-6">
          <Button
            variant="outline"
            className="rounded-full"
            onClick={p.onClose}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            className="rounded-full"
            disabled={busy}
            onClick={async () => {
              const person = p.person
              if (!person) return
              setBusy(true)
              try {
                await api(`/admin/reps/${person.id}/reset`, { json: {} })
                toast.success("Password reset", {
                  description: `${person.name} is signed out. Send them the new link.`,
                })
                p.onDone(person)
              } catch {
                toast.error("Couldn’t reset. Try again.")
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <KeyRoundIcon data-icon="inline-start" />
            )}
            Reset password
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The person's name, kept while the dialog animates closed (when person is already null). */
function useLastName(person: Person | null) {
  const [last, setLast] = useState(person?.name ?? "")
  if (person && person.name !== last) setLast(person.name)
  return person?.name ?? last
}

const isLocal = (origin: string) =>
  /^https?:\/\/(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(origin)

/** Preview the invite, then send it from the server (SMTP) or open it in the admin's own email app. */
function InviteDialog(p: {
  person: Person | null
  onClose: () => void
  onDone: () => void
}) {
  const [loaded, setLoaded] = useState<(InvitePreview & { id: string }) | null>(
    null
  )
  const [to, setTo] = useState("")
  const [busy, setBusy] = useState<"email" | "draft" | null>(null)
  const name = useLastName(p.person)
  const origin = location.origin
  const id = p.person?.id
  const preview = loaded && loaded.id === id ? loaded : null // never show the previous person's invite

  useEffect(() => {
    if (!id) return
    api<InvitePreview>(
      `/admin/reps/${id}/invite?base_url=${encodeURIComponent(origin)}`
    )
      .then((pv) => {
        setLoaded({ ...pv, id })
        setTo(pv.to)
      })
      .catch(() => toast.error("Couldn’t load the invite."))
  }, [id, origin])

  const validTo = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to.trim())

  const record = async (method: "email" | "draft") => {
    setBusy(method)
    try {
      await api(`/admin/reps/${id}/invite`, {
        json: { email: to.trim(), base_url: origin, method },
      })
      if (method === "email")
        toast.success("Invite sent", { description: to.trim() })
      p.onDone()
    } catch (e) {
      toast.error(errorText(e, "Couldn’t send."))
    } finally {
      setBusy(null)
    }
  }

  const openDraft = () => {
    if (!preview) return
    const href = `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(preview.subject)}&body=${encodeURIComponent(preview.body)}`
    window.location.href = href
    void record("draft")
  }

  return (
    <Dialog open={!!p.person} onOpenChange={(open) => !open && p.onClose()}>
      <DialogContent className="max-h-[90dvh] gap-5 overflow-y-auto rounded-3xl p-6 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-heading text-2xl font-normal">
            Invite {name}
          </DialogTitle>
          <DialogDescription>
            The link lets them set their password once. After that they sign in
            with email and password.
          </DialogDescription>
        </DialogHeader>

        {isLocal(origin) && (
          <Alert>
            <TriangleAlertIcon />
            <AlertTitle>This link only works on this computer</AlertTitle>
            <AlertDescription>
              The app is running at {origin}. Put it on a public address first,
              then send invites from there.
            </AlertDescription>
          </Alert>
        )}

        {!preview ? (
          <Spinner className="text-muted-foreground" />
        ) : (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="invite-to">To</FieldLabel>
              <Input
                id="invite-to"
                type="email"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="name@company.com"
                aria-invalid={!!to && !validTo}
              />
            </Field>
            <Field>
              <FieldLabel>Message</FieldLabel>
              <div className="max-h-64 overflow-y-auto rounded-xl bg-muted p-4 text-sm leading-relaxed">
                <div className="font-medium">{preview.subject}</div>
                <p className="mt-3 whitespace-pre-wrap text-muted-foreground">
                  {preview.body}
                </p>
              </div>
            </Field>
          </FieldGroup>
        )}

        <DialogFooter className="-mx-6 -mb-6 rounded-b-3xl p-4 px-6">
          <Button
            variant="outline"
            className="rounded-full"
            disabled={!preview || !validTo || !!busy}
            onClick={openDraft}
          >
            <MailIcon data-icon="inline-start" />
            Open in my email app
          </Button>
          {preview?.can_send && (
            <Button
              className="rounded-full"
              disabled={!validTo || !!busy}
              onClick={() => record("email")}
            >
              {busy === "email" ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <SendIcon data-icon="inline-start" />
              )}
              Send email
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const answersIn = (turns: Turn[]) =>
  turns.filter((t) => t.answer_status === "answered").length

/** The admin decides whether a read-back correction goes into the summaries. Off until ticked. */
function UseInSummary({ id, initial }: { id: string; initial: boolean }) {
  const [on, setOn] = useState(initial)
  const [busy, setBusy] = useState(false)
  return (
    <label className="mt-3 flex min-h-10 cursor-pointer items-start gap-3 border-t border-border/70 pt-3">
      <input
        type="checkbox"
        checked={on}
        disabled={busy}
        onChange={async (e) => {
          const next = e.target.checked
          setOn(next)
          setBusy(true)
          try {
            await api(`/admin/confirmations/${encodeURIComponent(id)}`, {
              method: "PUT",
              json: { in_summary: next },
            })
          } catch (err) {
            setOn(!next)
            toast.error(errorText(err, "Couldn’t save. Try again."))
          } finally {
            setBusy(false)
          }
        }}
        className="mt-0.5 size-4 shrink-0 accent-foreground"
      />
      <span>
        <span className="font-medium">Use in the summary</span>
        <span className="block text-pretty text-muted-foreground">
          Added to this person’s summary and the category story the next time
          they’re written on the Summaries page.
        </span>
      </span>
    </label>
  )
}

type Sitting = RepDetail["sessions"][number]
type Compartment = {
  id: string
  name: string
  /** Whole-category sittings under "", then one entry per subcategory. */
  parts: { sub: string | null; sittings: Sitting[] }[]
  answers: number
  done: number
  last: string
}

const natural = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true })

/** A person's sittings filed by compartment: the general interview, then each category in sheet order. */
const compartments = (rep: RepDetail): Compartment[] => {
  const at = new Map<string, Sitting[]>()
  for (const s of rep.sessions) at.set(s.group, [...(at.get(s.group) ?? []), s])
  const order = new Map(rep.group_order.map((g, i) => [g, i]))
  return [...at.entries()]
    .sort(([a], [b]) => (order.get(a) ?? 1e6) - (order.get(b) ?? 1e6))
    .map(([id, list]) => {
      const sheet = (rep.subcategories[id] ?? []).map((x) => x.name)
      const place = (name: string) =>
        sheet.includes(name) ? sheet.indexOf(name) : 1e6
      const subs = new Map<string | null, Sitting[]>()
      const oldest = [...list].sort((x, y) =>
        id === "general"
          ? natural(x.section ?? "", y.section ?? "") ||
            x.started_at.localeCompare(y.started_at)
          : x.started_at.localeCompare(y.started_at)
      )
      for (const s of oldest)
        subs.set(s.sub_name, [...(subs.get(s.sub_name) ?? []), s])
      return {
        id,
        name: list[0]!.group_name,
        parts: [...subs.entries()]
          .sort(([x], [y]) =>
            x === null ? -1 : y === null ? 1 : place(x) - place(y)
          )
          .map(([sub, sittings]) => ({ sub, sittings })),
        answers: list.reduce((n, s) => n + answersIn(s.turns), 0),
        done: list.filter((s) => s.status === "complete").length,
        last: list
          .map((s) => s.started_at)
          .sort()
          .at(-1)!,
      }
    })
}

const subCount = (b: Compartment) => {
  const n = b.parts.filter((x) => x.sub).length
  return n > 0 && `${n} ${n === 1 ? "subcategory" : "subcategories"}`
}

const sittingDot = (s: Sitting) =>
  cn(
    "size-2 shrink-0 rounded-full",
    s.status === "complete"
      ? "bg-ok"
      : answersIn(s.turns)
        ? "bg-brand"
        : "bg-border"
  )

export function AdminRep() {
  const { repId = "" } = useParams()
  const [params, setParams] = useSearchParams()
  const [rep] = useLoad<RepDetail>(`/admin/reps/${repId}`)
  // ?c= is "general", a category, or a subcategory (opens its category, scrolled to it).
  const want = params.get("c")
  useEffect(() => {
    if (!rep) return
    const el = want && document.getElementById(`cat-${want}`)
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" })
    else window.scrollTo({ top: 0, behavior: "smooth" })
  }, [rep, want])
  if (!rep) return <Spinner className="mt-10 text-muted-foreground" />
  const answers = rep.sessions.reduce((n, s) => n + answersIn(s.turns), 0)
  const boxes = compartments(rep)
  // Opens on the compartment asked for, else the one worked in last.
  const newest = [...boxes].sort((a, b) => b.last.localeCompare(a.last))[0]
  const current =
    boxes.find((b) => b.id === want) ??
    boxes.find((b) =>
      b.parts.some((x) => x.sittings.some((s) => s.category_id === want))
    ) ??
    newest ??
    null
  const pick = (id: string) =>
    setParams(
      (p) => {
        p.set("c", id)
        return p
      },
      { replace: true }
    )
  const label = (b: Compartment) => prettyName(b.name)
  const cats = boxes.filter((b) => b.id !== "general").length
  /** A category's subcategories: every one when it is open, else only those answered. answers null = not started. */
  const subList = (b: Compartment, all: boolean) => {
    const done = new Map(
      b.parts
        .filter((x) => x.sub)
        .map((x) => [
          x.sittings[0]!.category_id!,
          x.sittings.reduce((n, s) => n + answersIn(s.turns), 0),
        ])
    )
    return (rep.subcategories[b.id] ?? [])
      .map((x) => ({ ...x, answers: done.get(x.id) ?? null }))
      .filter((x) => all || x.answers != null)
  }

  return (
    <main>
      <Link
        to="/admin"
        className="inline-flex items-center gap-1.5 rounded-full text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" />
        People
      </Link>
      <div className="mt-4 flex animate-rise flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-4xl tracking-[-0.02em]">
            {rep.name}
          </h1>
          <p className="mt-2 text-[15px] text-muted-foreground tabular-nums">
            {[rep.role, rep.email].filter(Boolean).join(" · ")}
            {(rep.role || rep.email) && " · "}
            {plural(rep.sessions.length, "sitting")}, {answers} answers
            {rep.last_active_at && `, last active ${ago(rep.last_active_at)}`}
          </p>
        </div>
        <ExportButtons params={{ rep_id: repId }} />
      </div>

      {!current ? (
        <p className="mt-10 text-muted-foreground">No sittings yet.</p>
      ) : (
        <div className="mt-8 grid gap-8 lg:grid-cols-[260px_minmax(0,1fr)]">
          {/* One compartment at a time: the general interview, or one category with its subcategories. */}
          <nav aria-label="Categories" className="hidden lg:block">
            <div className="sticky top-20 flex max-h-[calc(100dvh-6rem)] flex-col gap-1 overflow-y-auto pb-4">
              <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
                {cats === 1 ? "1 category" : `${cats} categories`}
                {boxes.some((b) => b.id === "general") &&
                  " and the general interview"}
              </p>
              {boxes.map((b) => {
                const on = b.id === current.id
                const subs = subList(b, on)
                return (
                  <div key={b.id}>
                    <button
                      type="button"
                      aria-current={on ? "true" : undefined}
                      onClick={() => pick(b.id)}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition-colors",
                        on
                          ? "bg-card font-medium text-foreground shadow-card"
                          : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                      )}
                    >
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          b.done
                            ? "bg-ok"
                            : b.answers
                              ? "bg-brand"
                              : "bg-border"
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {label(b)}
                      </span>
                      <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                        {b.answers}
                      </span>
                    </button>
                    {subs.length > 0 && (
                      <ul className="mt-0.5 mb-1 ml-[15px] flex flex-col border-l border-border pl-2">
                        {subs.map((x) => (
                          <li key={x.id}>
                            {x.answers == null ? (
                              <span
                                className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground/60"
                                title="Not started"
                              >
                                <span className="min-w-0 flex-1 truncate">
                                  {prettyName(x.name)}
                                </span>
                                <span className="shrink-0">–</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => pick(x.id)}
                                aria-current={
                                  want === x.id ? "true" : undefined
                                }
                                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground aria-[current]:font-medium aria-[current]:text-foreground"
                              >
                                <span className="min-w-0 flex-1 truncate text-foreground">
                                  {prettyName(x.name)}
                                </span>
                                <span className="shrink-0 tabular-nums">
                                  {x.answers}
                                </span>
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
          </nav>

          <div className="flex min-w-0 flex-col gap-6">
            <Select
              value={current.id}
              onValueChange={pick}
              aria-label="Show"
              className="w-full lg:hidden"
              options={boxes.map((b) => ({
                value: b.id,
                label: `${label(b)} · ${plural(b.answers, "answer")}`,
              }))}
            />
            <header key={current.id} className="animate-rise">
              <h2 className="font-heading text-3xl tracking-[-0.01em]">
                {label(current)}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                {[
                  plural(
                    current.parts.reduce((n, x) => n + x.sittings.length, 0),
                    "sitting"
                  ),
                  plural(current.answers, "answer"),
                  subCount(current),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </header>
            <SubcategoryPanel
              key={`subs-${current.id}`}
              subs={subList(current, true)}
              onPick={pick}
            />
            {current.parts.map((part) => (
              <section
                key={`${current.id}-${part.sub}`}
                id={
                  part.sub ? `cat-${part.sittings[0]!.category_id}` : undefined
                }
                className="flex scroll-mt-20 flex-col gap-4"
              >
                {(current.parts.length > 1 ||
                  (rep.subcategories[current.id]?.length ?? 0) > 0) && (
                  <h3 className="flex items-center gap-2 pt-2 text-sm font-medium text-muted-foreground">
                    {part.sub ? (
                      <>
                        <CornerDownRightIcon className="size-4" />
                        <span className="text-foreground">
                          {prettyName(part.sub)}
                        </span>
                        <span>subcategory</span>
                      </>
                    ) : (
                      <span className="text-foreground">Whole category</span>
                    )}
                  </h3>
                )}
                {part.sittings.map((s, i) => (
                  <SittingCard key={s.id} s={s} i={i} />
                ))}
              </section>
            ))}
          </div>
        </div>
      )}
    </main>
  )
}

/** All of a category's subcategories: the answered ones jump to their sittings, the rest show as not started. */
function SubcategoryPanel({
  subs,
  onPick,
}: {
  subs: { id: string; name: string; answers: number | null }[]
  onPick: (id: string) => void
}) {
  if (subs.length === 0) return null
  const answered = subs.filter((x) => x.answers != null).length
  return (
    <Card className={cn(CARD, "animate-rise gap-3 p-5")} style={rise(1)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">Subcategories</h3>
        <span className="text-sm text-muted-foreground tabular-nums">
          {answered} of {subs.length} answered
        </span>
      </div>
      <ul className="grid gap-1 sm:grid-cols-2">
        {subs.map((x) => (
          <li key={x.id}>
            {x.answers == null ? (
              <div className="flex min-h-10 items-center gap-2.5 rounded-xl px-2.5 text-sm text-muted-foreground">
                <span className="size-2 shrink-0 rounded-full bg-border" />
                <span className="min-w-0 flex-1 truncate">
                  {prettyName(x.name)}
                </span>
                <span className="shrink-0 text-xs">Not started</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onPick(x.id)}
                className="group/sub flex min-h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-sm transition-colors hover:bg-muted/70"
              >
                <span className="size-2 shrink-0 rounded-full bg-ok" />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {prettyName(x.name)}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {plural(x.answers, "answer")}
                </span>
                <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/sub:translate-y-0.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function SittingCard({ s, i }: { s: Sitting; i: number }) {
  const sub = s.sub_name ?? null
  return (
    <Card
      id={`s-${s.id}`}
      className={cn(CARD, "animate-rise scroll-mt-20 gap-0 px-6 py-6 sm:px-8")}
      style={rise(Math.min(i, 5))}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2.5 font-heading text-2xl leading-tight">
          <span className={sittingDot(s)} />
          {s.group === "general"
            ? prettyPath(s.title)
            : sub
              ? prettyName(sub)
              : prettyName(s.group_name)}
          {s.revisit && (
            <span className="font-sans text-sm text-muted-foreground">
              skipped questions, revisited
            </span>
          )}
        </h3>
        <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          <Badge
            variant="secondary"
            className={s.status === "complete" ? "text-ok-deep" : undefined}
          >
            {s.status === "complete"
              ? "Confirmed"
              : s.status === "paused"
                ? "Paused"
                : "In progress"}
          </Badge>
          {fmtDate(s.started_at)}
        </span>
      </div>
      <div className="mt-6 flex flex-col gap-7">
        {s.turns.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Opened, nothing answered.
          </p>
        )}
        {s.turns.map((t) => (
          <TurnView key={t.id} t={t} />
        ))}
      </div>
      {s.confirmations.map((c) => (
        <div key={c.id} className="mt-7 rounded-2xl bg-muted p-4 text-sm">
          <div className="flex items-center gap-1.5 font-medium">
            <CheckIcon className="size-4 text-ok" />
            Read-back confirmed
          </div>
          {c.rep_edit ? (
            <>
              <p className="mt-1.5 whitespace-pre-wrap">
                <span className="text-muted-foreground">
                  Their correction:{" "}
                </span>
                {c.rep_edit}
              </p>
              {s.category_id && (
                <UseInSummary id={c.id} initial={c.in_summary} />
              )}
            </>
          ) : (
            <p className="mt-1 text-muted-foreground">No changes.</p>
          )}
        </div>
      ))}
    </Card>
  )
}

export function AdminCompare() {
  const [params, setParams] = useSearchParams()
  const q = params.get("q") ?? ""
  const c = params.get("c") ?? ""
  const [questions] =
    useLoad<{ id: string; text: string }[]>("/admin/questions")
  const [o] = useLoad<Overview>("/admin/overview")
  const isCategory = q.startsWith("C")
  const [results] = useLoad<{ name: string; turns: Turn[] }[]>(
    q
      ? `/admin/compare?question_id=${encodeURIComponent(q)}${isCategory && c ? `&category_id=${encodeURIComponent(c)}` : ""}`
      : null
  )
  const index = questions?.findIndex((x) => x.id === q) ?? -1
  const current = index >= 0 ? questions![index] : undefined
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next)
  }
  const step = (by: number) => questions && set("q", questions[index + by].id)

  return (
    <main>
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">
          Compare answers
        </h1>
        <p className="mt-2 text-[15px] text-muted-foreground">
          One question, everyone’s answers side by side.
        </p>
      </header>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Select
          value={q}
          onValueChange={(v) => set("q", v)}
          aria-label="Question"
          className="w-full max-w-full sm:w-xl"
          options={[
            { value: "", label: "Pick a question" },
            ...(questions ?? []).map((x) => ({
              value: x.id,
              label: `${x.id} · ${x.text.length > 70 ? `${x.text.slice(0, 70)}…` : x.text}`,
            })),
          ]}
        />
        {/* The category only matters for the category questions. */}
        {isCategory && (
          <Select
            value={c}
            onValueChange={(v) => set("c", v)}
            aria-label="Category"
            options={[
              { value: "", label: "All categories" },
              ...(o?.categories ?? []).map((x) => ({
                value: x.id,
                label: x.name,
              })),
            ]}
          />
        )}
        {current && (
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon"
              className="size-10 rounded-full active:scale-[0.96]"
              disabled={index <= 0}
              onClick={() => step(-1)}
              aria-label="Previous question"
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="size-10 rounded-full active:scale-[0.96]"
              disabled={index >= questions!.length - 1}
              onClick={() => step(1)}
              aria-label="Next question"
            >
              <ChevronRightIcon />
            </Button>
          </div>
        )}
        <span className="flex-1" />
        {q && (
          <Button
            nativeButton={false}
            variant="outline"
            className="h-10 rounded-full"
            render={
              <a
                href={exportUrl({
                  format: "csv",
                  question_id: q,
                  category_id: isCategory ? c : undefined,
                })}
              />
            }
          >
            <DownloadIcon data-icon="inline-start" />
            Export CSV
          </Button>
        )}
      </div>

      {!q && (
        <p className="mt-10 text-muted-foreground">
          Pick a question to see how each person answered it.
        </p>
      )}
      {current && (
        <div className="mt-8">
          <div className="font-mono text-xs text-muted-foreground">
            {current.id}
          </div>
          <p className="mt-1 max-w-3xl font-heading text-[1.7rem] leading-[1.22] tracking-[-0.012em] text-balance">
            {current.text}
          </p>
          {results && (
            <p className="mt-3 text-sm text-muted-foreground tabular-nums">
              {results.length === 0
                ? "No answers yet."
                : `${results.length} ${results.length === 1 ? "person" : "people"} answered.`}
            </p>
          )}
        </div>
      )}
      <div className="mt-6 grid items-start gap-5 md:grid-cols-2">
        {results?.map((r, i) => (
          <Card
            key={r.name}
            className={cn(CARD, "animate-rise gap-4 px-6")}
            style={rise(Math.min(i, 5))}
          >
            <h2 className="text-[15px] font-medium tracking-tight">{r.name}</h2>
            <div className="flex flex-col gap-6">
              {r.turns.map((t) => (
                <TurnView key={t.id} t={t} hideMainQuestion />
              ))}
            </div>
          </Card>
        ))}
      </div>
    </main>
  )
}

const TURN_LABEL = {
  follow_up: "Follow-up",
  more_detail: "More detail",
  aside: "Aside",
} as const

/** One turn: the question, the raw answer, and how it was given. */
export function TurnView({
  t,
  hideMainQuestion = false,
}: {
  t: Turn
  hideMainQuestion?: boolean
}) {
  const main = t.turn_type === "main"
  const aside = t.turn_type === "aside"
  const answered = t.answer_status === "answered"
  const spoken = t.input_mode && t.input_mode !== "typed"
  return (
    <div className={main ? undefined : "border-l-2 pl-4 sm:ml-1 sm:pl-5"}>
      {!(main && hideMainQuestion) && (
        <>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-muted-foreground">
              {main
                ? t.question_id
                : TURN_LABEL[t.turn_type as keyof typeof TURN_LABEL]}
            </span>
            {t.model && (
              <span title={`Asked by ${t.model}`}>asked by the AI</span>
            )}
          </div>
          {/* Main questions show the bank wording (comparable between people); the rest show what was actually said. */}
          <p className="mt-2 font-heading text-[17px] leading-snug text-pretty text-muted-foreground">
            {main ? t.question_text : (t.shown_text ?? t.question_text)}
          </p>
        </>
      )}
      <div
        className={cn(
          "text-[15px] leading-relaxed whitespace-pre-wrap",
          !(main && hideMainQuestion) && "mt-2",
          aside && "text-muted-foreground"
        )}
      >
        {answered || aside ? (
          t.answer_text
        ) : (
          <span className="text-muted-foreground">
            {t.answer_status === "skipped" ? "Skipped" : "Didn’t know"}
            {t.answer_text && `: “${t.answer_text}”`}
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
        {answered && !aside && <span>{t.answer_word_count} words</span>}
        {t.input_mode && (
          <span className="flex items-center gap-1">
            {spoken && <MicIcon className="size-3" />}
            {spoken
              ? t.input_mode === "voice"
                ? "spoken"
                : "spoken, then edited"
              : "typed"}
          </span>
        )}
        <span>{fmtDate(t.answered_at)}</span>
      </div>
      {t.stt_text && t.stt_text !== t.answer_text && (
        <details className="mt-1.5 text-xs text-muted-foreground">
          <summary className="cursor-pointer text-muted-foreground">
            What speech-to-text heard
          </summary>
          <p className="mt-1 whitespace-pre-wrap">{t.stt_text}</p>
        </details>
      )}
      {t.audio_ids.map((id, i) => (
        <VoiceNote
          key={id}
          src={`/api/admin/audio/${id}`}
          // The length measured when it was recorded: browser WebM files don't carry their own.
          duration={t.audio_ms?.[i] ? t.audio_ms[i]! / 1000 : undefined}
          accent={brandHex()}
          size="sm"
          className="mt-2.5 max-w-sm"
        />
      ))}
    </div>
  )
}
