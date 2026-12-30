import { formatCompact } from "@/lib/format"

const W = 88
const H = 26

/** Small 12-month line; the account page has the full chart with axes. */
export function Sparkline({ points, label }: { points: number[]; label: string }) {
  if (points.length < 2 || points.every((p) => p === 0)) return <span className="text-xs text-muted-foreground">No activity</span>
  const min = Math.min(...points)
  const max = Math.max(...points)
  const x = (i: number) => 3 + (i / (points.length - 1)) * (W - 6)
  const y = (v: number) => (max === min ? H / 2 : 3 + (1 - (v - min) / (max - min)) * (H - 6))
  const last = points.length - 1
  const text = `${label}, last 12 months: from ${formatCompact(points[0])} to ${formatCompact(points[last])}, low ${formatCompact(min)}, high ${formatCompact(max)}`
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={text} className="block">
      <title>{text}</title>
      <polyline points={points.map((p, i) => `${x(i)},${y(p)}`).join(" ")} fill="none" stroke="var(--chart-1)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(last)} cy={y(points[last])} r={2.5} fill="var(--chart-1)" />
    </svg>
  )
}
