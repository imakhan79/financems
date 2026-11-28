import type { Metadata } from "next"
import { NewVoucherPage } from "@/components/app/vouchers/new-voucher-page"

export const metadata: Metadata = { title: "New payment voucher" }

export default async function Page({ searchParams }: PageProps<"/transactions/payment-vouchers/new">) {
  const { party } = await searchParams
  return <NewVoucherPage mode="payment" partyId={typeof party === "string" ? party : undefined} />
}
