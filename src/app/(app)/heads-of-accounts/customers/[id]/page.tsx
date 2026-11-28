import type { Metadata } from "next"
import { PartyDetail } from "@/components/app/party/party-detail"

export const metadata: Metadata = { title: "Customer" }

export default async function CustomerPage({ params }: PageProps<"/heads-of-accounts/customers/[id]">) {
  const { id } = await params
  return <PartyDetail type="customer" id={id} />
}
