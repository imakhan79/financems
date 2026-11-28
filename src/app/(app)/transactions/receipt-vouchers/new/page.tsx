import type { Metadata } from "next"
import { NewVoucherPage } from "@/components/app/vouchers/new-voucher-page"

export const metadata: Metadata = { title: "New receipt voucher" }

export default async function Page({ searchParams }: PageProps<"/transactions/receipt-vouchers/new">) {
  const { party, invoice } = await searchParams
  return (
    <NewVoucherPage
      mode="receipt"
      partyId={typeof party === "string" ? party : undefined}
      invoiceId={typeof invoice === "string" ? invoice : undefined}
    />
  )
}
