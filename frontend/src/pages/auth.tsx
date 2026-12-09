import { ArrowRightIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"

import { Logo, PoweredBy } from "@/components/logo"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { PasswordInput } from "@/components/ui/password-input"
import { Spinner } from "@/components/ui/spinner"
import { api, ApiError } from "@/lib/api"
import { Notice } from "./notice"

const MIN_PASSWORD = 8
const ROLES = [
  "Inside sales",
  "Outside sales",
  "Counter sales",
  "Customer service",
]
const rise = (i: number) => ({ "--i": i }) as React.CSSProperties

/** The server's error message ({"detail": "..."}), or a fallback. */
const reason = (e: unknown, fallback: string) => {
  if (!(e instanceof ApiError)) return fallback
  try {
    return (JSON.parse(e.message).detail as string) || fallback
  } catch {
    return fallback
  }
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-6 py-12">
      <div className="flex animate-rise items-center gap-3">
        <Logo className="h-11" />
        <span className="text-sm font-medium tracking-tight text-muted-foreground">
          Discovery
        </span>
      </div>
      {children}
      <PoweredBy className="mt-12" />
    </main>
  )
}

export function SignInPage() {
  const navigate = useNavigate()
  const [checking, setChecking] = useState(true)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Already signed in on this device: go straight to the overview.
  useEffect(() => {
    api("/me")
      .then(() => navigate("/home", { replace: true }))
      .catch(() => setChecking(false))
  }, [navigate])

  if (checking)
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner className="text-muted-foreground" />
      </div>
    )

  return (
    <Shell>
      <h1
        className="mt-10 animate-rise font-heading text-4xl tracking-[-0.02em]"
        style={rise(1)}
      >
        Sign in
      </h1>
      <p
        className="mt-2 animate-rise text-[15px] text-pretty text-muted-foreground"
        style={rise(1)}
      >
        Pick up your interview where you left off.
      </p>
      <form
        className="mt-8 animate-rise"
        style={rise(2)}
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          try {
            await api("/login", { json: { email, password } })
            navigate("/home", { replace: true })
          } catch (err) {
            setError(reason(err, "Couldn’t sign in. Try again."))
            setBusy(false)
          }
        }}
      >
        <FieldGroup>
          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11 rounded-xl text-base md:text-base"
              required
              autoFocus
            />
          </Field>
          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <PasswordInput
              id="password"
              value={password}
              onChange={setPassword}
              strength={false}
              autoComplete="current-password"
              required
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <Button
            type="submit"
            className="h-11 rounded-full text-[15px]"
            disabled={busy || !email || !password}
          >
            {busy && <Spinner data-icon="inline-start" />}
            Sign in
          </Button>
        </FieldGroup>
      </form>
      <div
        className="mt-8 flex animate-rise flex-col gap-2 text-sm text-pretty text-muted-foreground"
        style={rise(3)}
      >
        <p>
          First time here? Use the link in your invite email to set your
          password.
        </p>
        <p>
          Forgot your password? Ask the project team to reset it. They’ll send
          you a new link.
        </p>
      </div>
    </Shell>
  )
}

type InviteInfo = { name: string; role: string; email: string; set_up: boolean }

export function SetPasswordPage() {
  const { token = "" } = useParams()
  const navigate = useNavigate()
  const [info, setInfo] = useState<InviteInfo | null>(null)
  const [missing, setMissing] = useState(false)
  const [role, setRole] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<InviteInfo>(`/invite/${token}`)
      .then((i) => {
        setInfo(i)
        setEmail(i.email)
        setRole(i.role)
      })
      .catch(() => setMissing(true))
  }, [token])

  if (missing)
    return (
      <Notice
        title="This link doesn’t work any more."
        body="It may have been replaced by a newer one. Sign in with your email and password, or ask the project team for a new link."
      />
    )
  if (!info)
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner className="text-muted-foreground" />
      </div>
    )

  if (info.set_up)
    return (
      <Shell>
        <h1
          className="mt-10 animate-rise font-heading text-4xl tracking-[-0.02em] text-balance"
          style={rise(1)}
        >
          Your account is ready.
        </h1>
        <p
          className="mt-3 animate-rise text-[15px] text-pretty text-muted-foreground"
          style={rise(2)}
        >
          This link has already been used to set a password. Sign in with your
          email and password.
        </p>
        <Button
          nativeButton={false}
          className="mt-8 h-11 animate-rise gap-2 rounded-full text-[15px]"
          style={rise(3)}
          render={<Link to="/" />}
        >
          Go to sign in
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </Shell>
    )

  const short = password.length > 0 && password.length < MIN_PASSWORD
  return (
    <Shell>
      <h1
        className="mt-10 animate-rise font-heading text-4xl leading-tight tracking-[-0.02em] text-balance"
        style={rise(1)}
      >
        Hi {info.name.split(" ")[0]}. Set your password.
      </h1>
      <p
        className="mt-3 animate-rise text-[15px] text-pretty text-muted-foreground"
        style={rise(2)}
      >
        You’ll use your email and this password to come back to your interview
        any time, on any device.
      </p>
      <form
        className="mt-8 animate-rise"
        style={rise(3)}
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          try {
            await api(`/invite/${token}/setup`, {
              json: { email, password, role },
            })
            navigate("/home", { replace: true })
          } catch (err) {
            setError(reason(err, "Couldn’t save. Try again."))
            setBusy(false)
          }
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="role">Your role</FieldLabel>
            <Input
              id="role"
              autoComplete="organization-title"
              placeholder="What you do at Tallman"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="h-11 rounded-xl text-base md:text-base"
            />
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Common roles"
            >
              {ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  aria-pressed={role === r}
                  className="rounded-full bg-muted px-3 py-1.5 text-sm text-muted-foreground transition-[background-color,color,scale] duration-150 hover:text-foreground active:scale-[0.96] aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                >
                  {r}
                </button>
              ))}
            </div>
          </Field>
          <Field>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11 rounded-xl text-base md:text-base"
              required
            />
            <FieldDescription>
              This is what you’ll sign in with.
            </FieldDescription>
          </Field>
          {/* pb leaves room for the strength meter, which sits just below the field */}
          <Field data-invalid={short || !!error || undefined} className="pb-12">
            <FieldLabel htmlFor="new-password">New password</FieldLabel>
            {short ? (
              <FieldError>Use at least {MIN_PASSWORD} characters.</FieldError>
            ) : error ? (
              <FieldError>{error}</FieldError>
            ) : (
              <FieldDescription>
                At least {MIN_PASSWORD} characters. Tap the eye to check what
                you typed.
              </FieldDescription>
            )}
            <PasswordInput
              id="new-password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              required
            />
          </Field>
          <Button
            type="submit"
            className="h-11 rounded-full text-[15px]"
            disabled={busy || !email || password.length < MIN_PASSWORD}
          >
            {busy && <Spinner data-icon="inline-start" />}
            Save and start
          </Button>
        </FieldGroup>
      </form>
    </Shell>
  )
}
