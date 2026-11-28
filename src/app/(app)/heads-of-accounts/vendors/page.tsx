import type { Metadata } from "next"
import { PartyList } from "@/components/app/party/party-list"

export const metadata: Metadata = { title: "Vendors (AP)" }

export default function VendorsPage() {
  return <PartyList type="vendor" />
}
