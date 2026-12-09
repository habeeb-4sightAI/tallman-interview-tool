import { Logo, PoweredBy } from "@/components/logo"

export function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6">
      <div className="flex animate-rise items-center gap-3">
        <Logo className="h-11" />
        <span className="text-sm font-medium tracking-tight text-muted-foreground">
          Discovery
        </span>
      </div>
      <h1
        className="mt-8 animate-rise font-heading text-4xl leading-tight tracking-[-0.02em] text-balance"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        {title}
      </h1>
      <p
        className="mt-4 animate-rise text-pretty text-muted-foreground"
        style={{ "--i": 2 } as React.CSSProperties}
      >
        {body}
      </p>
      <PoweredBy className="mt-12" />
    </main>
  )
}
