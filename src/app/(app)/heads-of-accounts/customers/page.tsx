import type { Metadata } from "next"
import { PartyList } from "@/components/app/party/party-list"

export const metadata: Metadata = { title: "Customers (AR)" }

export default function CustomersPage() {
  return <PartyList type="customer" />
}
