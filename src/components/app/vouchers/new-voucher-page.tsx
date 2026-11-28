import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { loadPostingLookups } from "@/lib/lookups"
import { PageHeader } from "@/components/app/page-header"
import { VoucherForm, type OpenInvoice } from "./voucher-form"

const META = {
  payment: { title: "New payment voucher", list: "/transactions/payment-vouchers", crumb: "Payment Vouchers" },
  receipt: { title: "New receipt voucher", list: "/transactions/receipt-vouchers", crumb: "Receipt Vouchers" },
  journal: { title: "New journal voucher", list: "/transactions/journal-vouchers", crumb: "Journal Vouchers" },
} as const

export async function NewVoucherPage({ mode, partyId, invoiceId }: { mode: keyof typeof META; partyId?: string; invoiceId?: string }) {
  const profile = await requireProfile()
  if (!canWrite(profile.role)) redirect(META[mode].list)
  const lookups = await loadPostingLookups()
  let openInvoices: OpenInvoice[] = []
  if (mode !== "payment") {
    const supabase = await createClient()
    const { data } = await supabase
      .from("invoice_register")
      .select("id, invoice_no, customer_id, due_date, balance_due")
      .eq("status", "issued")
      .gt("balance_due", 0)
      .order("due_date")
    openInvoices = (data ?? []) as OpenInvoice[]
  }
  const m = META[mode]
  return (
    <>
      <PageHeader
        title={m.title}
        description={
          mode === "journal"
            ? "Enter balanced debit and credit lines. Posting is blocked until total debits equal total credits."
            : `Enter what the money ${mode === "payment" ? "paid for" : "was received for"}. The ${mode === "payment" ? "credit" : "debit"} to cash or bank is added automatically.`
        }
        breadcrumbs={[{ label: "Accounts Transaction File" }, { label: m.crumb, href: m.list }, { label: "New" }]}
      />
      <VoucherForm mode={mode} {...lookups} openInvoices={openInvoices} defaultPartyId={lookups.parties.some((p) => p.id === partyId) ? partyId : undefined} defaultInvoiceId={invoiceId} />
    </>
  )
}
