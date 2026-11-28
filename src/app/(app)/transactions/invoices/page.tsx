import type { Metadata } from "next"
import Link from "next/link"
import { Plus } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { EmptyState, PageHeader } from "@/components/app/page-header"
import { InvoiceTable } from "@/components/app/invoice-table"
import { buttonVariants } from "@/components/ui/button"
import type { InvoiceRow } from "@/lib/types"

export const metadata: Metadata = { title: "Invoices" }

export default async function InvoicesPage() {
  const profile = await requireProfile()
  const supabase = await createClient()
  const { data, error } = await supabase.from("invoice_register").select("*").order("created_at", { ascending: false }).limit(200)
  const rows = (data ?? []) as InvoiceRow[]
  const add = canWrite(profile.role) && (
    <Link href="/transactions/invoices/new" className={buttonVariants()}>
      <Plus /> New invoice
    </Link>
  )
  return (
    <>
      <PageHeader
        title="Invoices"
        description="Create, calculate and issue sales invoices to customers."
        breadcrumbs={[{ label: "Accounts Transaction File" }, { label: "Invoices" }]}
        actions={add}
      />
      {error && <p className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}
      {rows.length ? <InvoiceTable rows={rows} /> : <EmptyState title="No invoices yet" description="Issue your first sales invoice." action={add} />}
    </>
  )
}
