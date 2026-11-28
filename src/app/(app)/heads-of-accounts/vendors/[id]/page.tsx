import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Banknote, FilePlus2, Pencil } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { EmptyState, Money, PageHeader } from "@/components/app/page-header"
import { ActionButton, FormDialog } from "@/components/app/form-dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMoney, toNumber } from "@/lib/format"
import type { BillStatus, Vendor, VendorBillStatus, VendorPayment } from "@/lib/types"
import { BillFields, PaymentFields, VendorFields, type AccountOption, type BankOption } from "../vendor-forms"
import { recordBill, recordPayment, updateVendor, voidEntry } from "../actions"

export const metadata: Metadata = { title: "Vendor" }

const STATUS: Record<BillStatus, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  open: { label: "Open", variant: "secondary" },
  partial: { label: "Part-paid", variant: "default" },
  overdue: { label: "Overdue", variant: "destructive" },
  paid: { label: "Paid", variant: "outline" },
  void: { label: "Void", variant: "outline" },
}

export default async function VendorPage({ params }: PageProps<"/heads-of-accounts/vendors/[id]">) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const profile = await requireProfile()
  const writable = canWrite(profile.role)
  const supabase = await createClient()

  const [vendorRes, balanceRes, billsRes, paymentsRes, accountsRes, banksRes] = await Promise.all([
    supabase.from("vendors").select("*").eq("id", id).maybeSingle(),
    supabase.from("vendor_balances").select("balance").eq("id", id).maybeSingle(),
    supabase.from("vendor_bill_status").select("*").eq("vendor_id", id).order("bill_date", { ascending: false }),
    supabase
      .from("vendor_payments")
      .select("*, bank_accounts(bank_name, account_number), journal_entries(status, entry_no)")
      .eq("vendor_id", id)
      .order("payment_date", { ascending: false }),
    supabase.from("accounts").select("id, code, name, type").in("type", ["expense", "asset"]).eq("is_active", true).eq("is_system", false).is("subtype", null).order("code"),
    supabase.from("bank_account_balances").select("id, bank_name, account_number, currency, current_balance").eq("is_active", true).order("bank_name"),
  ])
  const vendor = vendorRes.data as Vendor | null
  if (!vendor) notFound()

  const bills = (billsRes.data ?? []) as VendorBillStatus[]
  type PaymentRow = VendorPayment & {
    bank_accounts: { bank_name: string; account_number: string } | null
    journal_entries: { status: "posted" | "void"; entry_no: number } | null
  }
  const payments = (paymentsRes.data ?? []) as PaymentRow[]
  const accounts = (accountsRes.data ?? []) as AccountOption[]
  const banks = (banksRes.data ?? []) as BankOption[]
  const openBills = bills.filter((b) => toNumber(b.amount_due) > 0)
  const balance = toNumber(balanceRes.data?.balance)
  const billNo = new Map(bills.map((b) => [b.id, b.bill_no]))

  const actions = writable && (
    <>
      <FormDialog
        title={`Edit ${vendor.name}`}
        action={updateVendor.bind(null, vendor.id)}
        successMessage="Vendor updated"
        wide
        trigger={
          <Button variant="outline">
            <Pencil /> Edit
          </Button>
        }
      >
        <VendorFields vendor={vendor} accounts={accounts} />
      </FormDialog>
      {vendor.is_active && (
        <FormDialog
          title="Record vendor bill"
          description={`Debits the chosen account and credits Accounts Payable for ${vendor.name}.`}
          action={recordBill.bind(null, vendor.id)}
          submitLabel="Record bill"
          trigger={
            <Button variant="outline">
              <FilePlus2 /> Record bill
            </Button>
          }
        >
          <BillFields vendor={vendor} accounts={accounts} />
        </FormDialog>
      )}
      <FormDialog
        title="Record payment"
        description={`Debits Accounts Payable and credits the bank account. Balance owed: ${formatMoney(balance)}.`}
        action={recordPayment.bind(null, vendor.id)}
        submitLabel="Record payment"
        trigger={
          <Button disabled={banks.length === 0} title={banks.length === 0 ? "Add a bank account first" : undefined}>
            <Banknote /> Record payment
          </Button>
        }
      >
        <PaymentFields banks={banks} openBills={openBills} />
      </FormDialog>
    </>
  )

  return (
    <>
      <PageHeader
        title={vendor.name}
        description={[vendor.code, vendor.contact_person, `Net ${vendor.payment_terms_days} days`].filter(Boolean).join(" · ")}
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Vendors (AP)", href: "/heads-of-accounts/vendors" }, { label: vendor.code }]}
        actions={actions}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">Balance owed</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className={`text-3xl font-semibold tabular-nums ${balance < 0 ? "text-positive" : ""}`}>{formatMoney(balance)}</div>
            {balance < 0 && <p className="-mt-2 text-xs text-muted-foreground">Negative means the vendor owes ABC Enterprise (advance or overpayment).</p>}
            <dl className="grid gap-2 text-sm">
              {[
                ["Email", vendor.email],
                ["Phone", vendor.phone],
                ["Tax ID", vendor.tax_id],
                ["Address", vendor.address],
                ["Opening payable", `${formatMoney(vendor.opening_balance, { currency: false })} as of ${formatDate(vendor.opening_date)}`],
                ["Notes", vendor.notes],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[7rem_1fr] gap-2">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="break-words whitespace-pre-line">{v}</dd>
                  </div>
                ))}
            </dl>
            {!vendor.is_active && <Badge variant="outline">Inactive</Badge>}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Bills</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {bills.length === 0 ? (
              <div className="p-6 pt-0">
                <EmptyState title="No bills recorded" description="Record supplier invoices here to track what is due and when." />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Bill</TableHead>
                    <TableHead>Due</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">Open</TableHead>
                    <TableHead className="pr-4 text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bills.map((b) => (
                    <TableRow key={b.id} className={b.status === "void" ? "opacity-50" : ""}>
                      <TableCell className="pl-4">
                        <div className="font-medium">{b.bill_no}</div>
                        <div className="text-xs text-muted-foreground">
                          {formatDate(b.bill_date)}
                          {b.memo ? ` · ${b.memo}` : ""}
                        </div>
                      </TableCell>
                      <TableCell>{formatDate(b.due_date)}</TableCell>
                      <TableCell className="text-right"><Money value={b.amount} /></TableCell>
                      <TableCell className="text-right"><Money value={b.amount_due} /></TableCell>
                      <TableCell className="pr-4">
                        <div className="flex items-center justify-end gap-1">
                          <Badge variant={STATUS[b.status].variant}>{STATUS[b.status].label}</Badge>
                          {writable && b.status !== "void" && toNumber(b.amount_paid) === 0 && (
                            <ActionButton
                              variant="ghost"
                              size="xs"
                              confirmText="Void bill?"
                              action={voidEntry.bind(null, vendor.id, b.journal_entry_id, `Void bill ${b.bill_no}`)}
                            >
                              Void
                            </ActionButton>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Payments</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {payments.length === 0 ? (
            <p className="px-6 pb-6 text-sm text-muted-foreground">No payments yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Date</TableHead>
                  <TableHead>Paid from</TableHead>
                  <TableHead>Applied to</TableHead>
                  <TableHead className="hidden md:table-cell">Reference</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((p) => {
                  const voided = p.journal_entries?.status === "void"
                  return (
                    <TableRow key={p.id} className={voided ? "opacity-50" : ""}>
                      <TableCell className="pl-4">
                        {formatDate(p.payment_date)}
                        <div className="text-xs text-muted-foreground">JE-{p.journal_entries?.entry_no}</div>
                      </TableCell>
                      <TableCell>
                        {p.bank_accounts?.bank_name}{" "}
                        <span className="text-xs text-muted-foreground">•••• {p.bank_accounts?.account_number.slice(-4)}</span>
                      </TableCell>
                      <TableCell>{p.bill_id ? billNo.get(p.bill_id) : <span className="text-muted-foreground">On account</span>}</TableCell>
                      <TableCell className="hidden md:table-cell">{p.reference ?? "—"}</TableCell>
                      <TableCell className="text-right"><Money value={p.amount} /></TableCell>
                      <TableCell className="pr-4 text-right">
                        {voided ? (
                          <Badge variant="outline">Void</Badge>
                        ) : (
                          writable && (
                            <ActionButton
                              variant="ghost"
                              size="xs"
                              confirmText="Void payment?"
                              action={voidEntry.bind(null, vendor.id, p.journal_entry_id, `Void payment ${p.reference ?? ""}`.trim())}
                            >
                              Void
                            </ActionButton>
                          )
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}
