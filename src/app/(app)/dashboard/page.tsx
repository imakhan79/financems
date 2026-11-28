import type { Metadata } from "next"
import Link from "next/link"
import { ArrowDownRight, ArrowUpRight, Banknote, HandCoins, Receipt, Scale } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { PageHeader } from "@/components/app/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { CURRENCY, formatDate, formatMoney, toNumber } from "@/lib/format"
import type { AccountBalance, BankAccount, InvoiceRow } from "@/lib/types"
import { ExpenseBreakdownChart, RevenueExpenseChart, type MonthPoint } from "./charts"

export const metadata: Metadata = { title: "Dashboard" }

function last12Months(): string[] {
  const now = new Date()
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1))
    return d.toISOString().slice(0, 10)
  })
}

export default async function DashboardPage() {
  const supabase = await createClient()
  const yearAgo = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 11, 1)).toISOString().slice(0, 10)
  const [balancesRes, banksRes, billsRes, pnlRes, expRes] = await Promise.all([
    supabase.from("account_balances").select("*"),
    supabase.from("bank_accounts_view").select("id, bank_name, account_number, currency, balance, is_active"),
    supabase.from("invoice_register").select("*").in("payment_status", ["pending", "partially_paid", "overdue"]).order("due_date"),
    supabase.from("monthly_pnl").select("*"),
    supabase.rpc("report_profit_and_loss", { p_from: yearAgo, p_to: new Date().toISOString().slice(0, 10) }),
  ])
  const error = [balancesRes, banksRes, billsRes, pnlRes, expRes].find((r) => r.error)?.error

  const balances = (balancesRes.data ?? []) as AccountBalance[]
  const banks = (banksRes.data ?? []) as Pick<BankAccount, "id" | "bank_name" | "account_number" | "currency" | "balance" | "is_active">[]
  const bills = (billsRes.data ?? []) as InvoiceRow[]

  const sumWhere = (pred: (a: AccountBalance) => boolean) => balances.filter(pred).reduce((s, a) => s + toNumber(a.balance), 0)
  const cashOnHand = sumWhere((a) => a.subtype === "cash" || a.subtype === "bank")
  const receivables = sumWhere((a) => a.subtype === "accounts_receivable")
  const payables = sumWhere((a) => a.subtype === "accounts_payable")
  const pettyCash = sumWhere((a) => a.subtype === "cash")

  const pnlByMonth = new Map((pnlRes.data ?? []).map((r: { month: string; revenue: string; expense: string }) => [r.month.slice(0, 10), r]))
  const series: MonthPoint[] = last12Months().map((m) => {
    const r = pnlByMonth.get(m)
    return { month: m, revenue: toNumber(r?.revenue), expense: toNumber(r?.expense) }
  })
  const thisMonth = series[11]
  const prevMonth = series[10]
  const expenseChange = prevMonth.expense > 0 ? ((thisMonth.expense - prevMonth.expense) / prevMonth.expense) * 100 : null
  const net12 = series.reduce((s, p) => s + p.revenue - p.expense, 0)

  const today = new Date().toISOString().slice(0, 10)
  const openBills = bills.filter((b) => toNumber(b.balance_due) > 0)
  const overdue = openBills.filter((b) => b.due_date < today)
  const aging = [
    { label: "Current", min: -Infinity, max: 0 },
    { label: "1–30 days", min: 1, max: 30 },
    { label: "31–60 days", min: 31, max: 60 },
    { label: "61–90 days", min: 61, max: 90 },
    { label: "90+ days", min: 91, max: Infinity },
  ].map((b) => {
    const items = openBills.filter((bill) => {
      const days = Math.floor((Date.parse(today) - Date.parse(bill.due_date)) / 86400000)
      return days >= b.min && days <= b.max
    })
    return { ...b, count: items.length, amount: items.reduce((s, x) => s + toNumber(x.balance_due), 0) }
  })
  const agingMax = Math.max(1, ...aging.map((a) => a.amount))

  const expenseBreakdown = ((expRes.data ?? []) as { section: string; code: string; name: string; amount: string }[])
    .filter((e) => e.section !== "revenue")
    .sort((a, b) => toNumber(b.amount) - toNumber(a.amount))
    .map((e) => ({ name: e.name, code: e.code, amount: toNumber(e.amount) }))
    .filter((e) => e.amount > 0)
    .slice(0, 8)

  const activeBanks = banks.filter((b) => b.is_active).length
  return (
    <>
      <PageHeader title="Dashboard" description={`Financial position of ABC Enterprise · amounts in ${CURRENCY}`} />
      {error && (
        <p role="alert" className="mb-6 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Could not load all figures: {error.message}
        </p>
      )}

      <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title="Cash on hand"
          value={cashOnHand}
          icon={Banknote}
          footer={`${activeBanks} bank account${activeBanks === 1 ? "" : "s"} · ${formatMoney(pettyCash, { currency: false })} in cash`}
          href="/heads-of-accounts/banks"
        />
        <StatCard title="Accounts payable" value={payables} icon={HandCoins} footer="Owed by ABC Enterprise to vendors" href="/heads-of-accounts/vendors" />
        <StatCard
          title="Accounts receivable"
          value={receivables}
          icon={Receipt}
          footer={
            overdue.length > 0
              ? `${overdue.length} overdue invoice${overdue.length === 1 ? "" : "s"} · ${formatMoney(overdue.reduce((s, b) => s + toNumber(b.balance_due), 0), { currency: false })}`
              : `${openBills.length} open invoice${openBills.length === 1 ? "" : "s"}, none overdue`
          }
          tone={overdue.length > 0 ? "warn" : undefined}
          href="/heads-of-accounts/customers"
        />
        <StatCard
          title="Net income · 12 months"
          value={net12}
          icon={Scale}
          footer={
            expenseChange === null
              ? `Expenses this month ${formatMoney(thisMonth.expense, { currency: false })}`
              : `Expenses ${expenseChange >= 0 ? "up" : "down"} ${Math.abs(expenseChange).toFixed(1)}% vs last month`
          }
          trend={expenseChange === null ? undefined : expenseChange > 0 ? "up" : "down"}
        />
      </section>

      <section className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Revenue vs expenses</CardTitle>
            <CardDescription>Posted to the ledger, last 12 months</CardDescription>
          </CardHeader>
          <CardContent>
            <RevenueExpenseChart data={series} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Where money goes</CardTitle>
            <CardDescription>Top expense accounts, last 12 months</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            {expenseBreakdown.length ? (
              <ExpenseBreakdownChart data={expenseBreakdown} />
            ) : (
              <p className="flex flex-1 items-center justify-center py-16 text-center text-sm text-muted-foreground">No expenses posted yet.</p>
            )}
          </CardContent>
        </Card>
      </section>

      <section className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Receivables aging</CardTitle>
            <CardDescription>Open customer invoices by days past due</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            {aging.map((a) => (
              <div key={a.label} className="grid gap-1">
                <div className="flex justify-between text-sm">
                  <span>
                    {a.label} <span className="text-muted-foreground">· {a.count}</span>
                  </span>
                  <span className="tabular-nums">{formatMoney(a.amount, { currency: false })}</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className={a.min > 0 ? "h-full rounded-full bg-chart-4" : "h-full rounded-full bg-chart-1"}
                    style={{ width: `${(a.amount / agingMax) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Bank balances</CardTitle>
            <CardDescription>Current ledger balance per account</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            {banks.length ? (
              <ul className="divide-y">
                {banks.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{b.bank_name}</span>
                      <span className="text-xs text-muted-foreground">•••• {b.account_number.slice(-4)}</span>
                    </span>
                    <span className="tabular-nums">{formatMoney(b.balance, { currency: b.currency })}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex flex-1 items-center justify-center gap-1 py-8 text-center text-sm text-muted-foreground">
                No bank accounts yet.{" "}
                <Link className="underline underline-offset-4" href="/heads-of-accounts/banks">
                  Add one
                </Link>
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Invoices due next</CardTitle>
            <CardDescription>Oldest unpaid first</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            {openBills.length ? (
              <ul className="divide-y">
                {openBills.slice(0, 6).map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <Link href={`/transactions/invoices/${b.id}`} className="min-w-0 hover:underline">
                      <span className="block truncate font-medium">{b.customer_name}</span>
                      <span className="text-xs text-muted-foreground">
                        {b.invoice_no} · due {formatDate(b.due_date)}
                      </span>
                    </Link>
                    <span className="flex flex-col items-end gap-1">
                      <span className="tabular-nums">{formatMoney(b.balance_due, { currency: false })}</span>
                      {b.due_date < today && <Badge variant="destructive">Overdue</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex flex-1 items-center justify-center py-8 text-center text-sm text-muted-foreground">Nothing outstanding.</p>
            )}
          </CardContent>
        </Card>
      </section>
    </>
  )
}

function StatCard({
  title,
  value,
  icon: Icon,
  footer,
  href,
  tone,
  trend,
}: {
  title: string
  value: number
  icon: React.ComponentType<{ className?: string }>
  footer: string
  href?: string
  tone?: "warn"
  trend?: "up" | "down"
}) {
  const body = (
    <Card className={`h-full transition-[box-shadow,transform] duration-200 ${href ? "hover:-translate-y-0.5 hover:shadow-md" : ""}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardDescription className="font-medium text-foreground/80">{title}</CardDescription>
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <Icon className="size-[18px]" />
        </span>
      </CardHeader>
      <CardContent>
        <div className={`text-2xl font-semibold tabular-nums tracking-tight ${value < 0 ? "text-destructive" : ""}`}>
          {formatMoney(value)}
        </div>
        <p className={`mt-1 flex items-center gap-1 text-xs ${tone === "warn" ? "text-destructive" : "text-muted-foreground"}`}>
          {trend === "up" && <ArrowUpRight className="size-3.5" />}
          {trend === "down" && <ArrowDownRight className="size-3.5" />}
          {footer}
        </p>
      </CardContent>
    </Card>
  )
  return href ? (
    <Link href={href} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {body}
    </Link>
  ) : (
    body
  )
}
