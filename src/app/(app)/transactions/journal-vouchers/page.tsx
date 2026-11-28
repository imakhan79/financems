import type { Metadata } from "next"
import { VoucherList } from "@/components/app/vouchers/voucher-list"

export const metadata: Metadata = { title: "Journal Vouchers" }

export default async function Page({ searchParams }: PageProps<"/transactions/journal-vouchers">) {
  return (
    <VoucherList
      title="Journal Vouchers"
      description="Multi-line adjustments (JV). System postings, i.e. sales invoices (SI) and opening balances (OB), are listed here too."
      types={["JV", "SI", "OB"]}
      newHref="/transactions/journal-vouchers/new"
      searchParams={await searchParams}
    />
  )
}
