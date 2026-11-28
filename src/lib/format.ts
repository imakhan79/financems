export const CURRENCY = process.env.NEXT_PUBLIC_CURRENCY ?? "PKR"

const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

export function toNumber(v: string | number | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/** 1234.5 -> "PKR 1,234.50"; negatives shown in accounting parentheses. */
export function formatMoney(v: string | number | null | undefined, opts: { currency?: string | false } = {}) {
  const n = toNumber(v)
  const cur = opts.currency === false ? "" : `${opts.currency ?? CURRENCY} `
  const body = money.format(Math.abs(n))
  return n < 0 ? `(${cur}${body})` : `${cur}${body}`
}

export function formatCompact(v: string | number) {
  return compact.format(toNumber(v))
}

export function formatDate(d: string | null | undefined) {
  if (!d) return "—"
  const [y, m, day] = d.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-GB", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
  })
}

export function todayISO() {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
