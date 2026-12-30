import type { Metadata } from "next"
import Link from "next/link"
import { AlertTriangle, Plus } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { EmptyState, PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Stat } from "@/components/app/party/party-list"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMoney, toNumber } from "@/lib/format"
import { BANK_ACCOUNT_TYPES, type BankPosition } from "@/lib/types"
import { BankFields } from "./bank-form"
import { createBankAccount } from "./actions"
import { BankStatus, bankWarnings, maskAccount } from "./status"

export const metadata: Metadata = { title: "Bank Details" }

export default async function BanksPage() {
  const profile = await requireProfile()
  const supabase = await createClient()
  const { data, error } = await supabase.from("bank_position").select("*").order("house_bank").order("account_ref")
  const banks = (data ?? []) as BankPosition[]
  const houses = [...new Set(banks.map((b) => b.house_bank))].map((hb) => banks.filter((b) => b.house_bank === hb))
  const currencies = [...new Set(banks.filter((b) => !b.closed_on).map((b) => b.currency))]
  const sum = (cur: string, key: "balance" | "available") =>
    banks.filter((b) => b.currency === cur && !b.closed_on).reduce((s, b) => s + toNumber(b[key]), 0)
  const warnings = banks.flatMap((b) => bankWarnings(b).map((text) => ({ b, text })))

  const addButton = canWrite(profile.role) && (
    <FormDialog
      title="Add bank account"
      description="Creates a ledger account for it under 1100 Bank Accounts and posts the opening balance."
      action={createBankAccount}
      submitLabel="Add bank account"
      wide
      trigger={<Button><Plus /> Add bank account</Button>}
    >
      <BankFields />
    </FormDialog>
  )

  return (
    <>
      <PageHeader
        title="Bank Details"
        description="Cash position by house bank. Open an account for its limits, signatories, cheques and statements."
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Bank Details" }]}
        actions={addButton}
      />
      {error ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>
      ) : banks.length === 0 ? (
        <EmptyState title="No bank accounts yet" description="Add the company's accounts with their balances as of the day you start using the system." action={addButton} />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {currencies.map((cur) => [
              <Stat key={`${cur}b`} label={`Balance in books · ${cur}`} value={formatMoney(sum(cur, "balance"), { currency: cur })} tone={sum(cur, "balance") < 0 ? "bad" : undefined} />,
              <Stat key={`${cur}a`} label={`Available with overdraft limits · ${cur}`} value={formatMoney(sum(cur, "available"), { currency: cur })} />,
            ])}
          </div>
          {warnings.length > 0 && (
            <ul className="mb-4 grid gap-1 rounded-xl border bg-card px-4 py-3 text-sm">
              {warnings.map(({ b, text }) => (
                <li key={b.id + text} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                  <span><Link href={`/heads-of-accounts/banks/${b.id}`} className="font-medium hover:underline">{b.bank_name} {b.account_ref}</Link>: {text}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Account</TableHead>
                  <TableHead className="hidden lg:table-cell">Type</TableHead>
                  <TableHead className="hidden xl:table-cell">Ledger</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Available</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Last statement</TableHead>
                  <TableHead className="hidden pr-4 sm:table-cell">Status</TableHead>
                </TableRow>
              </TableHeader>
              {houses.map((rows) => (
                <TableBody key={rows[0].house_bank}>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableCell colSpan={7} className="pl-4">
                      <span className="font-mono text-xs">{rows[0].house_bank}</span> <span className="font-semibold">{rows[0].bank_name}</span>
                      {rows[0].swift_code && <span className="ml-2 font-mono text-xs text-muted-foreground">{rows[0].swift_code}</span>}
                    </TableCell>
                  </TableRow>
                  {rows.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell className="pl-4">
                        <Link href={`/heads-of-accounts/banks/${b.id}`} className="font-medium hover:underline">{b.account_ref} · {b.account_title}</Link>
                        <div className="font-mono text-xs text-muted-foreground">{maskAccount(b.account_number)}</div>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">{BANK_ACCOUNT_TYPES.find((t) => t.value === b.account_type)?.label}</TableCell>
                      <TableCell className="hidden font-mono text-xs xl:table-cell">{b.gl_code}</TableCell>
                      <TableCell className={`text-right font-medium tabular-nums ${toNumber(b.balance) < 0 ? "text-destructive" : ""}`}>{formatMoney(b.balance, { currency: b.currency })}</TableCell>
                      <TableCell className="hidden text-right tabular-nums md:table-cell">{formatMoney(b.available, { currency: false })}</TableCell>
                      <TableCell className="hidden text-right tabular-nums md:table-cell">
                        {b.statement_date ? <>{formatMoney(b.statement_balance, { currency: false })}<div className="text-xs text-muted-foreground">{formatDate(b.statement_date)}</div></> : <span className="text-muted-foreground">None yet</span>}
                      </TableCell>
                      <TableCell className="hidden pr-4 sm:table-cell"><BankStatus bank={b} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              ))}
            </Table>
          </div>
        </>
      )}
    </>
  )
}
