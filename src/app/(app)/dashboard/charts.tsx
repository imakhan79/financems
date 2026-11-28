"use client"

import { Bar, BarChart, CartesianGrid, Legend, Line, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { formatCompact, formatMoney } from "@/lib/format"

export interface MonthPoint {
  month: string
  revenue: number
  expense: number
}

const monthLabel = (m: string) =>
  new Date(m + "T00:00:00Z").toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })

const tooltipStyle = {
  contentStyle: {
    background: "var(--popover)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    color: "var(--popover-foreground)",
    fontSize: 12,
  },
  labelStyle: { color: "var(--muted-foreground)", marginBottom: 4 },
}

const axis = { stroke: "var(--muted-foreground)", fontSize: 12, tickLine: false, axisLine: false } as const

export function RevenueExpenseChart({ data }: { data: MonthPoint[] }) {
  const rows = data.map((d) => ({ ...d, net: d.revenue - d.expense }))
  if (rows.every((r) => r.revenue === 0 && r.expense === 0)) {
    return (
      <div className="flex h-72 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-center">
        <p className="text-sm font-medium">No activity in the last 12 months</p>
        <p className="max-w-xs text-xs text-muted-foreground">Post a payment or receipt voucher, or issue an invoice, and the monthly trend appears here.</p>
      </div>
    )
  }
  return (
    <div className="h-72 w-full" role="img" aria-label="Monthly revenue and expenses for the last 12 months">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="month" tickFormatter={monthLabel} {...axis} />
          <YAxis tickFormatter={(v) => formatCompact(v)} width={48} {...axis} />
          <Tooltip
            {...tooltipStyle}
            cursor={{ fill: "var(--muted)", opacity: 0.6 }}
            labelFormatter={(l) => monthLabel(String(l))}
            formatter={(v, name) => [formatMoney(Number(v)), String(name)]}
          />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
          <Bar dataKey="revenue" name="Revenue" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Bar dataKey="expense" name="Expenses" fill="var(--chart-2)" radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Line dataKey="net" name="Net" stroke="var(--chart-3)" strokeWidth={2} dot={false} type="monotone" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ExpenseBreakdownChart({ data }: { data: { name: string; code: string; amount: number }[] }) {
  return (
    <div className="w-full" style={{ height: Math.max(160, data.length * 36) }} role="img" aria-label="Top expense accounts">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis type="number" tickFormatter={(v) => formatCompact(v)} {...axis} />
          <YAxis type="category" dataKey="name" width={110} {...axis} tick={{ fontSize: 12 }} />
          <Tooltip
            {...tooltipStyle}
            cursor={{ fill: "var(--muted)", opacity: 0.6 }}
            formatter={(v) => [formatMoney(Number(v)), "Spent"]}
          />
          <Bar dataKey="amount" fill="var(--chart-2)" radius={[0, 4, 4, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
