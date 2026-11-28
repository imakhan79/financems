import Link from "next/link"
import { Plus } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { EmptyState, Money, PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatMoney, toNumber } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { EntityBalance, InvoiceRow } from "@/lib/types"
import { PartyFields } from "./party-fields"
import { createParty } from "./actions"

export async function PartyList({ type }: { type: "vendor" | "customer" }) {
  const isVendor = type === "vendor"
  const profile = await requireProfile()
  const writable = canWrite(profile.role)
  const supabase = await createClient()
  const [rowsRes, invRes] = await Promise.all([
    supabase.from("entity_balances").select("*").eq("entity_type", type).order("name"),
    isVendor
      ? Promise.resolve({ data: [] as Pick<InvoiceRow, "customer_id" | "balance_due" | "payment_status">[] })
      : supabase.from("invoice_register").select("customer_id, balance_due, payment_status").in("payment_status", ["pending", "partially_paid", "overdue"]),
  ])
  const rows = (rowsRes.data ?? []) as EntityBalance[]
  const overdue = new Map<string, number>()
  for (const i of (invRes.data ?? []) as Pick<InvoiceRow, "customer_id" | "balance_due" | "payment_status">[]) {
    if (i.payment_status === "overdue") overdue.set(i.customer_id, (overdue.get(i.customer_id) ?? 0) + toNumber(i.balance_due))
  }
  const total = rows.reduce((s, r) => s + toNumber(r.balance), 0)
  const label = isVendor ? "Vendors (AP)" : "Customers (AR)"
  const path = `/heads-of-accounts/${isVendor ? "vendors" : "customers"}`
  // Suggest the next sequential code (V-0001, C-0001, …) so users don't have to invent one.
  const prefix = isVendor ? "V-" : "C-"
  const lastNo = Math.max(
    0,
    ...rows.map((r) => (r.code.startsWith(prefix) && /^\d+$/.test(r.code.slice(prefix.length)) ? Number(r.code.slice(prefix.length)) : 0)),
  )
  const nextCode = `${prefix}${String(lastNo + 1).padStart(4, "0")}`

  const add = writable && (
    <FormDialog
      title={isVendor ? "New vendor" : "New customer"}
      action={createParty.bind(null, type)}
      submitLabel="Save"
      wide
      trigger={
        <Button>
          <Plus /> {isVendor ? "New vendor" : "New customer"}
        </Button>
      }
    >
      <PartyFields type={type} suggestedCode={nextCode} />
    </FormDialog>
  )

  return (
    <>
      <PageHeader
        title={label}
        description={isVendor ? "Supplier directory and what ABC Enterprise owes each one." : "Client directory and what each one owes ABC Enterprise."}
        breadcrumbs={[{ label: "Heads of Accounts" }, { label }]}
        actions={add}
      />
      <div className={cn("mb-4 grid gap-3", isVendor ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
        <Stat label={isVendor ? "Total payable" : "Total receivable"} value={formatMoney(total)} />
        <Stat label="Active" value={String(rows.filter((r) => r.is_active).length)} />
        {!isVendor && <Stat label="Overdue invoices" value={formatMoney([...overdue.values()].reduce((a, b) => a + b, 0))} />}
      </div>
      {rows.length === 0 ? (
        <EmptyState title={`No ${isVendor ? "vendors" : "customers"} yet`} action={add} />
      ) : (
        <Card className="overflow-hidden p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Name</TableHead>
                <TableHead className="hidden md:table-cell">Contact</TableHead>
                <TableHead className="hidden sm:table-cell">Terms</TableHead>
                <TableHead className="hidden sm:table-cell text-right">Credit limit</TableHead>
                <TableHead className="pr-4 text-right">{isVendor ? "Payable" : "Receivable"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className={r.is_active ? "" : "opacity-60"}>
                  <TableCell className="pl-4">
                    <Link href={`${path}/${r.id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono">{r.code}</span>
                      {!r.is_active && <Badge variant="outline">Inactive</Badge>}
                      {overdue.has(r.id) && <Badge variant="destructive">Overdue</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-sm md:table-cell">
                    <div>{r.email ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">{r.phone}</div>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">{r.payment_terms_days} days</TableCell>
                  <TableCell className="hidden text-right sm:table-cell">{r.credit_limit ? <Money value={r.credit_limit} /> : "—"}</TableCell>
                  <TableCell className="pr-4 text-right font-medium">
                    <Money value={r.balance} className={r.credit_limit && toNumber(r.balance) > toNumber(r.credit_limit) ? "text-destructive" : ""} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  )
}

export function Stat({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-xl font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : ""}`}>{value}</div>
    </div>
  )
}
