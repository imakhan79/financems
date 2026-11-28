import type { Metadata } from "next"
import Link from "next/link"
import { Pencil, Plus } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { Money, PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Field, FieldRow, NativeSelect } from "@/components/app/form-fields"
import { Stat } from "@/components/app/party/party-list"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatMoney, toNumber } from "@/lib/format"
import { EXPENSE_CATEGORIES, type ExpenseCategory } from "@/lib/types"
import { createExpenseHead, updateExpenseHead } from "./actions"

export const metadata: Metadata = { title: "Expense Heads" }

interface Head {
  id: string
  account_id: string
  code: string
  name: string
  is_active: boolean
  category: ExpenseCategory
  monthly_budget: string | null
  description: string | null
  spent_this_month: string
  spent_fytd: string
}

function HeadFields({ head }: { head?: Head }) {
  return (
    <>
      <Field label="Expense head" htmlFor="name">
        <Input id="name" name="name" defaultValue={head?.name} required placeholder="e.g. Internet & Telephone" />
      </Field>
      <FieldRow>
        <Field label="Category" htmlFor="category" hint={head ? undefined : "Decides the account code range and P&L grouping."}>
          <NativeSelect id="category" name="category" defaultValue={head?.category ?? "administrative"}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Monthly budget" htmlFor="monthly_budget" hint="Optional">
          <Input id="monthly_budget" name="monthly_budget" type="number" min={0} step="0.01" defaultValue={head?.monthly_budget ?? ""} />
        </Field>
      </FieldRow>
      <Field label="Description" htmlFor="description">
        <Textarea id="description" name="description" rows={2} defaultValue={head?.description ?? ""} />
      </Field>
      {head && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="is_active" defaultChecked={head.is_active} className="size-4 accent-primary" />
          Active
        </label>
      )}
    </>
  )
}

export default async function ExpenseHeadsPage() {
  const profile = await requireProfile()
  const writable = canWrite(profile.role)
  const supabase = await createClient()
  const { data, error } = await supabase.from("expense_head_summary").select("*").order("code")
  const heads = (data ?? []) as Head[]
  const month = heads.reduce((s, h) => s + toNumber(h.spent_this_month), 0)
  const fytd = heads.reduce((s, h) => s + toNumber(h.spent_fytd), 0)
  const budget = heads.reduce((s, h) => s + toNumber(h.monthly_budget), 0)

  return (
    <>
      <PageHeader
        title="Expense Heads"
        description="Operational expense categories. Each head is a ledger account, so vouchers charged to it roll up here."
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Expense Heads" }]}
        actions={
          writable && (
            <FormDialog
              title="New expense head"
              action={createExpenseHead}
              submitLabel="Create"
              trigger={
                <Button>
                  <Plus /> New expense head
                </Button>
              }
            >
              <HeadFields />
            </FormDialog>
          )
        }
      />
      {error && <p className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Spent this month" value={formatMoney(month)} tone={budget > 0 && month > budget ? "bad" : undefined} />
        <Stat label="Monthly budget (all heads)" value={budget ? formatMoney(budget) : "—"} />
        <Stat label="Spent this fiscal year" value={formatMoney(fytd)} />
      </div>
      {EXPENSE_CATEGORIES.map((cat) => {
        const rows = heads.filter((h) => h.category === cat.value)
        if (!rows.length) return null
        return (
          <section key={cat.value} className="mb-6">
            <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{cat.label}</h2>
            <Card className="overflow-hidden p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-20 pl-4">Code</TableHead>
                    <TableHead>Head</TableHead>
                    <TableHead className="text-right">This month</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Budget</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Fiscal YTD</TableHead>
                    <TableHead className="w-12 pr-4" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((h) => {
                    const over = h.monthly_budget && toNumber(h.spent_this_month) > toNumber(h.monthly_budget)
                    const pct = h.monthly_budget ? Math.min(100, (toNumber(h.spent_this_month) / Math.max(1, toNumber(h.monthly_budget))) * 100) : null
                    return (
                      <TableRow key={h.id} className={h.is_active ? "" : "opacity-60"}>
                        <TableCell className="pl-4 font-mono text-xs">{h.code}</TableCell>
                        <TableCell>
                          <Link href={`/reports/ledger?account=${h.account_id}`} className="font-medium hover:underline">
                            {h.name}
                          </Link>
                          {pct !== null && (
                            <div className="mt-1 h-1.5 w-40 overflow-hidden rounded-full bg-muted">
                              <div className={`h-full ${over ? "bg-destructive" : "bg-chart-1"}`} style={{ width: `${pct}%` }} />
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right"><Money value={h.spent_this_month} className={over ? "text-destructive" : ""} /></TableCell>
                        <TableCell className="hidden text-right sm:table-cell">{h.monthly_budget ? <Money value={h.monthly_budget} /> : "—"}</TableCell>
                        <TableCell className="hidden text-right md:table-cell"><Money value={h.spent_fytd} /></TableCell>
                        <TableCell className="pr-4">
                          {writable && (
                            <FormDialog
                              title={`Edit ${h.name}`}
                              action={updateExpenseHead.bind(null, h.id, h.account_id)}
                              trigger={
                                <Button variant="ghost" size="icon-sm" aria-label={`Edit ${h.name}`}>
                                  <Pencil />
                                </Button>
                              }
                            >
                              <HeadFields head={h} />
                            </FormDialog>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </Card>
          </section>
        )
      })}
    </>
  )
}
