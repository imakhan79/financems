"use client"

import { startTransition, useActionState, useEffect, useState, type ReactElement, type ReactNode } from "react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import type { ActionState } from "@/lib/types"
import { cn } from "@/lib/utils"

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>

interface FormDialogProps {
  trigger: ReactElement
  title: string
  description?: string
  action: Action
  submitLabel?: string
  /** "destructive" for irreversible actions such as voiding. */
  submitVariant?: "default" | "destructive"
  successMessage?: string
  wide?: boolean
  children: ReactNode
}

/** Dialog wrapping a Server Action form. Closes and toasts on success, shows errors inline. */
export function FormDialog(props: FormDialogProps) {
  const [open, setOpen] = useState(false)
  // Remount the form on each open so state and inputs start fresh.
  const [instance, setInstance] = useState(0)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setInstance((i) => i + 1)
      }}
    >
      <DialogTrigger render={props.trigger} />
      <DialogContent className={cn("max-h-[90svh] overflow-y-auto", props.wide ? "sm:max-w-2xl" : "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          {props.description && <DialogDescription>{props.description}</DialogDescription>}
        </DialogHeader>
        <DialogForm key={instance} {...props} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

function DialogForm({
  action,
  submitLabel = "Save",
  submitVariant = "default",
  successMessage = "Saved",
  children,
  onDone,
}: FormDialogProps & { onDone: () => void }) {
  const [state, formAction, pending] = useActionState(action, {})
  useEffect(() => {
    if (state.ok) {
      toast.success(state.message ?? successMessage)
      onDone()
    }
  }, [state, successMessage, onDone])

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        // Submit manually: a plain form action resets every field when it finishes,
        // which wiped what the user typed whenever the server returned an error.
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        startTransition(() => formAction(data))
      }}
    >
      {children}
      {state.error && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.error}
        </p>
      )}
      <DialogFooter>
        <Button type="submit" variant={submitVariant} disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Runs a Server Action outside a dialog (e.g. a row button) and toasts the outcome. */
export function ActionButton({
  action,
  children,
  confirmText,
  ...buttonProps
}: {
  action: () => Promise<ActionState>
  confirmText?: string
  children: ReactNode
} & Omit<React.ComponentProps<typeof Button>, "action" | "onClick">) {
  const [pending, setPending] = useState(false)
  const [armed, setArmed] = useState(false)

  return (
    <Button
      {...buttonProps}
      {...(armed ? { variant: "destructive" as const, size: "sm" as const } : {})}
      disabled={pending || buttonProps.disabled}
      // Disarm when the pointer or focus leaves, never on a timer that could move the row under the cursor.
      onBlur={() => setArmed(false)}
      onMouseLeave={() => setArmed(false)}
      onClick={async () => {
        // Two-step confirm without a blocking browser dialog.
        if (confirmText && !armed) {
          setArmed(true)
          return
        }
        setArmed(false)
        setPending(true)
        const res = await action()
        setPending(false)
        if (res.error) toast.error(res.error)
        else toast.success(res.message ?? "Done")
      }}
    >
      {armed ? confirmText : children}
    </Button>
  )
}
