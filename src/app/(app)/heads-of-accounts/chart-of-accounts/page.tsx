import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { PageHeader } from "@/components/app/page-header"
import { ACCOUNT_TYPES, type Account, type AccountBalance, type AccountType } from "@/lib/types"
import { AccountsTable } from "./accounts-table"

export const metadata: Metadata = { title: "Chart of Accounts" }

export default async function ChartOfAccountsPage({ searchParams }: PageProps<"/heads-of-accounts/chart-of-accounts">) {
  const sp = await searchParams
  const profile = await requireProfile()
  const supabase = await createClient()
  const [accountsRes, balancesRes] = await Promise.all([
    supabase.from("chart_of_accounts").select("id, code, name, type, subtype, parent_id, is_group, description, is_active, is_system").order("code"),
    supabase.from("account_balances").select("id, balance, total_debit, total_credit"),
  ])
  const accounts = (accountsRes.data ?? []) as Account[]
  const balances = new Map(
    ((balancesRes.data ?? []) as Pick<AccountBalance, "id" | "balance" | "total_debit" | "total_credit">[]).map((b) => [b.id, b]),
  )
  const type = typeof sp.type === "string" && ACCOUNT_TYPES.some((t) => t.value === sp.type) ? (sp.type as AccountType) : "all"

  return (
    <>
      <PageHeader
        title="Chart of Accounts"
        description="Every ledger account ABC Enterprise posts to, grouped by type. Balances are shown on each account's normal side."
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Chart of Accounts" }]}
      />
      {accountsRes.error && (
        <p role="alert" className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {accountsRes.error.message}
        </p>
      )}
      <AccountsTable
        accounts={accounts.map((a) => ({
          ...a,
          balance: balances.get(a.id)?.balance ?? "0",
          has_activity: Number(balances.get(a.id)?.total_debit ?? 0) + Number(balances.get(a.id)?.total_credit ?? 0) > 0,
        }))}
        initialType={type}
        writable={canWrite(profile.role)}
      />
    </>
  )
}
