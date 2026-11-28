import type { Metadata } from "next"
import { VoucherList } from "@/components/app/vouchers/voucher-list"

export const metadata: Metadata = { title: "Receipt Vouchers" }

export default async function Page({ searchParams }: PageProps<"/transactions/receipt-vouchers">) {
  return (
    <VoucherList
      title="Receipt Vouchers"
      description="Incoming funds: Bank Receipt (BRV) and Cash Receipt (CRV) vouchers."
      types={["BRV", "CRV"]}
      newHref="/transactions/receipt-vouchers/new"
      searchParams={await searchParams}
    />
  )
}
