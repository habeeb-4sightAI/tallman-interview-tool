import { ChevronDownIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { api, prettyName, type CategoryTree } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  CARD,
  ConfirmRemove,
  DialogButtons,
  errorText,
  exportUrl,
  ItemDialog,
  plural,
  rise,
  useLoad,
  type Removal,
} from "@/pages/admin"

type Sub = CategoryTree[number]["subcategories"][number]

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

const save = (s: Sub, change: Partial<Sub>) =>
  api(`/admin/subcategories/${encodeURIComponent(s.id)}`, {
    method: "PUT",
    json: {
      interview: change.interview ?? s.interview,
      key_attributes: change.key_attributes ?? s.key_attributes,
      notes: change.notes ?? s.notes,
    },
  })

const removeSub = (s: Sub): Removal => ({
  name: s.name,
  path: `/admin/categories/${encodeURIComponent(s.id)}`,
  action: "Remove subcategory",
  body: s.answers
    ? `${s.people === 1 ? "1 person has" : `${s.people} people have`} answered in this subcategory. This deletes it and their ${plural(s.answers, "answer")} and recordings in it, for everyone. It can’t be undone.`
    : "Nobody has answered in it yet. This removes it from the list.",
  download: s.answers
    ? {
        href: exportUrl({ format: "md", category_id: s.id }),
        label: "Download these answers first",
      }
    : undefined,
})

/** Categories and their subcategories: master data from the key attributes sheet. */
export function AdminCategories() {
  const [tree, reload] = useLoad<CategoryTree>("/admin/categories")
  const [editing, setEditing] = useState<Sub | null>(null)
  const [removing, setRemoving] = useState<Removal | null>(null)
  if (!tree) return <Spinner className="mt-10 text-muted-foreground" />
  const subs = tree.flatMap((c) => c.subcategories)

  return (
    <main className="pb-12">
      <header className="animate-rise">
        <h1 className="font-heading text-4xl tracking-[-0.02em]">Categories</h1>
        <p className="mt-2 max-w-3xl text-[15px] text-pretty text-muted-foreground">
          People open a category and pick the whole category or one of its
          subcategories. Each subcategory’s key attributes and notes come from
          the key attributes sheet; edit them here.{" "}
          <span className="tabular-nums">
            {count(tree.length, "category", "categories")},{" "}
            {count(subs.length, "subcategory", "subcategories")}.
          </span>
        </p>
      </header>

      <div className="mt-8 flex flex-col gap-3">
        {tree.map((c, i) => (
          <details
            key={c.id}
            className={cn(CARD, "group animate-rise bg-card px-5 py-3")}
            style={rise(Math.min(i + 1, 8))}
          >
            <summary className="flex min-h-10 cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
                {c.name}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {c.subcategories.length}
              </span>
              <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
            </summary>
            <ul className="mt-2 flex flex-col">
              {c.subcategories.map((s) => (
                <li
                  key={s.id}
                  className="flex items-start gap-1 border-t border-border/70 py-2"
                >
                  <button
                    type="button"
                    onClick={() => setEditing(s)}
                    className="min-w-0 flex-1 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-muted/70"
                  >
                    <span className="block text-[15px]">
                      {prettyName(s.name)}
                    </span>
                    <span
                      className={cn(
                        "block text-xs whitespace-pre-line",
                        s.key_attributes
                          ? "text-muted-foreground"
                          : "text-faint"
                      )}
                    >
                      {s.key_attributes || "No key attributes yet"}
                    </span>
                  </button>
                  {s.answers > 0 && (
                    <span className="shrink-0 py-2.5 text-xs text-muted-foreground tabular-nums">
                      {plural(s.answers, "answer")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <AddSubcategories id={c.id} onAdded={reload} />
          </details>
        ))}
      </div>

      <ItemDialog item={editing} onClose={() => setEditing(null)}>
        {(s) => (
          <EditSubcategory
            sub={s}
            onClose={() => setEditing(null)}
            onDone={() => {
              setEditing(null)
              reload()
            }}
            onRemove={() => {
              setEditing(null)
              setRemoving(removeSub(s))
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

function EditSubcategory({
  sub: s,
  onClose,
  onDone,
  onRemove,
}: {
  sub: Sub
  onClose: () => void
  onDone: () => void
  onRemove: () => void
}) {
  const [name, setName] = useState(s.name)
  const [attrs, setAttrs] = useState(s.key_attributes)
  const [notes, setNotes] = useState(s.notes)
  const [busy, setBusy] = useState(false)
  const renamed = name.trim() !== s.name
  const changed =
    renamed || attrs.trim() !== s.key_attributes || notes.trim() !== s.notes
  return (
    <form
      className="contents"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          if (renamed)
            await api(`/admin/categories/${encodeURIComponent(s.id)}`, {
              method: "PATCH",
              json: { name: name.trim() },
            })
          await save(s, { key_attributes: attrs, notes })
          toast.success("Saved", { description: name.trim() })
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
          {prettyName(s.name)}
        </DialogTitle>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="sub-name">Name</FieldLabel>
        <Input
          id="sub-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="sub-attrs">Key attributes</FieldLabel>
        <Textarea
          id="sub-attrs"
          rows={5}
          value={attrs}
          onChange={(e) => setAttrs(e.target.value)}
        />
        <FieldDescription>
          The questions to ask, one per line, in the order you ask them.
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="sub-notes">Notes</FieldLabel>
        <Textarea
          id="sub-notes"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      <Button
        type="button"
        variant="ghost"
        className="h-10 justify-self-start rounded-full px-3 text-destructive hover:text-destructive"
        onClick={onRemove}
      >
        <Trash2Icon data-icon="inline-start" />
        Remove subcategory…
      </Button>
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

function AddSubcategories({
  id,
  onAdded,
}: {
  id: string
  onAdded: () => void
}) {
  const [names, setNames] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <details className="group/add border-t border-border/70 pt-3 pb-1">
      <summary className="cursor-pointer list-none text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        Add subcategories by name
      </summary>
      <div className="mt-3 flex flex-col items-start gap-3">
        <Textarea
          value={names}
          onChange={(e) => setNames(e.target.value)}
          rows={3}
          placeholder="One per line. Existing names are kept."
        />
        <Button
          className="rounded-full active:scale-[0.96]"
          disabled={!names.trim() || busy}
          onClick={async () => {
            setBusy(true)
            try {
              const { added } = await api<{ added: number }>(
                `/admin/categories/${encodeURIComponent(id)}/subcategories`,
                { json: { names: names.split("\n") } }
              )
              setNames("")
              onAdded()
              toast.success(
                `${count(added, "subcategory", "subcategories")} added`
              )
            } catch (err) {
              toast.error(errorText(err, "Couldn’t add. Try again."))
            } finally {
              setBusy(false)
            }
          }}
        >
          Add subcategories
        </Button>
      </div>
    </details>
  )
}
