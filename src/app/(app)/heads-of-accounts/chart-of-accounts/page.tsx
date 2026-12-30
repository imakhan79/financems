import type { Metadata } from "next"
import Link from "next/link"
import { SlidersHorizontal } from "lucide-react"
import { canWrite, requireProfile } from "@/lib/auth"
import { loadAccounts, withInsights } from "@/lib/accounts"
import { COMPARES, PERIODS, compareRange, periodRange } from "@/lib/periods"
import { todayISO } from "@/lib/format"
import { createClient } from "@/lib/supabase/server"
import { PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { ACCOUNT_TYPES, type AccountType } from "@/lib/types"
import { AccountFields } from "./account-form"
import { AccountsView } from "./accounts-view"
import { PeriodBar } from "./period-bar"
import { ImportDialog } from "./import-dialog"
import { createAccount } from "./actions"

export const metadata: Metadata = { title: "Chart of Accounts" }

export default async function ChartOfAccountsPage({ searchParams }: PageProps<"/heads-of-accounts/chart-of-accounts">) {
  const sp = await searchParams
  const profile = await requireProfile()
  const supabase = await createClient()
  const [{ accounts: base, error }, settings] = await Promise.all([
    loadAccounts(),
    supabase.from("company_settings").select("fiscal_year_start_month").single(),
  ])
  const today = todayISO()
  const periodKey = PERIODS.find((p) => p.value === sp.period)?.value ?? "all"
  const compareKey = COMPARES.find((c) => c.value === sp.compare)?.value ?? "none"
  const period = periodRange(periodKey, today, settings.data?.fiscal_year_start_month ?? 7, { from: sp.from, to: sp.to })
  const compare = compareRange(compareKey, periodKey, period)
  const { accounts, ok: insights } = error ? { accounts: base, ok: false } : await withInsights(base, period, compare, today)
  const writable = canWrite(profile.role)
  const type = ACCOUNT_TYPES.some((t) => t.value === sp.type) ? (sp.type as AccountType) : undefined

  return (
    <>
      <PageHeader
        title="Chart of Accounts"
        description="Every ledger account the company posts to. Balances are shown on each account's normal side."
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Chart of Accounts" }]}
        actions={
          writable && !error && (
            <>
              <ImportDialog existingCodes={accounts.map((a) => a.code)} />
              <Link href="/heads-of-accounts/chart-of-accounts/setup" className={buttonVariants({ variant: "outline" })}>
                <SlidersHorizontal /> Setup
              </Link>
              <FormDialog
                title="New account"
                description="The type decides which report the account appears on and how it behaves."
                action={createAccount}
                submitLabel="Create account"
                trigger={<Button>New account</Button>}
              >
                <AccountFields parents={accounts} />
              </FormDialog>
            </>
          )
        }
      />
      {error ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
      ) : (
        <>
          {insights ? (
            <PeriodBar key={`${periodKey}-${period?.from}-${period?.to}`} periodKey={periodKey} compareKey={compareKey} period={period} compare={compare} today={today} />
          ) : (
            <p className="mb-4 rounded-md bg-muted px-4 py-3 text-sm text-muted-foreground">
              Period balances and trends need a database update (migration 20261231000001). All-time balances are shown until then.
            </p>
          )}
          <AccountsView
            accounts={accounts} initialType={type} writable={writable} isAdmin={profile.role === "admin"}
            insights={insights} period={insights ? period : null} comparing={insights && compare !== null}
          />
        </>
      )}
    </>
  )
}
