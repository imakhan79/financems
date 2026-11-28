import Link from "next/link"
import { Money } from "@/components/app/page-header"
import { InvoiceStatusBadge } from "@/components/app/vouchers/status"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, toNumber } from "@/lib/format"
import type { InvoiceRow } from "@/lib/types"

export function InvoiceTable({ rows, showTotals = false }: { rows: InvoiceRow[]; showTotals?: boolean }) {
  const today = new Date().toISOString().slice(0, 10)
  const live = rows.filter((r) => r.status === "issued")
  const t = (f: "total" | "amount_received" | "balance_due") => live.reduce((s, r) => s + toNumber(r[f]), 0)
  return (
    <Card className="overflow-hidden p-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Invoice</TableHead>
            <TableHead>Customer</TableHead>
            <TableHead className="hidden sm:table-cell">Date</TableHead>
            <TableHead>Due</TableHead>
            <TableHead className="hidden md:table-cell text-right">Days overdue</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead className="hidden lg:table-cell text-right">Received</TableHead>
            <TableHead className="text-right">Balance</TableHead>
            <TableHead className="pr-4 text-right">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const days = r.payment_status === "overdue" ? Math.floor((Date.parse(today) - Date.parse(r.due_date)) / 86400000) : null
            return (
              <TableRow key={r.id} className={r.status === "void" ? "opacity-50" : ""}>
                <TableCell className="pl-4">
                  <Link href={`/transactions/invoices/${r.id}`} className="font-mono text-xs font-medium hover:underline">
                    {r.invoice_no ?? "DRAFT"}
                  </Link>
                </TableCell>
                <TableCell>
                  <Link href={`/heads-of-accounts/customers/${r.customer_id}`} className="hover:underline">{r.customer_name}</Link>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap sm:table-cell">{formatDate(r.invoice_date)}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(r.due_date)}</TableCell>
                <TableCell className="hidden text-right md:table-cell">{days ?? ""}</TableCell>
                <TableCell className="text-right"><Money value={r.total} /></TableCell>
                <TableCell className="hidden text-right lg:table-cell"><Money value={r.amount_received} /></TableCell>
                <TableCell className="text-right font-medium"><Money value={r.balance_due} /></TableCell>
                <TableCell className="pr-4 text-right"><InvoiceStatusBadge status={r.payment_status} /></TableCell>
              </TableRow>
            )
          })}
        </TableBody>
        {showTotals && (
          <TableFooter>
            <TableRow>
              <TableCell colSpan={5} className="pl-4 font-medium">Issued invoices ({live.length})</TableCell>
              <TableCell className="text-right font-semibold"><Money value={t("total")} /></TableCell>
              <TableCell className="hidden text-right font-semibold lg:table-cell"><Money value={t("amount_received")} /></TableCell>
              <TableCell className="text-right font-semibold"><Money value={t("balance_due")} /></TableCell>
              <TableCell />
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </Card>
  )
}
