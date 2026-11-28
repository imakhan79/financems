import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { requireProfile } from "@/lib/auth"
import { EmptyState } from "@/components/app/page-header"
import { InvoiceTable } from "@/components/app/invoice-table"
import { ReportShell, FilterField, filterInput, dateParam, fiscalYearStart } from "@/components/app/reports/report-shell"
import { formatDate, formatMoney, todayISO, toNumber } from "@/lib/format"
import type { InvoiceRow, PaymentStatus } from "@/lib/types"

export const metadata: Metadata = { title: "Invoice-Wise Report" }

const STATUSES: { value: PaymentStatus | "open"; label: string }[] = [
  { value: "open", label: "Open (pending + part-paid + overdue)" },
  { value: "pending", label: "Pending" },
  { value: "partially_paid", label: "Part-paid" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
  { value: "draft", label: "Draft" },
]

export default async function InvoiceReportPage({ searchParams }: PageProps<"/reports/invoices">) {
  await requireProfile()
  const sp = await searchParams
  const today = todayISO()
  const from = dateParam(sp.from, await fiscalYearStart(today))
  const to = dateParam(sp.to, today)
  const status = typeof sp.status === "string" && STATUSES.some((s) => s.value === sp.status) ? sp.status : ""
  const supabase = await createClient()
  const { data: customers } = await supabase.from("entities").select("id, name").eq("entity_type", "customer").order("name")
  const customer = typeof sp.customer === "string" && (customers ?? []).some((c) => c.id === sp.customer) ? sp.customer : ""

  let q = supabase.from("invoice_register").select("*").gte("invoice_date", from).lte("invoice_date", to)
  if (customer) q = q.eq("customer_id", customer)
  if (status === "open") q = q.in("payment_status", ["pending", "partially_paid", "overdue"])
  else if (status) q = q.eq("payment_status", status)
  const { data, error } = await q.order("invoice_date", { ascending: false }).limit(1000)
  const rows = (data ?? []) as InvoiceRow[]

  const byStatus = (["pending", "partially_paid", "overdue", "paid"] as PaymentStatus[]).map((s) => {
    const rs = rows.filter((r) => r.payment_status === s)
    return { s, count: rs.length, amount: rs.reduce((t, r) => t + toNumber(s === "paid" ? r.total : r.balance_due), 0) }
  })
  const label: Record<string, string> = { pending: "Pending", partially_paid: "Part-paid", overdue: "Overdue", paid: "Paid" }

  return (
    <ReportShell
      title="Invoice-Wise Report"
      subtitle={`Invoices dated ${formatDate(from)} – ${formatDate(to)}${status ? `, status: ${STATUSES.find((s) => s.value === status)?.label}` : ""}.`}
      filters={
        <>
          <FilterField label="From"><input type="date" name="from" defaultValue={from} className={filterInput} /></FilterField>
          <FilterField label="To"><input type="date" name="to" defaultValue={to} className={filterInput} /></FilterField>
          <FilterField label="Status">
            <select name="status" defaultValue={status} className={filterInput}>
              <option value="">All</option>
              {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </FilterField>
          <FilterField label="Customer">
            <select name="customer" defaultValue={customer} className={`${filterInput} w-52`}>
              <option value="">All customers</option>
              {(customers ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </FilterField>
        </>
      }
    >
      {error && <p className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {byStatus.map((b) => (
          <div key={b.s} className="rounded-xl border bg-card px-4 py-3">
            <div className="text-xs text-muted-foreground">{label[b.s]} · {b.count}</div>
            <div className={`text-lg font-semibold tabular-nums ${b.s === "overdue" && b.amount > 0 ? "text-destructive" : ""}`}>{formatMoney(b.amount)}</div>
            <div className="text-[11px] text-muted-foreground">{b.s === "paid" ? "invoiced" : "outstanding"}</div>
          </div>
        ))}
      </div>
      {rows.length ? <InvoiceTable rows={rows} showTotals /> : <EmptyState title="No invoices match these filters" />}
    </ReportShell>
  )
}
