import { cn } from "@/lib/utils"

/** The Tallman mark: the one piece of the client's brand on every screen. */
export function Logo({ className }: { className?: string }) {
  return (
    <img
      src="/tallman-logo.png"
      alt="Tallman Equipment Co., Inc."
      className={cn("h-9 w-auto", className)}
    />
  )
}

/** Our own mark, kept small and quiet so Tallman stays the brand on screen. */
export function PoweredBy({ className }: { className?: string }) {
  return (
    <div
      className={cn("flex items-center gap-2 text-xs text-faint", className)}
    >
      Powered by
      <img src="/4sightai-logo.png" alt="4SightAI" className="h-6 w-auto" />
    </div>
  )
}

/** Pinned to the bottom of every screen; pages end above it (h-page / min-h-page in index.css). */
export function SiteFooter() {
  return (
    <footer className="sticky bottom-0 z-40 h-(--footer-space) shrink-0 border-t bg-background/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
      <div className="flex h-full items-center justify-center">
        <PoweredBy />
      </div>
    </footer>
  )
}
