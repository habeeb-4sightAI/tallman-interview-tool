import * as React from "react"
import { Select as SelectPrimitive } from "@base-ui/react/select"
import { cn } from "cn"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"

export type SelectOption = { value: string; label: React.ReactNode }

type SelectProps = {
  value: string
  onValueChange: (value: string) => void
  options: SelectOption[]
  placeholder?: React.ReactNode
  id?: string
  className?: string
  disabled?: boolean
  size?: "sm" | "default" | "lg"
  "aria-label"?: string
}

/** Custom-styled single-value dropdown (replaces the browser's native <select>). */
function Select({
  value,
  onValueChange,
  options,
  placeholder = "Select…",
  id,
  className,
  disabled,
  size = "default",
  "aria-label": ariaLabel,
}: SelectProps) {
  // Base UI treats "" as "nothing selected"; an item whose value is null is its
  // documented way to label that state, so "" options are passed as null.
  const items = options.map((o) => ({ value: o.value === "" ? null : o.value, label: o.label }))
  return (
    <SelectPrimitive.Root<string | null>
      value={value === "" ? null : value}
      onValueChange={(v) => onValueChange(v ?? "")}
      items={items}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        id={id}
        aria-label={ariaLabel}
        data-slot="select-trigger"
        data-size={size}
        className={cn(
          "group/select flex h-9 w-fit max-w-full min-w-40 cursor-pointer items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-left text-sm shadow-xs transition-[color,box-shadow,border-color,background-color] outline-none select-none",
          "hover:border-foreground/25 hover:bg-accent/40",
          "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
          "data-popup-open:border-ring data-popup-open:ring-3 data-popup-open:ring-ring/30",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "data-[size=sm]:h-7 data-[size=sm]:text-xs data-[size=lg]:h-10",
          "dark:bg-input/30 dark:hover:bg-input/50",
          className
        )}
      >
        <SelectPrimitive.Value
          placeholder={placeholder}
          className="min-w-0 flex-1 truncate data-placeholder:text-muted-foreground"
        />
        <SelectPrimitive.Icon className="flex shrink-0 text-muted-foreground transition-transform duration-200 group-data-popup-open/select:rotate-180">
          <ChevronDownIcon className="size-4" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          className="isolate z-50 outline-none"
          sideOffset={6}
          alignItemWithTrigger={false}
        >
          <SelectPrimitive.Popup
            data-slot="select-content"
            className="relative max-h-[min(var(--available-height),20rem)] w-(--anchor-width) min-w-44 origin-(--transform-origin) overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-150 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            <SelectPrimitive.ScrollUpArrow className="absolute top-0 z-10 flex h-6 w-full cursor-default items-center justify-center bg-linear-to-b from-popover to-transparent text-muted-foreground">
              <ChevronUpIcon className="size-4" />
            </SelectPrimitive.ScrollUpArrow>
            <SelectPrimitive.List className="max-h-[min(var(--available-height),20rem)] overflow-y-auto p-1.5 outline-none">
              {items.map((o) => (
                <SelectPrimitive.Item
                  key={o.value ?? ""}
                  value={o.value}
                  data-slot="select-item"
                  className="relative flex w-full cursor-pointer items-center gap-2 rounded-lg py-2 pr-8 pl-2.5 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-selected:font-medium data-disabled:pointer-events-none data-disabled:opacity-50"
                >
                  <SelectPrimitive.ItemText className="min-w-0 flex-1 truncate">
                    {o.label}
                  </SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator className="absolute right-2.5 flex items-center text-primary">
                    <CheckIcon className="size-4" />
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.List>
            <SelectPrimitive.ScrollDownArrow className="absolute bottom-0 z-10 flex h-6 w-full cursor-default items-center justify-center bg-linear-to-t from-popover to-transparent text-muted-foreground">
              <ChevronDownIcon className="size-4" />
            </SelectPrimitive.ScrollDownArrow>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

export { Select }
