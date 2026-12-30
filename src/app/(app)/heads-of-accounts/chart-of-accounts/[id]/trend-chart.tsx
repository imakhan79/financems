"use client"

import { Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatCompact, formatMoney } from "@/lib/format"

interface Point { month: string; current: number; previous: number }
const monthLabel = (m: string) => new Date(m + "T00:00:00Z").toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })
const axis = { stroke: "var(--muted-foreground)", fontSize: 12, tickLine: false, axisLine: false } as const

/** Last 12 months against the 12 before: monthly bars for income and expenses, a balance line for the rest. */
export function TrendChart({ data, isFlow, budget, name }: { data: Point[]; isFlow: boolean; budget: number | null; name: string }) {
  if (data.every((d) => d.current === 0 && d.previous === 0)) return null
  const title = isFlow ? "Monthly movement" : "Month-end balance"
  // An empty prior year adds a flat line at zero and nothing else, so leave it out.
  const hasPrevious = data.some((d) => d.previous !== 0)
  return (
    <Card className="mb-6">
      <CardHeader><CardTitle className="text-base">{title}, last 12 months</CardTitle></CardHeader>
      <CardContent>
        <div className="h-64 w-full" role="img" aria-label={`${title} of ${name} for the last 12 months; figures are in the table below`}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="month" tickFormatter={monthLabel} {...axis} />
              <YAxis tickFormatter={(v) => formatCompact(v)} width={52} {...axis} />
              <Tooltip
                contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--popover-foreground)", fontSize: 12 }}
                itemStyle={{ color: "var(--popover-foreground)" }}
                labelStyle={{ color: "var(--muted-foreground)", marginBottom: 4 }}
                cursor={isFlow ? { fill: "var(--muted)", opacity: 0.6 } : { stroke: "var(--border)" }}
                labelFormatter={(l) => monthLabel(String(l))}
                formatter={(v, n) => [formatMoney(Number(v)), String(n)]}
              />
              {hasPrevious && <Legend iconSize={10} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} formatter={(v) => <span className="text-foreground">{v}</span>} />}
              <ReferenceLine y={0} stroke="var(--border)" />
              {isFlow
                ? <Bar dataKey="current" name="Last 12 months" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={24} />
                : <Line dataKey="current" name="Last 12 months" stroke="var(--chart-1)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} type="linear" />}
              {hasPrevious && <Line dataKey="previous" name="12 months before" stroke="var(--muted-foreground)" strokeWidth={2} strokeDasharray="4 4" dot={false} activeDot={{ r: 4 }} type="linear" />}
              {isFlow && budget !== null && (
                <ReferenceLine y={budget} ifOverflow="extendDomain" stroke="var(--foreground)" strokeWidth={1} label={{ value: `Budget ${formatCompact(budget)}`, position: "insideTopRight", fontSize: 12, fill: "var(--foreground)" }} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Show figures</summary>
          <table className="mt-2 w-full max-w-lg tabular-nums">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 font-medium">Month</th><th className="py-1 text-right font-medium">Last 12 months</th><th className="py-1 text-right font-medium">12 months before</th></tr></thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.month} className="border-b last:border-0"><td className="py-1">{monthLabel(d.month)}</td><td className="py-1 text-right">{formatMoney(d.current, { currency: false })}</td><td className="py-1 text-right">{formatMoney(d.previous, { currency: false })}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      </CardContent>
    </Card>
  )
}
