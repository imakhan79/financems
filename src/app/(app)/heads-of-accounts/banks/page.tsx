import type { Metadata } from "next"
import { Landmark, Pencil, Plus } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { EmptyState, PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDate, formatMoney, toNumber } from "@/lib/format"
import type { BankAccountBalance } from "@/lib/types"
import { BankFields } from "./bank-form"
import { createBankAccount, updateBankAccount } from "./actions"

export const metadata: Metadata = { title: "Bank Details" }

function mask(n: string) {
  return n.length <= 4 ? n : `•••• ${n.slice(-4)}`
}

export default async function BanksPage() {
  const profile = await requireProfile()
  const writable = canWrite(profile.role)
  const supabase = await createClient()
  const { data, error } = await supabase.from("bank_account_balances").select("*").order("bank_name")
  const banks = (data ?? []) as BankAccountBalance[]
  const totals = new Map<string, number>()
  banks.filter((b) => b.is_active).forEach((b) => totals.set(b.currency, (totals.get(b.currency) ?? 0) + toNumber(b.current_balance)))

  const addButton = writable && (
    <FormDialog
      title="Add bank account"
      description="Creates a dedicated ledger account under 1100 Bank Accounts and posts the opening balance."
      action={createBankAccount}
      submitLabel="Add bank account"
      wide
      trigger={
        <Button>
          <Plus /> Add bank account
        </Button>
      }
    >
      <BankFields />
    </FormDialog>
  )

  return (
    <>
      <PageHeader
        title="Bank Details"
        description="Company bank accounts. Each has its own ledger account, so its balance always matches the books."
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Bank Details" }]}
        actions={addButton}
      />
      {error && <p role="alert" className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}

      {banks.length === 0 ? (
        <EmptyState
          title="No bank accounts yet"
          description="Add the company's current and savings accounts with their balances as of the day you start using the system."
          action={addButton}
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-3">
            {[...totals].map(([cur, total]) => (
              <div key={cur} className="rounded-xl border bg-card px-4 py-3">
                <div className="text-xs text-muted-foreground">Total in banks · {cur}</div>
                <div className="text-xl font-semibold tabular-nums">{formatMoney(total, { currency: cur })}</div>
              </div>
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {banks.map((b) => (
              <Card key={b.id} className={b.is_active ? "" : "opacity-60"}>
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <Landmark className="size-5" />
                    </span>
                    <div className="min-w-0">
                      <CardTitle className="truncate text-base">{b.bank_name}</CardTitle>
                      <p className="truncate text-sm text-muted-foreground">{b.account_title}</p>
                    </div>
                  </div>
                  {writable && (
                    <FormDialog
                      title={`Edit ${b.bank_name}`}
                      action={updateBankAccount.bind(null, b.id)}
                      successMessage="Bank details updated"
                      wide
                      trigger={
                        <Button variant="ghost" size="icon-sm" aria-label={`Edit ${b.bank_name}`}>
                          <Pencil />
                        </Button>
                      }
                    >
                      <BankFields bank={b} />
                    </FormDialog>
                  )}
                </CardHeader>
                <CardContent className="grid gap-4">
                  <div>
                    <div className="text-xs text-muted-foreground">Current balance</div>
                    <div className={`text-2xl font-semibold tabular-nums ${toNumber(b.current_balance) < 0 ? "text-destructive" : ""}`}>
                      {formatMoney(b.current_balance, { currency: b.currency })}
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    <div>
                      <dt className="text-xs text-muted-foreground">Account no.</dt>
                      <dd className="font-mono" title={b.account_number}>{mask(b.account_number)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Ledger account</dt>
                      <dd className="font-mono">{b.gl_code}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Opening balance</dt>
                      <dd className="tabular-nums">{formatMoney(b.opening_balance, { currency: false })}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">As of</dt>
                      <dd>{formatDate(b.opening_date)}</dd>
                    </div>
                    {b.iban && (
                      <div className="col-span-2">
                        <dt className="text-xs text-muted-foreground">IBAN</dt>
                        <dd className="font-mono text-xs break-all">{b.iban}</dd>
                      </div>
                    )}
                    {(b.branch || b.swift_code) && (
                      <div className="col-span-2 flex gap-2">
                        {b.branch && <Badge variant="secondary">{b.branch}</Badge>}
                        {b.swift_code && <Badge variant="outline" className="font-mono">{b.swift_code}</Badge>}
                        {!b.is_active && <Badge variant="outline">Inactive</Badge>}
                      </div>
                    )}
                  </dl>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </>
  )
}
