import { Badge } from "@/components/ui/badge"
import type { PaymentStatus } from "@/lib/types"

const MAP: Record<PaymentStatus, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  draft: { label: "Draft", variant: "outline" },
  pending: { label: "Pending", variant: "secondary" },
  partially_paid: { label: "Part-paid", variant: "default" },
  overdue: { label: "Overdue", variant: "destructive" },
  paid: { label: "Paid", variant: "outline" },
  void: { label: "Void", variant: "outline" },
}

export function InvoiceStatusBadge({ status }: { status: PaymentStatus }) {
  const s = MAP[status]
  return (
    <Badge variant={s.variant} className={status === "paid" ? "border-positive/40 text-positive" : status === "void" ? "line-through" : ""}>
      {s.label}
    </Badge>
  )
}
