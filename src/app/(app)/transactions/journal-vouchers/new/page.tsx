import type { Metadata } from "next"
import { NewVoucherPage } from "@/components/app/vouchers/new-voucher-page"

export const metadata: Metadata = { title: "New journal voucher" }

export default async function Page({ searchParams }: PageProps<"/transactions/journal-vouchers/new">) {
  const { party } = await searchParams
  return <NewVoucherPage mode="journal" partyId={typeof party === "string" ? party : undefined} />
}
