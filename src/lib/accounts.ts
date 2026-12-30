import "server-only"
import { createClient } from "@/lib/supabase/server"
import type { Range } from "@/lib/periods"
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

/**
 * Adds period balances, comparison, budget and a 12-month trend to the accounts. With no period the all-time
 * balance is kept. Returns ok: false (and the accounts untouched) if the database can't provide them.
 */
export async function withInsights(accounts: AccountRow[], period: Range | null, compare: Range | null, today: string): Promise<{ accounts: AccountRow[]; ok: boolean }> {
  const supabase = await createClient()
  async function all<T>(fn: string, args: Record<string, unknown>) {
    const rows: T[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.rpc(fn, args).order("account_id").range(from, from + PAGE - 1)
      if (error) {
        console.error(`[accounts] ${fn}: ${error.message}`)
        return null
      }
      rows.push(...(data as T[]))
      if (data.length < PAGE) return rows
    }
  }
  const [values, trends] = await Promise.all([
    period
      ? all<{ account_id: string; value: string; compare_value: string | null; budget: string | null }>("account_insights", {
          p_from: period.from, p_to: period.to, p_compare_from: compare?.from ?? null, p_compare_to: compare?.to ?? null,
        })
      : [],
    all<{ account_id: string; points: (string | number)[] }>("account_trends", { p_to: period?.to ?? today, p_months: 12 }),
  ])
  if (!values || !trends) return { accounts, ok: false }
  const byValue = new Map(values.map((v) => [v.account_id, v]))
  const byTrend = new Map(trends.map((t) => [t.account_id, t.points.map(Number)]))
  const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v))
  return {
    ok: true,
    accounts: accounts.map((a) => {
      const v = byValue.get(a.id)
      return { ...a, balance: v?.value ?? a.balance, compare: num(v?.compare_value), budget: num(v?.budget), trend: byTrend.get(a.id) }
    }),
  }
}
