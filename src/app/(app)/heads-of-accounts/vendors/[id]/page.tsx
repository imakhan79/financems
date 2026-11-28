import type { Metadata } from "next"
import { PartyDetail } from "@/components/app/party/party-detail"

export const metadata: Metadata = { title: "Vendor" }

export default async function VendorPage({ params }: PageProps<"/heads-of-accounts/vendors/[id]">) {
  const { id } = await params
  return <PartyDetail type="vendor" id={id} />
}
