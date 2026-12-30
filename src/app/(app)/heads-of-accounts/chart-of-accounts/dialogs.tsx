"use client"

import { useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Money } from "@/components/app/page-header"
import type { AccountRow, ActionState } from "@/lib/types"
import { mergeAccounts } from "./actions"

/** Controlled dialog that runs an action, stays open on failure and shows why. */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  destructive,
  action,
  onClose,
  onDone,
  children,
}: {
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  action: () => Promise<ActionState>
  onClose: () => void
  onDone?: () => void
  children?: ReactNode
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={pending}
            onClick={async () => {
              setPending(true)
              setError(undefined)
              const res = await action()
              setPending(false)
              if (res.error) return setError(res.error)
              toast.success(res.message ?? "Done")
              onDone?.()
              onClose()
            }}
          >
            {pending ? "Working…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function MergeDialog({ accounts, onClose, onDone }: { accounts: AccountRow[]; onClose: () => void; onDone: () => void }) {
  // Default to the account with the most entries.
  const [target, setTarget] = useState(() => [...accounts].sort((a, b) => Number(b.is_system) - Number(a.is_system) || b.entry_count - a.entry_count)[0].id)
  return (
    <ConfirmDialog
      title={`Merge ${accounts.length} accounts`}
      description="All journal items, vouchers and invoice lines move to the account you keep. The others are deleted. This can't be undone."
      confirmLabel="Merge accounts"
      destructive
      action={() => mergeAccounts(target, accounts.filter((a) => a.id !== target).map((a) => a.id))}
      onClose={onClose}
      onDone={onDone}
    >
      <fieldset className="grid gap-1">
        <legend className="mb-1.5 text-sm font-medium">Account to keep</legend>
        {accounts.map((a) => (
          <label key={a.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm has-checked:border-primary">
            <input type="radio" name="target" checked={target === a.id} onChange={() => setTarget(a.id)} className="accent-primary" />
            <span className="font-mono text-xs">{a.code}</span>
            <span className="min-w-0 flex-1 truncate">{a.name}</span>
            <span className="text-xs text-muted-foreground">{a.entry_count} entries</span>
            <Money value={a.balance} />
          </label>
        ))}
      </fieldset>
    </ConfirmDialog>
  )
}
