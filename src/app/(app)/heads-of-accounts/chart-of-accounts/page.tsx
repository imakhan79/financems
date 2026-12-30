import type { Metadata } from "next"
import Link from "next/link"
import { SlidersHorizontal } from "lucide-react"
import { canWrite, requireProfile } from "@/lib/auth"
import { loadAccounts } from "@/lib/accounts"
import { PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { ACCOUNT_TYPES, type AccountType } from "@/lib/types"
import { AccountFields } from "./account-form"
import { AccountsView } from "./accounts-view"
import { ImportDialog } from "./import-dialog"
import { createAccount } from "./actions"

export const metadata: Metadata = { title: "Chart of Accounts" }

export default async function ChartOfAccountsPage({ searchParams }: PageProps<"/heads-of-accounts/chart-of-accounts">) {
  const sp = await searchParams
  const profile = await requireProfile()
  const { accounts, error } = await loadAccounts()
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
        <AccountsView accounts={accounts} initialType={type} writable={writable} isAdmin={profile.role === "admin"} />
      )}
    </>
  )
}
