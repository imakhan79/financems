import Link from "next/link"
import { notFound } from "next/navigation"
import { FilePlus2, Pencil, ArrowDownToLine, ArrowUpFromLine, ScrollText } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { Money, PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { InvoiceStatusBadge } from "@/components/app/vouchers/status"
import { formatDate, formatMoney, toNumber } from "@/lib/format"
import type { Entity, InvoiceRow } from "@/lib/types"
import { PartyFields } from "./party-fields"
import { updateParty } from "./actions"

interface LedgerRow {
  seq: number
  voucher_id: string | null
  voucher_no: string | null
  voucher_date: string
  narration: string | null
  debit: string | null
  credit: string | null
  balance: string
}

export async function PartyDetail({ type, id }: { type: "vendor" | "customer"; id: string }) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const isVendor = type === "vendor"
  const profile = await requireProfile()
  const writable = canWrite(profile.role)
  const supabase = await createClient()
  const { data: party } = await supabase.from("entities").select("*").eq("id", id).eq("entity_type", type).maybeSingle()
  if (!party) notFound()
  const p = party as Entity
  const from = "1900-01-01"
  const to = "2999-12-31"
  const [ledgerRes, balRes, invRes] = await Promise.all([
    supabase.rpc("report_ledger", { p_account_id: p.control_account_id, p_from: from, p_to: to, p_entity_id: p.id }),
    supabase.from("entity_balances").select("balance").eq("id", id).single(),
    isVendor ? Promise.resolve({ data: [] }) : supabase.from("invoice_register").select("*").eq("customer_id", id).order("invoice_date", { ascending: false }).limit(50),
  ])
  const ledger = ((ledgerRes.data ?? []) as LedgerRow[]).filter((r) => r.seq > 0).reverse().slice(0, 50)
  const invoices = (invRes.data ?? []) as InvoiceRow[]
  const balance = toNumber(balRes.data?.balance)
  const listPath = `/heads-of-accounts/${isVendor ? "vendors" : "customers"}`

  return (
    <>
      <PageHeader
        title={p.name}
        description={[p.code, p.contact_person, `${p.payment_terms_days}-day terms`].filter(Boolean).join(" · ")}
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: isVendor ? "Vendors (AP)" : "Customers (AR)", href: listPath }, { label: p.code }]}
        actions={
          <>
            <Link className={buttonVariants({ variant: "outline" })} href={`/reports/ledger?account=${p.control_account_id}&entity=${p.id}`}>
              <ScrollText /> Ledger
            </Link>
            {writable && (
              <>
                <FormDialog
                  title={`Edit ${p.name}`}
                  action={updateParty.bind(null, type, p.id)}
                  wide
                  trigger={
                    <Button variant="outline">
                      <Pencil /> Edit
                    </Button>
                  }
                >
                  <PartyFields type={type} party={p} />
                </FormDialog>
                {isVendor ? (
                  <Link className={buttonVariants()} href={`/transactions/payment-vouchers/new?party=${p.id}`}>
                    <ArrowUpFromLine /> Pay vendor
                  </Link>
                ) : (
                  <>
                    <Link className={buttonVariants({ variant: "outline" })} href={`/transactions/invoices/new?customer=${p.id}`}>
                      <FilePlus2 /> New invoice
                    </Link>
                    <Link className={buttonVariants()} href={`/transactions/receipt-vouchers/new?party=${p.id}`}>
                      <ArrowDownToLine /> Receive payment
                    </Link>
                  </>
                )}
              </>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{isVendor ? "Payable to vendor" : "Receivable from customer"}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            <div className="text-3xl font-semibold tabular-nums">{formatMoney(balance)}</div>
            {p.credit_limit && (
              <p className={balance > toNumber(p.credit_limit) ? "text-destructive" : "text-muted-foreground"}>
                Credit limit {formatMoney(p.credit_limit)}
              </p>
            )}
            <dl className="grid gap-2">
              {[
                ["Email", p.email],
                ["Phone", p.phone],
                ["NTN", p.ntn],
                ["STRN", p.strn],
                ["Address", p.address],
                ["Opening", `${formatMoney(p.opening_balance, { currency: false })} as of ${formatDate(p.opening_date)}`],
                ["Notes", p.notes],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[5.5rem_1fr] gap-2">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="break-words whitespace-pre-line">{v}</dd>
                  </div>
                ))}
            </dl>
            {!p.is_active && <Badge variant="outline">Inactive</Badge>}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Recent transactions</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {ledger.length === 0 ? (
              <p className="px-6 pb-6 text-sm text-muted-foreground">No postings yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Date</TableHead>
                    <TableHead>Voucher</TableHead>
                    <TableHead className="hidden md:table-cell">Narration</TableHead>
                    <TableHead className="text-right">Debit</TableHead>
                    <TableHead className="text-right">Credit</TableHead>
                    <TableHead className="pr-4 text-right">Balance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.map((r) => (
                    <TableRow key={r.seq}>
                      <TableCell className="pl-4 whitespace-nowrap">{formatDate(r.voucher_date)}</TableCell>
                      <TableCell>
                        <Link href={`/transactions/vouchers/${r.voucher_id}`} className="font-mono text-xs hover:underline">
                          {r.voucher_no}
                        </Link>
                      </TableCell>
                      <TableCell className="hidden max-w-56 truncate md:table-cell">{r.narration}</TableCell>
                      <TableCell className="text-right">{toNumber(r.debit) ? <Money value={r.debit!} /> : ""}</TableCell>
                      <TableCell className="text-right">{toNumber(r.credit) ? <Money value={r.credit!} /> : ""}</TableCell>
                      <TableCell className="pr-4 text-right font-medium"><Money value={r.balance} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
      {!isVendor && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Invoices</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {invoices.length === 0 ? (
              <p className="px-6 pb-6 text-sm text-muted-foreground">No invoices yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Invoice</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Due</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Balance due</TableHead>
                    <TableHead className="pr-4 text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoices.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell className="pl-4">
                        <Link href={`/transactions/invoices/${i.id}`} className="font-mono text-xs hover:underline">
                          {i.invoice_no ?? "Draft"}
                        </Link>
                      </TableCell>
                      <TableCell>{formatDate(i.invoice_date)}</TableCell>
                      <TableCell>{formatDate(i.due_date)}</TableCell>
                      <TableCell className="text-right"><Money value={i.total} /></TableCell>
                      <TableCell className="text-right"><Money value={i.balance_due} /></TableCell>
                      <TableCell className="pr-4 text-right"><InvoiceStatusBadge status={i.payment_status} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </>
  )
}
