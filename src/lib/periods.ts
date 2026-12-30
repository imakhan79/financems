/** Reporting periods as plain YYYY-MM-DD strings, calculated in UTC so no time zone can shift a day. */
export const PERIODS = [
  { value: "all", label: "All time" },
  { value: "month", label: "This month to date" },
  { value: "last-month", label: "Last month" },
  { value: "quarter", label: "This quarter to date" },
  { value: "year", label: "This fiscal year to date" },
  { value: "last-year", label: "Last fiscal year" },
  { value: "custom", label: "Custom dates" },
] as const
export type PeriodKey = (typeof PERIODS)[number]["value"]
export const COMPARES = [
  { value: "none", label: "No comparison" },
  { value: "previous", label: "Previous period" },
  { value: "last-year", label: "Same period last year" },
] as const
export type CompareKey = (typeof COMPARES)[number]["value"]
export interface Range { from: string; to: string }

const DAY = 86_400_000
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
const split = (s: string) => { const [y, m, d] = s.split("-").map(Number); return [y, m - 1, d] as const }
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
export const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && iso(...split(s)) === s

/** Moves a date back by whole months; month-ends stay month-ends and short months are clamped. */
export function monthsBack(date: string, n: number) {
  const [y, m, d] = split(date)
  const first = new Date(Date.UTC(y, m - n, 1))
  const end = lastDay(first.getUTCFullYear(), first.getUTCMonth())
  return iso(first.getUTCFullYear(), first.getUTCMonth(), d === lastDay(y, m) ? end : Math.min(d, end))
}

/** null means all time. fiscalStart is the first month of the fiscal year, 1–12. */
export function periodRange(key: PeriodKey, today: string, fiscalStart: number, custom?: { from?: unknown; to?: unknown }): Range | null {
  const [y, m] = split(today)
  const sinceFiscal = (m - (fiscalStart - 1) + 12) % 12
  switch (key) {
    case "month": return { from: iso(y, m, 1), to: today }
    case "last-month": return { from: iso(y, m - 1, 1), to: iso(y, m, 0) }
    case "quarter": return { from: iso(y, m - (sinceFiscal % 3), 1), to: today }
    case "year": return { from: iso(y, m - sinceFiscal, 1), to: today }
    case "last-year": return { from: iso(y, m - sinceFiscal - 12, 1), to: iso(y, m - sinceFiscal, 0) }
    case "custom": return isDate(custom?.from) && isDate(custom?.to) && custom.from <= custom.to ? { from: custom.from, to: custom.to } : null
    default: return null
  }
}

export function compareRange(key: CompareKey, period: PeriodKey, r: Range | null): Range | null {
  if (!r || key === "none") return null
  if (key === "last-year") return { from: monthsBack(r.from, 12), to: monthsBack(r.to, 12) }
  const [fy, fm, fd] = split(r.from)
  const [ty, tm, td] = split(r.to)
  if (period === "custom" && fd === 1 && td === lastDay(ty, tm)) {
    // Whole months compare with the same number of whole months before.
    const n = (ty - fy) * 12 + tm - fm + 1
    return { from: iso(fy, fm - n, 1), to: iso(fy, fm, 0) }
  }
  if (period === "custom") {
    // Same number of days, ending the day before the period starts.
    const start = Date.parse(r.from)
    return { from: new Date(2 * start - Date.parse(r.to) - DAY).toISOString().slice(0, 10), to: new Date(start - DAY).toISOString().slice(0, 10) }
  }
  const back = period === "quarter" ? 3 : period === "year" || period === "last-year" ? 12 : 1
  return { from: monthsBack(r.from, back), to: monthsBack(r.to, back) }
}

/** First day of each of the n months ending with `to`'s month, oldest first. */
export function monthStarts(to: string, n: number) {
  const [y, m] = split(to)
  return Array.from({ length: n }, (_, i) => iso(y, m - (n - 1 - i), 1))
}
