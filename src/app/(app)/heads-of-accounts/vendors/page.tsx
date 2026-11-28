import type { Metadata } from "next"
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
import type { VendorBalance, VendorBillStatus } from "@/lib/types"
import { VendorFields, type AccountOption } from "./vendor-forms"
import { createVendor } from "./actions"

export const metadata: Metadata = { title: "Vendors (AP)" }

export default async function VendorsPage() {
  const profile = await requireProfile()
  const writable = canWrite(profile.role)
  const supabase = await createClient()
  const [vendorsRes, billsRes, accountsRes] = await Promise.all([
    supabase.from("vendor_balances").select("*").order("name"),
    supabase.from("vendor_bill_status").select("vendor_id, amount_due, due_date, status").in("status", ["open", "partial", "overdue"]),
    supabase.from("accounts").select("id, code, name, type").in("type", ["expense", "asset"]).eq("is_active", true).eq("is_system", false).is("subtype", null).order("code"),
  ])
  const vendors = (vendorsRes.data ?? []) as VendorBalance[]
  const openBills = (billsRes.data ?? []) as Pick<VendorBillStatus, "vendor_id" | "amount_due" | "due_date" | "status">[]
  const accounts = (accountsRes.data ?? []) as AccountOption[]

  const today = new Date().toISOString().slice(0, 10)
  const stats = new Map<string, { open: number; overdue: number }>()
  for (const b of openBills) {
    const s = stats.get(b.vendor_id) ?? { open: 0, overdue: 0 }
    s.open++
    if (b.due_date < today) s.overdue += toNumber(b.amount_due)
    stats.set(b.vendor_id, s)
  }
  const totalPayable = vendors.reduce((s, v) => s + toNumber(v.balance), 0)
  const totalOverdue = [...stats.values()].reduce((s, v) => s + v.overdue, 0)

  const addButton = writable && (
    <FormDialog
      title="New vendor"
      description="Add a supplier. An opening payable, if any, is posted to Accounts Payable."
      action={createVendor}
      submitLabel="Add vendor"
      wide
      trigger={
        <Button>
          <Plus /> New vendor
        </Button>
      }
    >
      <VendorFields accounts={accounts} />
    </FormDialog>
  )

  return (
    <>
      <PageHeader
        title="Vendors (AP)"
        description="Supplier directory and what ABC Enterprise owes each one."
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Vendors (AP)" }]}
        actions={addButton}
      />
      {vendorsRes.error && (
        <p role="alert" className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{vendorsRes.error.message}</p>
      )}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">Total payable</div>
          <div className="text-xl font-semibold tabular-nums">{formatMoney(totalPayable)}</div>
        </div>
        <div className="rounded-xl border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">Overdue</div>
          <div className={`text-xl font-semibold tabular-nums ${totalOverdue > 0 ? "text-destructive" : ""}`}>{formatMoney(totalOverdue)}</div>
        </div>
        <div className="rounded-xl border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">Active vendors</div>
          <div className="text-xl font-semibold tabular-nums">{vendors.filter((v) => v.is_active).length}</div>
        </div>
      </div>

      {vendors.length === 0 ? (
        <EmptyState title="No vendors yet" description="Add the suppliers you buy from to track bills and payments." action={addButton} />
      ) : (
        <Card className="overflow-hidden p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Vendor</TableHead>
                <TableHead className="hidden md:table-cell">Contact</TableHead>
                <TableHead className="hidden sm:table-cell">Terms</TableHead>
                <TableHead className="hidden sm:table-cell">Open bills</TableHead>
                <TableHead className="pr-4 text-right">Balance owed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {vendors.map((v) => {
                const s = stats.get(v.id)
                return (
                  <TableRow key={v.id} className={v.is_active ? "" : "opacity-60"}>
                    <TableCell className="pl-4">
                      <Link href={`/heads-of-accounts/vendors/${v.id}`} className="font-medium hover:underline">
                        {v.name}
                      </Link>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="font-mono">{v.code}</span>
                        {!v.is_active && <Badge variant="outline">Inactive</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-sm md:table-cell">
                      <div>{v.email ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">{v.phone}</div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">Net {v.payment_terms_days}</TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {s ? (
                        <span className="flex items-center gap-2">
                          {s.open}
                          {s.overdue > 0 && <Badge variant="destructive">Overdue</Badge>}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-4 text-right font-medium">
                      <Money value={v.balance} />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  )
}
