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
