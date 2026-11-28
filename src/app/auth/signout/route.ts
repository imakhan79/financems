import { NextResponse, type NextRequest } from "next/server"
import { createClient } from "@/lib/supabase/server"

/**
 * Clears a stale session: one whose token is still valid but whose user no longer
 * exists in Supabase Auth (e.g. the user was deleted and re-created).
 * Only signs out when the auth server confirms the user is gone, so a stray link
 * can't log out a valid user.
 */
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl
  const supabase = await createClient()
  const { data, error } = await supabase.auth.getUser()
  if (data.user && !error) return NextResponse.redirect(`${origin}/dashboard`)

  await supabase.auth.signOut({ scope: "local" })
  const response = NextResponse.redirect(`${origin}/login?error=session_expired`)
  // Belt and braces: drop any Supabase auth cookies signOut could not clear.
  for (const { name } of request.cookies.getAll()) {
    if (name.startsWith("sb-")) response.cookies.delete(name)
  }
  return response
}
