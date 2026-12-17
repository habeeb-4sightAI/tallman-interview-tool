import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  KeyRoundIcon,
  LogOutIcon,
  MailIcon,
  MicIcon,
  MoreHorizontalIcon,
  PencilIcon,
  SendIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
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

/** Shows the sign-in form until /api/admin accepts the cookie. */
export function AdminShell() {
  const [state, setState] = useState<"checking" | "out" | "in">("checking")
  const { pathname } = useLocation()
  const navRef = useRef<HTMLElement>(null)
  // On a phone the nav scrolls sideways: keep the current page's link in view.
  useEffect(() => {
    navRef.current
      ?.querySelector("[aria-current=page]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [pathname, state])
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

  const nav = ({ isActive }: { isActive: boolean }) =>
    cn(
      "shrink-0 rounded-full px-3 py-2 whitespace-nowrap transition-[background-color,color,scale] duration-150 hover:text-foreground active:scale-[0.96] sm:px-3.5",
      isActive && "bg-muted text-foreground"
    )
  return (
    <div className="min-h-page">
      <header className="sticky top-0 z-20 border-b bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-5 text-sm sm:gap-6 sm:px-8">
          <Link
            to="/admin"
            className="flex items-center gap-3 rounded-md outline-offset-4"
          >
            <Logo className="h-9" />
            <span className="hidden text-sm font-medium tracking-tight sm:inline">
              Discovery{" "}
              <span className="font-normal text-muted-foreground">admin</span>
            </span>
          </Link>
          <nav
            ref={navRef}
            className="flex min-w-0 flex-1 scroll-px-5 [scrollbar-width:none] gap-1 overflow-x-auto [mask-image:linear-gradient(to_right,#000_calc(100%-1.25rem),transparent)] pr-5 text-muted-foreground sm:[mask-image:none] sm:pr-0 [&::-webkit-scrollbar]:hidden"
          >
            <NavLink to="/admin" end className={nav}>
              Overview
            </NavLink>
            <NavLink to="/admin/compare" className={nav}>
              Compare
            </NavLink>
            <NavLink to="/admin/questions" className={nav}>
              Questions
            </NavLink>
            <NavLink to="/admin/categories" className={nav}>
              Categories
            </NavLink>
            <NavLink to="/admin/summaries" className={nav}>
              Summaries
            </NavLink>
            <NavLink to="/admin/prompt" className={nav}>
              Prompt
            </NavLink>
            <NavLink to="/admin/settings" className={nav}>
              Settings
            </NavLink>
            <NavLink to="/admin/activity" className={nav}>
              Activity
            </NavLink>
          </nav>
          <Button
            variant="ghost"
            className="h-10 shrink-0 gap-2 rounded-full px-3 text-muted-foreground"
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
      <div className="mx-auto max-w-6xl px-5 pt-8 pb-24 sm:px-8 sm:pt-10">
        <Outlet />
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
          } catch {
            toast.error("That key didn’t work")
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
  const [exportCat, setExportCat] = useState("")

  if (!o) return <Spinner className="mt-10 text-muted-foreground" />

  const signedUp = o.rows.filter((r) => r.password_set_at).length

  return (
    <main className="flex flex-col gap-10">
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">Overview</h1>
        <p className="mt-2 text-[15px] text-muted-foreground tabular-nums">
          {o.totals.people} {o.totals.people === 1 ? "person" : "people"} added,{" "}
          {signedUp} signed up, {o.totals.answers} answers so far.
        </p>
      </header>

      <OverallStats o={o} />
      <Breakdown o={o} />

      <section className="animate-rise" style={rise(4)}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="font-heading text-2xl">People</h2>
          <AddPerson onAdded={reload} />
        </div>
        <Card className={cn(CARD, "mt-4 overflow-hidden py-0")}>
          {o.rows.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No one yet</EmptyTitle>
                <EmptyDescription>
                  Add the first person, then send them their invite.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-11 pl-5">Person</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>General interview</TableHead>
                  <TableHead>Categories</TableHead>
                  <TableHead className="text-right">Answers</TableHead>
                  <TableHead>Last active</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="tabular-nums">
                {o.rows.map((r) => (
                  <PersonRow
                    key={r.id}
                    r={r}
                    partA={o.part_a}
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
                ...o.categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <ExportButtons params={{ category_id: exportCat }} />
          </CardContent>
        </Card>
      </section>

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

function AddPerson({ onAdded }: { onAdded: () => void }) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!name.trim()) return
        try {
          await api("/admin/reps", { json: { name, email } })
        } catch (err) {
          toast.error(
            err instanceof ApiError && err.status === 400
              ? "That email address doesn’t look right"
              : "Couldn’t add. Try again."
          )
          return
        }
        setName("")
        setEmail("")
        onAdded()
        toast.success("Person added", {
          description: "Use Send invite in their row.",
        })
      }}
    >
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Name"
        className="h-10 w-44 rounded-full px-4"
        aria-label="Name"
      />
      <Input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        type="email"
        placeholder="Email (optional)"
        className="h-10 w-56 rounded-full px-4"
        aria-label="Email"
      />
      <Button
        type="submit"
        className="h-10 rounded-full px-4 active:scale-[0.96]"
        disabled={!name.trim()}
      >
        Add person
      </Button>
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
          className="block h-full rounded-full bg-brand"
          style={{ width: `${(done / Math.max(total, 1)) * 100}%` }}
        />
      </span>
      <span>{label}</span>
    </div>
  )
}

function PersonRow({
  r,
  partA,
  onInvite,
  onReset,
  onEdit,
  onRemove,
}: {
  r: Person
  partA: number
  onInvite: () => void
  onReset: () => void
  onEdit: () => void
  onRemove: () => void
}) {
  const navigate = useNavigate()
  const signedUp = !!r.password_set_at
  const copyLink = async () => {
    await navigator.clipboard.writeText(
      `${location.origin}/i/${r.invite_token}`
    )
    toast.success("Set-password link copied", { description: r.name })
  }
  return (
    <TableRow className="group">
      <TableCell className="py-3.5 pl-5">
        <Link
          to={`/admin/rep/${r.id}`}
          className="font-medium underline-offset-4 hover:underline"
        >
          {r.name}
        </Link>
        <div className="text-xs text-muted-foreground">
          {[r.role, r.email].filter(Boolean).join(" · ") || "No email yet"}
        </div>
      </TableCell>
      <TableCell>
        {signedUp ? (
          <Badge variant="secondary" className="gap-1 text-ok">
            <CheckIcon data-icon="inline-start" />
            Signed up
          </Badge>
        ) : r.invited_at ? (
          <Badge variant="secondary">Invited</Badge>
        ) : (
          <Badge variant="outline" className="text-muted-foreground">
            Not invited
          </Badge>
        )}
        <div
          className="mt-1 text-xs text-muted-foreground"
          title={fmtDate(r.password_set_at ?? r.invited_at)}
        >
          {signedUp
            ? `since ${shortDate(r.password_set_at)}`
            : r.invited_at
              ? `${r.invite_method === "email" ? "emailed" : "draft opened"} ${shortDate(r.invited_at)}`
              : " "}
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
            {r.sections_started - r.sections_done} more in progress
          </div>
        )}
      </TableCell>
      <TableCell>
        {r.cats_started === 0 ? (
          <span className="text-muted-foreground">None yet</span>
        ) : (
          <>
            {r.cats_done} done
            {r.cats_started > r.cats_done && (
              <div className="text-xs text-muted-foreground">
                {r.cats_started - r.cats_done} in progress
              </div>
            )}
          </>
        )}
      </TableCell>
      <TableCell className="text-right">
        {r.answered}
        {r.avg_words != null && (
          <div className="text-xs text-muted-foreground">
            avg {r.avg_words} words
          </div>
        )}
      </TableCell>
      <TableCell
        className="text-muted-foreground"
        title={fmtDate(r.last_active_at)}
      >
        {shortDate(r.last_active_at)}
      </TableCell>
      <TableCell className="pr-3">
        <div className="flex items-center justify-end gap-1">
          {!signedUp && (
            <Button
              variant="outline"
              size="sm"
              className="rounded-full active:scale-[0.96]"
              onClick={onInvite}
            >
              <SendIcon data-icon="inline-start" />
              {r.invited_at ? "Resend" : "Send invite"}
            </Button>
          )}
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
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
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

export function AdminRep() {
  const { repId = "" } = useParams()
  const [rep] = useLoad<RepDetail>(`/admin/reps/${repId}`)
  if (!rep) return <Spinner className="mt-10 text-muted-foreground" />
  const answers = rep.sessions.reduce((n, s) => n + answersIn(s.turns), 0)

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
            {rep.sessions.length}{" "}
            {rep.sessions.length === 1 ? "sitting" : "sittings"}, {answers}{" "}
            answers
            {rep.last_active_at &&
              `, last active ${fmtDate(rep.last_active_at)}`}
          </p>
        </div>
        <ExportButtons params={{ rep_id: repId }} />
      </div>

      {rep.sessions.length === 0 ? (
        <p className="mt-10 text-muted-foreground">No sittings yet.</p>
      ) : (
        <div className="mt-8 grid gap-8 lg:grid-cols-[230px_minmax(0,1fr)]">
          {/* Jump list: a long transcript is easier to move around in. */}
          <nav aria-label="Sittings" className="hidden lg:block">
            <ul className="sticky top-20 flex flex-col gap-0.5">
              {rep.sessions.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#s-${s.id}`}
                    className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                  >
                    <span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        s.status === "complete"
                          ? "bg-ok"
                          : answersIn(s.turns)
                            ? "bg-brand"
                            : "bg-border"
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate">{s.title}</span>
                    <span className="shrink-0 text-xs tabular-nums">
                      {answersIn(s.turns)}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="flex min-w-0 flex-col gap-6">
            {rep.sessions.map((s, i) => (
              <Card
                key={s.id}
                id={`s-${s.id}`}
                className={cn(
                  CARD,
                  "animate-rise scroll-mt-20 gap-0 px-6 py-6 sm:px-8"
                )}
                style={rise(Math.min(i, 5))}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-heading text-2xl leading-tight">
                    {s.title}
                    {s.revisit && (
                      <span className="ml-2 font-sans text-sm text-muted-foreground">
                        skipped questions, revisited
                      </span>
                    )}
                  </h2>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                    <Badge
                      variant="secondary"
                      className={
                        s.status === "complete" ? "text-ok" : undefined
                      }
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
                  <div
                    key={c.id}
                    className="mt-7 rounded-2xl bg-muted p-4 text-sm"
                  >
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
            ))}
          </div>
        </div>
      )}
    </main>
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
          <div className="font-mono text-xs text-faint">{current.id}</div>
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
          <div className="flex items-center gap-2 text-[11px] text-faint">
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
          <span className="text-faint">
            {t.answer_status === "skipped" ? "Skipped" : "Didn’t know"}
            {t.answer_text && `: “${t.answer_text}”`}
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-faint tabular-nums">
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
          <summary className="cursor-pointer text-faint">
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
