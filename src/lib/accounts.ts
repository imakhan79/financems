import "server-only"
import { createClient } from "@/lib/supabase/server"
import type { AccountRow } from "@/lib/types"

const PAGE = 1000 // Supabase caps a response at 1000 rows by default

export async function loadAccounts(): Promise<{ accounts: AccountRow[]; error: string | null }> {
  const supabase = await createClient()
  const accounts: AccountRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from("account_overview").select("*").order("code").range(from, from + PAGE - 1)
    if (error) {
      // PGRST205 / 42P01: the view does not exist yet.
      const missing = error.code === "PGRST205" || error.code === "42P01"
      return { accounts, error: missing ? "The database is missing the chart of accounts update. Apply the 20261230 migrations in supabase/migrations, then reload." : error.message }
    }
    accounts.push(...(data as AccountRow[]))
    if (data.length < PAGE) return { accounts, error: null }
  }
}
