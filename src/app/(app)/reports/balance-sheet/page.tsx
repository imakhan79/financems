import type { Metadata } from "next"
import Link from "next/link"
import { CheckCircle2, AlertTriangle } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { requireProfile } from "@/lib/auth"
import { ReportShell, FilterField, filterInput, dateParam } from "@/components/app/reports/report-shell"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDate, formatMoney, todayISO, toNumber } from "@/lib/format"

export const metadata: Metadata = { title: "Balance Sheet" }

interface Row {
  section: "asset" | "liability" | "equity"
  group_name: string | null
  account_id: string | null
  code: string | null
  name: string
  amount: string
}

function Block({ title, rows, asOf }: { title: string; rows: Row[]; asOf: string }) {
  const groups = [...new Set(rows.map((r) => r.group_name ?? title))]
  const total = rows.reduce((s, r) => s + toNumber(r.amount), 0)
  return (
    <div className="grid gap-2">
      <div className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      {groups.map((g) => {
        const rs = rows.filter((r) => (r.group_name ?? title) === g)
        return (
          <div key={g} className="grid gap-0.5">
            <div className="text-xs font-medium text-muted-foreground">{g}</div>
            {rs.map((r, i) => (
              <div key={r.account_id ?? `${r.name}-${i}`} className="flex justify-between gap-4 py-0.5 text-sm">
                {r.account_id ? (
                  <Link className="hover:underline" href={`/reports/ledger?account=${r.account_id}&from=1900-01-01&to=${asOf}`}>
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{r.code}</span>{r.name}
                  </Link>
                ) : (
                  <span className="italic">{r.name}</span>
                )}
                <span className="tabular-nums">{formatMoney(r.amount, { currency: false })}</span>
              </div>
            ))}
          </div>
        )
      })}
      <div className="flex justify-between border-t pt-1 text-sm font-semibold">
        <span>Total {title.toLowerCase()}</span>
        <span className="tabular-nums">{formatMoney(total, { currency: false })}</span>
      </div>
    </div>
  )
}

export default async function BalanceSheetPage({ searchParams }: PageProps<"/reports/balance-sheet">) {
  await requireProfile()
  const sp = await searchParams
  const asOf = dateParam(sp.as_of, todayISO())
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("report_balance_sheet", { p_as_of: asOf })
  const rows = ((data ?? []) as Row[]).filter((r) => r.account_id || toNumber(r.amount) !== 0)
  const sum = (s: Row["section"]) => rows.filter((r) => r.section === s).reduce((t, r) => t + toNumber(r.amount), 0)
  const assets = sum("asset")
  const le = sum("liability") + sum("equity")
  const balanced = Math.round(assets * 100) === Math.round(le * 100)

  return (
    <ReportShell
      title="Balance Sheet"
      subtitle={`Statement of financial position as of ${formatDate(asOf)}.`}
      filters={<FilterField label="As of"><input type="date" name="as_of" defaultValue={asOf} className={filterInput} /></FilterField>}
    >
      {error && <p className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}
      <div className={`mb-4 flex items-center gap-2 rounded-lg px-4 py-2 text-sm ${balanced ? "bg-positive/10 text-positive" : "bg-destructive/10 text-destructive"}`}>
        {balanced ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
        {balanced ? "Assets equal liabilities plus equity." : `Difference of ${formatMoney(assets - le)}.`}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Assets</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            <Block title="Assets" rows={rows.filter((r) => r.section === "asset")} asOf={asOf} />
            <div className="flex justify-between rounded-md bg-muted px-3 py-2 font-semibold"><span>Total assets</span><span className="tabular-nums">{formatMoney(assets)}</span></div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Liabilities & equity</CardTitle></CardHeader>
          <CardContent className="grid gap-6">
            <Block title="Liabilities" rows={rows.filter((r) => r.section === "liability")} asOf={asOf} />
            <Block title="Equity" rows={rows.filter((r) => r.section === "equity")} asOf={asOf} />
            <div className="flex justify-between rounded-md bg-muted px-3 py-2 font-semibold"><span>Total liabilities & equity</span><span className="tabular-nums">{formatMoney(le)}</span></div>
          </CardContent>
        </Card>
      </div>
    </ReportShell>
  )
}
