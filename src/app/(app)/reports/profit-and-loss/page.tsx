import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { requireProfile } from "@/lib/auth"
import { ReportShell, FilterField, filterInput, dateParam, fiscalYearStart } from "@/components/app/reports/report-shell"
import { Card, CardContent } from "@/components/ui/card"
import { formatDate, formatMoney, todayISO, toNumber } from "@/lib/format"

export const metadata: Metadata = { title: "Profit & Loss" }

interface Row {
  section: "revenue" | "cost_of_sales" | "operating_expense"
  group_name: string | null
  account_id: string
  code: string
  name: string
  amount: string
}

function Section({ title, rows, total, from, to }: { title: string; rows: Row[]; total: number; from: string; to: string }) {
  const groups = [...new Set(rows.map((r) => r.group_name ?? "Other"))]
  return (
    <div className="grid gap-1">
      <div className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      {rows.length === 0 && <div className="py-1 text-sm text-muted-foreground">None</div>}
      {groups.map((g) => (
        <div key={g} className="grid gap-0.5">
          {groups.length > 1 && <div className="mt-1 text-xs font-medium text-muted-foreground">{g}</div>}
          {rows.filter((r) => (r.group_name ?? "Other") === g).map((r) => (
            <div key={r.account_id} className="flex justify-between gap-4 py-0.5 text-sm">
              <Link href={`/reports/ledger?account=${r.account_id}&from=${from}&to=${to}`} className="hover:underline">
                <span className="mr-2 font-mono text-xs text-muted-foreground">{r.code}</span>{r.name}
              </Link>
              <span className="tabular-nums">{formatMoney(r.amount, { currency: false })}</span>
            </div>
          ))}
        </div>
      ))}
      <div className="flex justify-between border-t pt-1 text-sm font-semibold">
        <span>Total {title.toLowerCase()}</span>
        <span className="tabular-nums">{formatMoney(total, { currency: false })}</span>
      </div>
    </div>
  )
}

export default async function ProfitLossPage({ searchParams }: PageProps<"/reports/profit-and-loss">) {
  await requireProfile()
  const sp = await searchParams
  const today = todayISO()
  const from = dateParam(sp.from, await fiscalYearStart(today))
  const to = dateParam(sp.to, today)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("report_profit_and_loss", { p_from: from, p_to: to })
  const rows = (data ?? []) as Row[]
  const of = (s: Row["section"]) => rows.filter((r) => r.section === s)
  const sum = (rs: Row[]) => rs.reduce((t, r) => t + toNumber(r.amount), 0)
  const revenue = sum(of("revenue"))
  const cos = sum(of("cost_of_sales"))
  const opex = sum(of("operating_expense"))
  const gross = revenue - cos
  const net = gross - opex

  return (
    <ReportShell
      title="Profit & Loss"
      subtitle={`Income vs expenses, ${formatDate(from)} – ${formatDate(to)}.`}
      filters={
        <>
          <FilterField label="From"><input type="date" name="from" defaultValue={from} className={filterInput} /></FilterField>
          <FilterField label="To"><input type="date" name="to" defaultValue={to} className={filterInput} /></FilterField>
        </>
      }
    >
      {error && <p className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {[
          ["Net revenue", revenue],
          ["Total expenses", cos + opex],
          [net >= 0 ? "Net profit" : "Net loss", net],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-xl border bg-card px-4 py-3">
            <div className="text-xs text-muted-foreground">{l}</div>
            <div className={`text-xl font-semibold tabular-nums ${(v as number) < 0 ? "text-destructive" : ""}`}>{formatMoney(v as number)}</div>
          </div>
        ))}
      </div>
      <Card className="max-w-3xl">
        <CardContent className="grid gap-6 pt-6">
          <Section title="Revenue" rows={of("revenue")} total={revenue} from={from} to={to} />
          <Section title="Cost of sales" rows={of("cost_of_sales")} total={cos} from={from} to={to} />
          <div className="flex justify-between rounded-md bg-muted px-3 py-2 font-semibold">
            <span>Gross profit</span><span className="tabular-nums">{formatMoney(gross)}</span>
          </div>
          <Section title="Operating expenses" rows={of("operating_expense")} total={opex} from={from} to={to} />
          <div className={`flex justify-between rounded-md px-3 py-2 text-lg font-semibold ${net >= 0 ? "bg-positive/10 text-positive" : "bg-destructive/10 text-destructive"}`}>
            <span>{net >= 0 ? "Net profit" : "Net loss"}</span><span className="tabular-nums">{formatMoney(net)}</span>
          </div>
        </CardContent>
      </Card>
    </ReportShell>
  )
}
