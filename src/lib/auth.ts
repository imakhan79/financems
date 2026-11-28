import "server-only"
import { cache } from "react"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import type { AppRole } from "@/lib/types"

export interface SessionProfile {
  id: string
  email: string | null
  full_name: string | null
  role: AppRole
}

/** Current user's profile; redirects to /login when signed out. Cached per request. */
export const requireProfile = cache(async (): Promise<SessionProfile> => {
  const supabase = await createClient()
  const { data: claims } = await supabase.auth.getClaims()
  const uid = claims?.claims?.sub
  if (!uid) redirect("/login")
  const fetchProfile = () =>
    supabase.from("profiles").select("id, email, full_name, role").eq("id", uid).maybeSingle()
  let { data, error } = await fetchProfile()
  let reason = error ? `profile query: ${error.message}` : ""
  if (!data && !error) {
    // Users created before the signup trigger existed have no profile yet: create it.
    const rpc = await supabase.rpc("ensure_my_profile")
    if (rpc.error) reason = `ensure_my_profile: ${rpc.error.message}`
    else {
      ;({ data, error } = await fetchProfile())
      reason = error ? `profile query: ${error.message}` : "ensure_my_profile ran but no profile row is visible"
    }
  }
  if (!data) {
    // getClaims only checks the token signature; ask the auth server whether the user still exists.
    const { data: live, error: userError } = await supabase.auth.getUser()
    if (!live.user || userError) redirect("/auth/signout")
    console.error(`[auth] no profile for user ${uid}: ${reason}`)
    redirect(`/login?error=no_profile&detail=${encodeURIComponent(`${reason} (user ${uid})`)}`)
  }
  return data as SessionProfile
})

export function canWrite(role: AppRole) {
  return role === "admin" || role === "accountant"
}

/** Guard for Server Actions: returns an error message for read-only users. */
export async function assertWriter(): Promise<string | null> {
  const profile = await requireProfile()
  return canWrite(profile.role) ? null : "Your role is read-only. Ask an administrator for accountant access."
}
