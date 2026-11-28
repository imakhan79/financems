"use client"

import { useActionState, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/app/form-fields"
import { signIn, signInDemo, signUp } from "./actions"

export function LoginForm({ next, initialError }: { next: string; initialError?: string }) {
  const [mode, setMode] = useState<"signin" | "signup">("signin")
  const [inState, inAction, inPending] = useActionState(signIn, {})
  const [upState, upAction, upPending] = useActionState(signUp, {})
  const [demoState, demoAction, demoPending] = useActionState(signInDemo, {})
  const state = mode === "signin" ? inState : upState
  const pending = mode === "signin" ? inPending : upPending
  const error = state.error ?? (mode === "signin" && !inState.error ? initialError : undefined)

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle className="text-xl">{mode === "signin" ? "Sign in" : "Create account"}</CardTitle>
        <CardDescription>
          {mode === "signin"
            ? "Use your ABC Enterprise finance account."
            : "The first account becomes the administrator. Later accounts start read-only."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={mode === "signin" ? inAction : upAction} className="grid gap-4">
          <input type="hidden" name="next" value={next} />
          {mode === "signup" && (
            <Field label="Full name" htmlFor="full_name">
              <Input id="full_name" name="full_name" autoComplete="name" required />
            </Field>
          )}
          <Field label="Email" htmlFor="email">
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </Field>
          <Field label="Password" htmlFor="password">
            <Input
              id="password"
              name="password"
              type="password"
              minLength={8}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              required
            />
          </Field>
          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {mode === "signup" && upState.ok && (
            <p role="status" className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">
              {upState.message}
            </p>
          )}
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>
        <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
        </div>
        <form action={demoAction} className="grid gap-2">
          <Button type="submit" variant="secondary" size="lg" disabled={demoPending}>
            {demoPending ? "Signing in…" : "One-click demo login"}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Demo: <span className="font-mono">demo@abcenterprise.app</span> / <span className="font-mono">Demo@12345</span>
          </p>
          {demoState.error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{demoState.error}</p>
          )}
        </form>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {mode === "signin" ? "No account yet?" : "Already registered?"}{" "}
          <button
            type="button"
            className="font-medium text-foreground underline-offset-4 hover:underline"
            onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
          >
            {mode === "signin" ? "Create one" : "Sign in"}
          </button>
        </p>
      </CardContent>
    </Card>
  )
}
