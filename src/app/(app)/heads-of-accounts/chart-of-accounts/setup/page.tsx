import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { canWrite, requireProfile } from "@/lib/auth"
import { loadAccounts } from "@/lib/accounts"
import { createClient } from "@/lib/supabase/server"
import { PageHeader } from "@/components/app/page-header"
import { fiscalYearStart } from "@/components/app/reports/report-shell"
import { todayISO } from "@/lib/format"
import { SetupTable } from "./setup-table"

export const metadata: Metadata = { title: "Chart of Accounts Setup" }
const LIST = "/heads-of-accounts/chart-of-accounts"

export default async function SetupPage() {
  const profile = await requireProfile()
  if (!canWrite(profile.role)) redirect(LIST)
  const supabase = await createClient()
  const [{ accounts, error }, fy, settings] = await Promise.all([
    loadAccounts(),
    fiscalYearStart(todayISO()),
    supabase.from("company_settings").select("lock_date").single(),
  ])
  // Opening entries can't be dated inside a locked period.
  const lock = settings.data?.lock_date as string | null | undefined
  const afterLock = lock ? new Date(Date.parse(`${lock}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : fy
  return (
    <>
      <PageHeader
        title="Chart of Accounts Setup"
        description="Edit codes, names, types and opening balances in one list, then save everything together."
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Chart of Accounts", href: LIST }, { label: "Setup" }]}
      />
      {error ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
      ) : (
        <SetupTable accounts={accounts.filter((a) => !a.is_group && a.is_active)} defaultDate={afterLock > fy ? afterLock : fy} />
      )}
    </>
  )
}
