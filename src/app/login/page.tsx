import type { Metadata } from "next"
import { LoginForm } from "./login-form"

export const metadata: Metadata = { title: "Sign in" }

const ERROR_MESSAGES: Record<string, string> = {
  no_profile: "Your account has no profile yet. Contact an administrator.",
  session_expired: "Your session was for an account that no longer exists. Please sign in again.",
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams
  const next = typeof sp.next === "string" ? sp.next : "/dashboard"
  const error = typeof sp.error === "string" ? sp.error : undefined
  const detail = typeof sp.detail === "string" ? sp.detail.slice(0, 300) : undefined
  const message = error && Object.hasOwn(ERROR_MESSAGES, error) ? ERROR_MESSAGES[error] : error
  return (
    <main className="grid min-h-svh lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-md bg-sidebar-primary text-xs font-bold text-sidebar-primary-foreground">
            ABC
          </span>
          <span className="font-semibold">ABC Enterprise</span>
        </div>
        <div className="max-w-md">
          <h1 className="text-3xl font-semibold tracking-tight">Finance Management System</h1>
          <p className="mt-3 text-sidebar-foreground/70">
            Double-entry books, bank accounts and vendor payables in one place. Every posting balances, and every
            change leaves an audit trail.
          </p>
        </div>
        <p className="text-xs text-sidebar-foreground/50">© {new Date().getFullYear()} ABC Enterprise</p>
      </section>
      <section className="flex items-center justify-center p-6">
        <LoginForm next={next} initialError={message && detail ? `${message} Details: ${detail}` : message} />
      </section>
    </main>
  )
}
