import { Badge } from "@/components/ui/badge"
import { formatMoney, toNumber } from "@/lib/format"
import type { BankPosition } from "@/lib/types"

export const maskAccount = (n: string) => (n.length <= 4 ? n : `•••• ${n.slice(-4)}`)

/** What needs attention on an account, worst first. */
export function bankWarnings(b: BankPosition): string[] {
  if (b.closed_on) return []
  const out: string[] = []
  const cur = { currency: b.currency }
  if (toNumber(b.available) < 0)
    out.push(toNumber(b.overdraft_limit) ? `Over the overdraft limit by ${formatMoney(-toNumber(b.available), cur)}` : `Overdrawn by ${formatMoney(-toNumber(b.balance), cur)}`)
  else if (toNumber(b.balance) < toNumber(b.minimum_balance)) out.push(`Below the minimum balance of ${formatMoney(b.minimum_balance, cur)}`)
  if (b.unmatched_lines) out.push(`${b.unmatched_lines} statement ${b.unmatched_lines === 1 ? "line" : "lines"} to match`)
  return out
}

export function BankStatus({ bank }: { bank: BankPosition }) {
  if (bank.closed_on) return <Badge variant="outline">Closed</Badge>
  return bank.is_active ? <Badge variant="secondary">Active</Badge> : <Badge variant="outline">Blocked</Badge>
}
