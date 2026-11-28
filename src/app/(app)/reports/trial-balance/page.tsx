import type { Metadata } from "next"
import Link from "next/link"
import { CheckCircle2, AlertTriangle } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { requireProfile } from "@/lib/auth"
import { Money } from "@/components/app/page-header"
import { ReportShell, FilterField, filterInput, dateParam } from "@/components/app/reports/report-shell"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMoney, todayISO, toNumber } from "@/lib/format"
import { ACCOUNT_TYPES, type AccountType } from "@/lib/types"

export const metadata: Metadata = { title: "Trial Balance" }

interface Row {
  account_id: string
  code: string
  name: string
  type: AccountType
  debit: string
  credit: string
}

export default async function TrialBalancePage({ searchParams }: PageProps<"/reports/trial-balance">) {
  await requireProfile()
  const sp = await searchParams
  const asOf = dateParam(sp.as_of, todayISO())
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("report_trial_balance", { p_as_of: asOf })
  const rows = (data ?? []) as Row[]
  const dr = rows.reduce((s, r) => s + toNumber(r.debit), 0)
  const cr = rows.reduce((s, r) => s + toNumber(r.credit), 0)
  const balanced = Math.round(dr * 100) === Math.round(cr * 100)

  return (
    <ReportShell
      title="Trial Balance"
      subtitle={`Closing balances of every account with activity, as of ${formatDate(asOf)}.`}
      filters={<FilterField label="As of"><input type="date" name="as_of" defaultValue={asOf} className={filterInput} /></FilterField>}
    >
      {error && <p className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}
      <div className={`mb-4 flex items-center gap-2 rounded-lg px-4 py-2 text-sm ${balanced ? "bg-positive/10 text-positive" : "bg-destructive/10 text-destructive"}`}>
        {balanced ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
        {balanced ? `In balance: total debits equal total credits (${formatMoney(dr)}).` : `Out of balance by ${formatMoney(dr - cr)}.`}
      </div>
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24 pl-4">Code</TableHead>
              <TableHead>Account</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className="pr-4 text-right">Credit</TableHead>
            </TableRow>
          </TableHeader>
          {ACCOUNT_TYPES.map((t) => {
            const group = rows.filter((r) => r.type === t.value)
            if (!group.length) return null
            return (
              <TableBody key={t.value}>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableCell colSpan={4} className="pl-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.label}</TableCell>
                </TableRow>
                {group.map((r) => (
                  <TableRow key={r.account_id}>
                    <TableCell className="pl-4 font-mono text-xs">{r.code}</TableCell>
                    <TableCell>
                      <Link className="hover:underline" href={`/reports/ledger?account=${r.account_id}&to=${asOf}`}>{r.name}</Link>
                    </TableCell>
                    <TableCell className="text-right">{toNumber(r.debit) ? <Money value={r.debit} /> : ""}</TableCell>
                    <TableCell className="pr-4 text-right">{toNumber(r.credit) ? <Money value={r.credit} /> : ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            )
          })}
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2} className="pl-4 font-semibold">Total</TableCell>
              <TableCell className="text-right font-semibold"><Money value={dr} /></TableCell>
              <TableCell className="pr-4 text-right font-semibold"><Money value={cr} /></TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </Card>
    </ReportShell>
  )
}
