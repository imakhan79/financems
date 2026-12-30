"use client"

import { useState, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/app/form-fields"
import { formatDate } from "@/lib/format"
import { COMPARES, PERIODS, type CompareKey, type PeriodKey, type Range } from "@/lib/periods"

/** Chooses the period behind the balances. Kept in the URL so a view can be bookmarked or shared. */
export function PeriodBar({ periodKey, compareKey, period, compare, today }: { periodKey: PeriodKey; compareKey: CompareKey; period: Range | null; compare: Range | null; today: string }) {
  const router = useRouter()
  const path = usePathname()
  const [pending, start] = useTransition()
  const [custom, setCustom] = useState(periodKey === "custom")
  const [from, setFrom] = useState(period?.from ?? `${today.slice(0, 8)}01`)
  const [to, setTo] = useState(period?.to ?? today)
  const go = (p: PeriodKey, c: CompareKey) => {
    const q = new URLSearchParams()
    if (p !== "all") q.set("period", p)
    if (p === "custom") { q.set("from", from); q.set("to", to) }
    if (p !== "all" && c !== "none") q.set("compare", c)
    start(() => router.replace(q.size ? `${path}?${q}` : path, { scroll: false }))
  }
  const range = (r: Range) => `${formatDate(r.from)} – ${formatDate(r.to)}`

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 text-sm" aria-busy={pending}>
      <div className="w-52">
        <NativeSelect
          aria-label="Period" value={custom ? "custom" : periodKey}
          onChange={(e) => { const v = e.target.value as PeriodKey; setCustom(v === "custom"); if (v !== "custom") go(v, compareKey) }}
        >
          {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </NativeSelect>
      </div>
      {custom && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); go("custom", compareKey) }}>
          <Input type="date" aria-label="From" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-36" required />
          <Input type="date" aria-label="To" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-36" required />
          <Button type="submit" variant="outline">Apply</Button>
        </form>
      )}
      {period && (
        <div className="w-52">
          <NativeSelect aria-label="Compare with" value={compareKey} onChange={(e) => go(periodKey, e.target.value as CompareKey)}>
            {COMPARES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </NativeSelect>
        </div>
      )}
      <p className="text-muted-foreground" aria-live="polite">
        {pending ? "Updating…" : period
          ? `${range(period)}${compare ? `, compared with ${range(compare)}` : ""}. Income and expenses show the period's movement; other accounts show the closing balance.`
          : "Pick a period to see balances for those dates and compare them."}
      </p>
    </div>
  )
}
