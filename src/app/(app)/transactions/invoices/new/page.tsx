import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { canWrite, requireProfile } from "@/lib/auth"
import { PageHeader } from "@/components/app/page-header"
import { todayISO } from "@/lib/format"
import { InvoiceForm } from "../invoice-form"
import { loadInvoiceLookups } from "../data"

export const metadata: Metadata = { title: "New invoice" }

export default async function NewInvoicePage({ searchParams }: PageProps<"/transactions/invoices/new">) {
  const profile = await requireProfile()
  if (!canWrite(profile.role)) redirect("/transactions/invoices")
  const { customer } = await searchParams
  const lookups = await loadInvoiceLookups()
  const c = lookups.customers.find((x) => x.id === customer)
  const today = todayISO()
  const due = new Date(today + "T00:00:00Z")
  due.setUTCDate(due.getUTCDate() + (c?.payment_terms_days ?? 0))
  return (
    <>
      <PageHeader
        title="New sales invoice"
        description="Totals, discounts and sales tax are calculated per line. Issuing posts the invoice to Receivables, Revenue and Sales Tax Payable."
        breadcrumbs={[{ label: "Accounts Transaction File" }, { label: "Invoices", href: "/transactions/invoices" }, { label: "New" }]}
      />
      <InvoiceForm
        {...lookups}
        draft={c ? { customer_id: c.id, invoice_date: today, due_date: due.toISOString().slice(0, 10), notes: "", terms: lookups.terms, lines: [] } : undefined}
      />
    </>
  )
}
