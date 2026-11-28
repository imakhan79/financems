import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowDownToLine } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { Money, PageHeader } from "@/components/app/page-header"
import { ActionButton } from "@/components/app/form-dialog"
import { PrintButton } from "@/components/app/print-button"
import { InvoiceStatusBadge } from "@/components/app/vouchers/status"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMoney } from "@/lib/format"
import type { Entity, InvoiceRow } from "@/lib/types"
import { InvoiceForm } from "../invoice-form"
import { loadInvoiceLookups } from "../data"
import { deleteDraft } from "../actions"

export const metadata: Metadata = { title: "Invoice" }

interface Line {
  id: string
  line_no: number
  description: string
  revenue_account_id: string
  quantity: string
  unit_price: string
  discount_pct: string
  tax_rate: string
  gross_amount: string
  discount_amount: string
  tax_amount: string
  line_total: string
}

export default async function InvoicePage({ params }: PageProps<"/transactions/invoices/[id]">) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const profile = await requireProfile()
  const writable = canWrite(profile.role)
  const supabase = await createClient()
  const [invRes, linesRes, allocRes, settingsRes] = await Promise.all([
    supabase.from("invoice_register").select("*").eq("id", id).maybeSingle(),
    supabase.from("invoice_lines").select("*").eq("invoice_id", id).order("line_no"),
    supabase.from("invoice_allocations").select("amount, vouchers(id, voucher_no, voucher_date, status)").eq("invoice_id", id),
    supabase.from("company_settings").select("*").single(),
  ])
  const inv = invRes.data as InvoiceRow | null
  if (!inv) notFound()
  const lines = (linesRes.data ?? []) as Line[]

  if (inv.status === "draft" && writable) {
    const lookups = await loadInvoiceLookups()
    return (
      <>
        <PageHeader
          title="Draft invoice"
          description="Drafts don't touch the ledger. Issue it to post and assign an invoice number."
          breadcrumbs={[{ label: "Accounts Transaction File" }, { label: "Invoices", href: "/transactions/invoices" }, { label: "Draft" }]}
          actions={
            <ActionButton variant="outline" confirmText="Delete draft?" action={deleteDraft.bind(null, inv.id)}>
              Delete draft
            </ActionButton>
          }
        />
        <InvoiceForm
          {...lookups}
          draft={{
            id: inv.id,
            customer_id: inv.customer_id,
            invoice_date: inv.invoice_date,
            due_date: inv.due_date,
            notes: inv.notes ?? "",
            terms: inv.terms ?? "",
            lines: lines.map((l) => ({
              description: l.description,
              revenue_account_id: l.revenue_account_id,
              quantity: String(Number(l.quantity)),
              unit_price: l.unit_price,
              discount_pct: String(Number(l.discount_pct)),
              tax_rate: String(Number(l.tax_rate)),
            })),
          }}
        />
      </>
    )
  }

  const { data: customer } = await supabase.from("entities").select("*").eq("id", inv.customer_id).single()
  const c = customer as Entity
  const s = settingsRes.data as { company_name: string; address: string | null; phone: string | null; email: string | null; ntn: string | null; strn: string | null } | null
  const allocations = (allocRes.data ?? []) as unknown as { amount: string; vouchers: { id: string; voucher_no: string; voucher_date: string; status: string } }[]

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={inv.invoice_no ?? "Invoice"}
          description={`${c.name} · ${formatMoney(inv.total)}`}
          breadcrumbs={[{ label: "Accounts Transaction File" }, { label: "Invoices", href: "/transactions/invoices" }, { label: inv.invoice_no ?? "" }]}
          actions={
            <>
              <PrintButton />
              {inv.voucher_id && (
                <Link href={`/transactions/vouchers/${inv.voucher_id}`} className={buttonVariants({ variant: "outline" })}>
                  Ledger posting
                </Link>
              )}
              {writable && inv.status === "issued" && Number(inv.balance_due) > 0 && (
                <Link href={`/transactions/receipt-vouchers/new?party=${inv.customer_id}&invoice=${inv.id}`} className={buttonVariants()}>
                  <ArrowDownToLine /> Record receipt
                </Link>
              )}
            </>
          }
        />
        {inv.status === "issued" && (
          <p className="mb-4 text-sm text-muted-foreground">To cancel an issued invoice, void its ledger posting (SI voucher) after voiding any receipts applied to it.</p>
        )}
      </div>

      <Card className="print:border-0 print:shadow-none">
        <CardContent className="grid gap-8 p-8">
          <div className="flex flex-wrap justify-between gap-6">
            <div>
              <div className="text-xl font-semibold">{s?.company_name}</div>
              <div className="text-sm whitespace-pre-line text-muted-foreground">
                {[s?.address, s?.phone, s?.email, s?.ntn && `NTN ${s.ntn}`, s?.strn && `STRN ${s.strn}`].filter(Boolean).join("\n")}
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-semibold tracking-tight">SALES TAX INVOICE</div>
              <div className="font-mono">{inv.invoice_no}</div>
              <div className="mt-1"><InvoiceStatusBadge status={inv.payment_status} /></div>
            </div>
          </div>
          <div className="grid gap-6 text-sm sm:grid-cols-2">
            <div>
              <div className="text-xs uppercase text-muted-foreground">Bill to</div>
              <div className="font-medium">{c.name}</div>
              <div className="whitespace-pre-line text-muted-foreground">
                {[c.address, c.phone, c.email, c.ntn && `NTN ${c.ntn}`, c.strn && `STRN ${c.strn}`].filter(Boolean).join("\n")}
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-2 sm:justify-self-end">
              <dt className="text-muted-foreground">Invoice date</dt><dd>{formatDate(inv.invoice_date)}</dd>
              <dt className="text-muted-foreground">Due date</dt><dd>{formatDate(inv.due_date)}</dd>
              <dt className="text-muted-foreground">Balance due</dt><dd className="font-semibold">{formatMoney(inv.balance_due)}</dd>
            </dl>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Rate</TableHead>
                <TableHead className="text-right">Disc.</TableHead>
                <TableHead className="text-right">Tax</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>{l.line_no}</TableCell>
                  <TableCell>{l.description}</TableCell>
                  <TableCell className="text-right tabular-nums">{Number(l.quantity)}</TableCell>
                  <TableCell className="text-right"><Money value={l.unit_price} /></TableCell>
                  <TableCell className="text-right">{Number(l.discount_amount) ? <><Money value={l.discount_amount} /> <span className="text-xs text-muted-foreground">({Number(l.discount_pct)}%)</span></> : "—"}</TableCell>
                  <TableCell className="text-right">{Number(l.tax_amount) ? <><Money value={l.tax_amount} /> <span className="text-xs text-muted-foreground">({Number(l.tax_rate)}%)</span></> : "—"}</TableCell>
                  <TableCell className="text-right font-medium"><Money value={l.line_total} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <dl className="ml-auto grid w-full max-w-xs gap-1 text-sm">
            <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{formatMoney(inv.subtotal, { currency: false })}</dd></div>
            <div className="flex justify-between"><dt>Discount</dt><dd className="tabular-nums">({formatMoney(inv.discount_total, { currency: false })})</dd></div>
            <div className="flex justify-between"><dt>Sales tax</dt><dd className="tabular-nums">{formatMoney(inv.tax_total, { currency: false })}</dd></div>
            <div className="flex justify-between border-t pt-1 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{formatMoney(inv.total)}</dd></div>
            <div className="flex justify-between text-muted-foreground"><dt>Received</dt><dd className="tabular-nums">{formatMoney(inv.amount_received, { currency: false })}</dd></div>
            <div className="flex justify-between font-semibold"><dt>Balance due</dt><dd className="tabular-nums">{formatMoney(inv.balance_due)}</dd></div>
          </dl>
          {(inv.notes || inv.terms) && (
            <div className="grid gap-4 text-sm sm:grid-cols-2">
              {inv.notes && <div><div className="text-xs uppercase text-muted-foreground">Notes</div><p className="whitespace-pre-line">{inv.notes}</p></div>}
              {inv.terms && <div><div className="text-xs uppercase text-muted-foreground">Terms</div><p className="whitespace-pre-line">{inv.terms}</p></div>}
            </div>
          )}
          {allocations.length > 0 && (
            <div className="text-sm print:hidden">
              <div className="mb-1 text-xs uppercase text-muted-foreground">Receipts applied</div>
              {allocations.map((a) => (
                <div key={a.vouchers.id} className={`flex justify-between border-b py-1 ${a.vouchers.status === "void" ? "line-through opacity-60" : ""}`}>
                  <Link className="font-mono text-xs underline" href={`/transactions/vouchers/${a.vouchers.id}`}>{a.vouchers.voucher_no}</Link>
                  <span>{formatDate(a.vouchers.voucher_date)}</span>
                  <span className="tabular-nums">{formatMoney(a.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  )
}
