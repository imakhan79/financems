import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { requireProfile } from "@/lib/auth"
import { Money, EmptyState } from "@/components/app/page-header"
import { ReportShell, FilterField, filterInput, dateParam, fiscalYearStart } from "@/components/app/reports/report-shell"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, todayISO, toNumber } from "@/lib/format"
import type { Account } from "@/lib/types"

export const metadata: Metadata = { title: "Ledger" }

interface Row {
  seq: number
  voucher_id: string | null
  voucher_no: string | null
  voucher_type: string | null
  voucher_date: string
  narration: string | null
  party: string | null
  debit: string | null
  credit: string | null
  balance: string
}

export default async function LedgerPage({ searchParams }: PageProps<"/reports/ledger">) {
  await requireProfile()
  const sp = await searchParams
  const today = todayISO()
  const from = dateParam(sp.from, await fiscalYearStart(today))
  const to = dateParam(sp.to, today)
  const supabase = await createClient()
  const [accRes, partyRes] = await Promise.all([
    supabase.from("chart_of_accounts").select("id, code, name, type, subtype, is_group").eq("is_group", false).order("code"),
    supabase.from("entities").select("id, name, entity_type").in("entity_type", ["vendor", "customer"]).order("name"),
  ])
  const accounts = (accRes.data ?? []) as Account[]
  const parties = (partyRes.data ?? []) as { id: string; name: string; entity_type: string }[]
  const accountId = typeof sp.account === "string" && accounts.some((a) => a.id === sp.account) ? sp.account : ""
  const entityId = typeof sp.entity === "string" && parties.some((p) => p.id === sp.entity) ? sp.entity : ""
  const account = accounts.find((a) => a.id === accountId)

  let rows: Row[] = []
  let error: string | null = null
  if (accountId) {
    const r = await supabase.rpc("report_ledger", { p_account_id: accountId, p_from: from, p_to: to, p_entity_id: entityId || null })
    rows = (r.data ?? []) as Row[]
    error = r.error?.message ?? null
  }
  const opening = rows[0]
  const moves = rows.slice(1)
  const dr = moves.reduce((s, r) => s + toNumber(r.debit), 0)
  const cr = moves.reduce((s, r) => s + toNumber(r.credit), 0)
  const closing = rows.length ? rows[rows.length - 1].balance : "0"

  return (
    <ReportShell
      title="Ledger"
      subtitle={account ? `${account.code} · ${account.name}${entityId ? ` · ${parties.find((p) => p.id === entityId)?.name}` : ""} · ${formatDate(from)} – ${formatDate(to)}` : "Choose a head of account to see its transaction history."}
      filters={
        <>
          <FilterField label="Head of account">
            <select name="account" defaultValue={accountId} className={`${filterInput} w-72`} required>
              <option value="">Select account…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
            </select>
          </FilterField>
          <FilterField label="Party (AR/AP sub-ledger)">
            <select name="entity" defaultValue={entityId} className={`${filterInput} w-52`}>
              <option value="">All</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.entity_type})</option>)}
            </select>
          </FilterField>
          <FilterField label="From"><input type="date" name="from" defaultValue={from} className={filterInput} /></FilterField>
          <FilterField label="To"><input type="date" name="to" defaultValue={to} className={filterInput} /></FilterField>
        </>
      }
    >
      {error && <p className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
      {!accountId ? (
        <EmptyState title="No account selected" description="Pick a head of account and a date range, then run the report." />
      ) : (
        <Card className="overflow-hidden p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Date</TableHead>
                <TableHead>Voucher</TableHead>
                <TableHead className="hidden md:table-cell">Party</TableHead>
                <TableHead>Narration</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
                <TableHead className="pr-4 text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {opening && (
                <TableRow className="bg-muted/40">
                  <TableCell className="pl-4">{formatDate(from)}</TableCell>
                  <TableCell colSpan={5} className="font-medium">Opening balance</TableCell>
                  <TableCell className="pr-4 text-right font-medium"><Money value={opening.balance} /></TableCell>
                </TableRow>
              )}
              {moves.map((r) => (
                <TableRow key={r.seq}>
                  <TableCell className="pl-4 whitespace-nowrap">{formatDate(r.voucher_date)}</TableCell>
                  <TableCell><Link href={`/transactions/vouchers/${r.voucher_id}`} className="font-mono text-xs hover:underline">{r.voucher_no}</Link></TableCell>
                  <TableCell className="hidden md:table-cell">{r.party}</TableCell>
                  <TableCell className="max-w-80 truncate">{r.narration}</TableCell>
                  <TableCell className="text-right">{toNumber(r.debit) ? <Money value={r.debit!} /> : ""}</TableCell>
                  <TableCell className="text-right">{toNumber(r.credit) ? <Money value={r.credit!} /> : ""}</TableCell>
                  <TableCell className="pr-4 text-right"><Money value={r.balance} /></TableCell>
                </TableRow>
              ))}
              {moves.length === 0 && (
                <TableRow><TableCell colSpan={7} className="py-6 text-center text-muted-foreground">No transactions in this period.</TableCell></TableRow>
              )}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={4} className="pl-4 font-medium">Period totals · closing balance</TableCell>
                <TableCell className="text-right font-semibold"><Money value={dr} /></TableCell>
                <TableCell className="text-right font-semibold"><Money value={cr} /></TableCell>
                <TableCell className="pr-4 text-right font-semibold"><Money value={closing} /></TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </Card>
      )}
      {account && <p className="mt-2 text-xs text-muted-foreground">Balances are shown on the account&apos;s normal side ({["asset", "expense"].includes(account.type) ? "debit" : "credit"}); negative figures are in brackets.</p>}
    </ReportShell>
  )
}
