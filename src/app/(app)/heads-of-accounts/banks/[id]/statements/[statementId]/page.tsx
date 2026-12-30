import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { loadPostingLookups } from "@/lib/lookups"
import { PageHeader } from "@/components/app/page-header"
import { ActionButton } from "@/components/app/form-dialog"
import { PrintButton } from "@/components/app/print-button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMoney, toNumber } from "@/lib/format"
import type { BankPosition } from "@/lib/types"
import { autoMatch, deleteStatement, unmatchLine } from "../../../actions"
import { MatchDialog, PostDialog, type BookEntry } from "./line-actions"

export const metadata: Metadata = { title: "Bank reconciliation" }
const LIST = "/heads-of-accounts/banks"

interface Line { id: string; line_date: string; description: string | null; reference: string | null; amount: string }
interface Book extends BookEntry { voucher_id: string; statement_line_id: string | null; cleared_on: string | null }
type Recon = Record<"statement_balance" | "book_balance" | "outstanding_receipts" | "outstanding_payments" | "unbooked_receipts" | "unbooked_payments" | "expected_balance" | "difference", string>
const BOOK = "id, voucher_id, voucher_no, voucher_date, amount, narration, party, instrument_no, statement_line_id, cleared_on"

export default async function StatementPage({ params }: PageProps<"/heads-of-accounts/banks/[id]/statements/[statementId]">) {
  const [{ id, statementId }, profile] = await Promise.all([params, requireProfile()])
  const db = await createClient()
  const [bankRes, stRes] = await Promise.all([
    db.from("bank_position").select("*").eq("id", id).maybeSingle(),
    db.from("bank_statements").select("*").eq("id", statementId).eq("entity_id", id).maybeSingle(),
  ])
  if (!bankRes.data || !stRes.data) notFound()
  const bank = bankRes.data as BankPosition
  const st = stRes.data as { statement_no: string; from_date: string; to_date: string }
  const writable = canWrite(profile.role) && !bank.closed_on

  const firstRes = await db.from("bank_statements").select("from_date").eq("entity_id", id).order("from_date").limit(1).single()
  const [linesRes, reconRes, openRes, lateRes, lookups] = await Promise.all([
    db.from("bank_statement_lines").select("id, line_date, description, reference, amount").eq("statement_id", statementId).order("line_no"),
    db.rpc("bank_reconciliation", { p_statement_id: statementId }),
    db.from("bank_book_lines").select(BOOK).eq("entity_id", id).is("statement_line_id", null).neq("voucher_type", "OB").order("voucher_date", { ascending: false }).order("id").limit(1000),
    db.from("bank_book_lines").select(BOOK).eq("entity_id", id).gt("cleared_on", st.to_date).lte("voucher_date", st.to_date).order("id").limit(1000),
    writable ? loadPostingLookups() : null,
  ])
  const lines = (linesRes.data ?? []) as Line[]
  // Matched entries, in batches so the request URL stays short.
  const batches = Array.from({ length: Math.ceil(lines.length / 100) }, (_, i) => lines.slice(i * 100, i * 100 + 100).map((l) => l.id))
  const matchedRes = await Promise.all(batches.map((ids) => db.from("bank_book_lines").select(BOOK).in("statement_line_id", ids)))
  const matched = new Map<string, Book[]>()
  matchedRes.flatMap((r) => (r.data ?? []) as Book[]).forEach((b) => matched.set(b.statement_line_id!, [...(matched.get(b.statement_line_id!) ?? []), b]))
  const error = [firstRes, linesRes, reconRes, openRes, lateRes, ...matchedRes].find((r) => r.error)?.error
  const open = (openRes.data ?? []) as Book[]
  const first = (firstRes.data?.from_date as string | undefined) ?? st.from_date
  const outstanding = [...open, ...((lateRes.data ?? []) as Book[])]
    .filter((b) => b.voucher_date >= first && b.voucher_date <= st.to_date)
    .sort((a, b) => a.voucher_date.localeCompare(b.voucher_date))
  const r = (reconRes.data as Recon[] | null)?.[0]
  const money = (v: string | number) => formatMoney(v, { currency: false })
  const todo = lines.filter((l) => !matched.has(l.id)).length
  const difference = toNumber(r?.difference)
  const rows: [string, number, boolean?][] = r
    ? [
        ["Balance on the bank statement", toNumber(r.statement_balance), true],
        ["Add: receipts not on the statement yet", toNumber(r.outstanding_receipts)],
        ["Less: payments not presented yet", -toNumber(r.outstanding_payments)],
        ["Less: money in, not booked yet", -toNumber(r.unbooked_receipts)],
        ["Add: money out, not booked yet", toNumber(r.unbooked_payments)],
        ["Expected balance in books", toNumber(r.expected_balance), true],
        ["Actual balance in books", toNumber(r.book_balance), true],
      ]
    : []

  return (
    <>
      <PageHeader
        title={`Statement ${st.statement_no}`}
        description={`${bank.bank_name} ${bank.account_ref}, ${formatDate(st.from_date)} – ${formatDate(st.to_date)}`}
        breadcrumbs={[{ label: "Bank Details", href: LIST }, { label: `${bank.house_bank} ${bank.account_ref}`, href: `${LIST}/${id}?tab=statements` }, { label: st.statement_no }]}
        actions={
          <>
            <PrintButton />
            {writable && todo > 0 && <ActionButton action={autoMatch.bind(null, statementId)}>Match automatically</ActionButton>}
            {writable && <ActionButton variant="outline" confirmText="Delete statement and its matches?" action={deleteStatement.bind(null, id, statementId)}>Delete</ActionButton>}
          </>
        }
      />
      {error && <p role="alert" className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}

      <section className="mb-6 rounded-xl border bg-card p-4">
        <h2 className="mb-3 text-base font-semibold">Reconciliation on {formatDate(st.to_date)}, {bank.currency}</h2>
        <dl className="grid max-w-xl gap-1.5 text-sm">
          {rows.map(([label, v, strong]) => (
            <div key={label} className={`flex justify-between gap-4 ${strong ? "font-medium" : "text-muted-foreground"}`}><dt>{label}</dt><dd className="tabular-nums">{money(v)}</dd></div>
          ))}
          <div className={`mt-1 flex justify-between gap-4 border-t pt-2 font-semibold ${difference ? "text-destructive" : ""}`}><dt>Unexplained difference</dt><dd className="tabular-nums">{money(difference)}</dd></div>
        </dl>
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          {difference
            ? "The books and the bank already disagreed before the first statement, or an older entry is on this statement and still needs matching."
            : todo ? `Every difference is explained. ${todo} statement ${todo === 1 ? "line still needs" : "lines still need"} matching or posting.` : "Reconciled: every statement line is matched and every difference is explained."}
        </p>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-base font-semibold">Statement lines, {lines.length - todo} of {lines.length} matched</h2>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead className="pl-4">Date</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Book entry</TableHead></TableRow></TableHeader>
            <TableBody>
              {lines.map((l) => {
                const m = matched.get(l.id)
                return (
                  <TableRow key={l.id}>
                    <TableCell className="pl-4 whitespace-nowrap">{formatDate(l.line_date)}</TableCell>
                    <TableCell className="min-w-40 whitespace-normal">{l.description ?? "—"}{l.reference && <div className="font-mono text-xs text-muted-foreground">{l.reference}</div>}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(l.amount)}</TableCell>
                    <TableCell>
                      {m ? (
                        <span className="flex flex-wrap items-center gap-x-2">
                          {m.map((b) => <Link key={b.id} href={`/transactions/vouchers/${b.voucher_id}`} className="font-mono text-xs hover:underline">{b.voucher_no}</Link>)}
                          {writable && <ActionButton variant="ghost" size="sm" className="print:hidden" confirmText="Undo match?" action={unmatchLine.bind(null, l.id)}>Undo</ActionButton>}
                        </span>
                      ) : writable && lookups ? (
                        <span className="flex gap-1 print:hidden">
                          <MatchDialog line={l} entries={open.filter((b) => toNumber(b.amount) !== 0)} />
                          <PostDialog line={l} accounts={lookups.accounts.filter((a) => a.id !== bank.control_account_id)} parties={lookups.parties} />
                        </span>
                      ) : <span className="text-muted-foreground">Not matched</span>}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">In the books, not on the statement yet</h2>
        <div className="overflow-hidden rounded-xl border bg-card">
          {outstanding.length === 0 ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing outstanding.</p> : (
            <Table>
              <TableHeader><TableRow><TableHead className="pl-4">Date</TableHead><TableHead>Voucher</TableHead><TableHead className="hidden sm:table-cell">Details</TableHead><TableHead className="hidden sm:table-cell">Cheque / ref</TableHead><TableHead className="pr-4 text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>
                {outstanding.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="pl-4 whitespace-nowrap">{formatDate(b.voucher_date)}</TableCell>
                    <TableCell><Link href={`/transactions/vouchers/${b.voucher_id}`} className="font-mono text-xs hover:underline">{b.voucher_no}</Link></TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">{b.party ?? b.narration ?? "—"}</TableCell>
                    <TableCell className="hidden font-mono text-xs sm:table-cell">{b.instrument_no ?? "—"}</TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">{money(b.amount)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </section>
    </>
  )
}
