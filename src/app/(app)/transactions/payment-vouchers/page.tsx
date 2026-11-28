import type { Metadata } from "next"
import { VoucherList } from "@/components/app/vouchers/voucher-list"

export const metadata: Metadata = { title: "Payment Vouchers" }

export default async function Page({ searchParams }: PageProps<"/transactions/payment-vouchers">) {
  return (
    <VoucherList
      title="Payment Vouchers"
      description="Outgoing funds: Bank Payment (BPV) and Cash Payment (CPV) vouchers."
      types={["BPV", "CPV"]}
      newHref="/transactions/payment-vouchers/new"
      searchParams={await searchParams}
    />
  )
}
