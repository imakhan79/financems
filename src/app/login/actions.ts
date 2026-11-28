"use server"

import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import type { ActionState } from "@/lib/types"

const credentials = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
})

function safeNext(next: FormDataEntryValue | null) {
  const n = typeof next === "string" ? next : ""
  return n.startsWith("/") && !n.startsWith("//") ? n : "/dashboard"
}

export async function signIn(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = credentials.safeParse({ email: formData.get("email"), password: formData.get("password") })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword(parsed.data)
  if (error) return { error: error.message }
  redirect(safeNext(formData.get("next")))
}

export async function signUp(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = credentials
    .extend({ full_name: z.string().trim().min(2, "Enter your full name") })
    .safeParse({
      email: formData.get("email"),
      password: formData.get("password"),
      full_name: formData.get("full_name"),
    })
  if (!parsed.success) return { error: parsed.error.issues[0].message }

  const origin = (await headers()).get("origin") ?? process.env.NEXT_PUBLIC_SITE_URL ?? ""
  const supabase = await createClient()
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.full_name },
      emailRedirectTo: `${origin}/auth/callback`,
    },
  })
  if (error) return { error: error.message }
  if (data.session) redirect("/dashboard")
  return { ok: true, message: "Check your email to confirm your account, then sign in." }
}

export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect("/login")
}

const DEMO_EMAIL = process.env.DEMO_EMAIL ?? "demo@abcenterprise.app"
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? "Demo@12345"

/** One-click demo login. Creates the demo account on first use (requires email confirmation to be off). */
export async function signInDemo(): Promise<ActionState> {
  const supabase = await createClient()
  const creds = { email: DEMO_EMAIL, password: DEMO_PASSWORD }
  let { error } = await supabase.auth.signInWithPassword(creds)
  if (error && /invalid login credentials/i.test(error.message)) {
    const up = await supabase.auth.signUp({ ...creds, options: { data: { full_name: "Demo User" } } })
    if (up.error)
      return {
        error: `Demo account not set up yet (${up.error.message}). In Supabase → Authentication → Users → Add user, create ${DEMO_EMAIL} with password ${DEMO_PASSWORD} and tick "Auto Confirm User".`,
      }
    if (!up.data.session) {
      return { error: "Demo account created, but Supabase requires email confirmation. Turn off “Confirm email” in Supabase Auth settings, or confirm the demo user in the dashboard." }
    }
    error = null
  }
  if (error) return { error: error.message }
  redirect("/dashboard")
}
