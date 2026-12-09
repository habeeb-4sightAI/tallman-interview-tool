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
