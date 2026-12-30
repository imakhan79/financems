"use client"

import { useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ActionButton } from "@/components/app/form-dialog"
import { Money } from "@/components/app/page-header"
import { formatDate, formatMoney, toNumber } from "@/lib/format"
import { cn } from "@/lib/utils"
import { reconcileItems, unreconcile } from "../actions"

export interface JournalItem {
  id: string
  voucher_id: string
  voucher_no: string
  voucher_date: string
  narration: string | null
  party: string | null
  debit: string
  credit: string
  reconciliation_id: string | null
  reconciliation_no: number | null
}

const cents = (v: string) => Math.round(toNumber(v) * 100)

export function JournalItems({
  items, error, total, page, pageSize, basePath, openOnly, reconcilable, isReceivable, writable,
}: {
  items: JournalItem[]
  error?: string
  total: number
  page: number
  pageSize: number
  basePath: string
  openOnly: boolean
  reconcilable: boolean
  isReceivable: boolean
  writable: boolean
}) {
  const [picked, setPicked] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const canMatch = reconcilable && writable
  const chosen = items.filter((i) => picked.includes(i.id) && !i.reconciliation_id)
  const diff = chosen.reduce((s, i) => s + cents(i.debit) - cents(i.credit), 0)
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const href = (p: number, o = openOnly) => `${basePath}?${new URLSearchParams({ ...(o ? { items: "open" } : {}), ...(p > 1 ? { page: String(p) } : {}) })}#items`

  return (
    <section id="items" className="mb-6 scroll-mt-16">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">Journal items</h2>
        {reconcilable && (
          <div className="ml-auto inline-flex rounded-lg border p-0.5 text-sm">
            {[{ o: false, label: "All" }, { o: true, label: "Unreconciled" }].map(({ o, label }) => (
              <Link key={label} href={href(1, o)} scroll={false} aria-current={openOnly === o} className={cn("rounded-md px-2.5 py-0.5", openOnly === o ? "bg-primary text-primary-foreground" : "hover:bg-accent")}>{label}</Link>
            ))}
          </div>
        )}
      </div>
      {isReceivable && canMatch && (
        <p className="mb-2 text-sm text-muted-foreground">Matching here only pairs entries. To mark an invoice as paid, apply the receipt to the invoice.</p>
      )}
      {error && <p role="alert" className="mb-2 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              {canMatch && <TableHead className="w-8 pl-4"><span className="sr-only">Select</span></TableHead>}
              <TableHead className={canMatch ? "" : "pl-4"}>Date</TableHead>
              <TableHead>Voucher</TableHead>
              <TableHead className="hidden md:table-cell">Party</TableHead>
              <TableHead className="hidden sm:table-cell">Narration</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className={cn("text-right", !reconcilable && "pr-4")}>Credit</TableHead>
              {reconcilable && <TableHead className="pr-4">Match</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((i) => (
              <TableRow key={i.id}>
                {canMatch && (
                  <TableCell className="pl-4">
                    {!i.reconciliation_id && (
                      <input
                        type="checkbox" className="size-4 accent-primary align-middle" aria-label={`Select ${i.voucher_no}, ${formatMoney(toNumber(i.debit) || toNumber(i.credit))}`}
                        checked={picked.includes(i.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, i.id] : p.filter((x) => x !== i.id)))}
                      />
                    )}
                  </TableCell>
                )}
                <TableCell className={cn("whitespace-nowrap", !canMatch && "pl-4")}>{formatDate(i.voucher_date)}</TableCell>
                <TableCell><Link href={`/transactions/vouchers/${i.voucher_id}`} className="font-mono text-xs hover:underline">{i.voucher_no}</Link></TableCell>
                <TableCell className="hidden md:table-cell">{i.party}</TableCell>
                <TableCell className="hidden max-w-72 truncate sm:table-cell">{i.narration}</TableCell>
                <TableCell className="text-right">{toNumber(i.debit) ? <Money value={i.debit} /> : ""}</TableCell>
                <TableCell className={cn("text-right", !reconcilable && "pr-4")}>{toNumber(i.credit) ? <Money value={i.credit} /> : ""}</TableCell>
                {reconcilable && (
                  <TableCell className="pr-4">
                    {i.reconciliation_id && (writable ? (
                      <ActionButton size="xs" variant="outline" confirmText="Undo match?" aria-label={`Match A${i.reconciliation_no}, undo`} action={() => unreconcile(i.reconciliation_id!)}>A{i.reconciliation_no}</ActionButton>
                    ) : <span className="text-xs">A{i.reconciliation_no}</span>)}
                  </TableCell>
                )}
              </TableRow>
            ))}
            {!items.length && <TableRow><TableCell colSpan={8} className="py-6 text-center text-muted-foreground">{openOnly ? "Everything is reconciled." : "No journal items yet."}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {pages > 1 && (
          <div className="flex items-center justify-end gap-2 border-t px-4 py-2 text-sm">
            <span className="mr-auto text-muted-foreground">Page {page} of {pages}</span>
            {page > 1 && <Link href={href(page - 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>Previous</Link>}
            {page < pages && <Link href={href(page + 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>Next</Link>}
          </div>
        )}
      </Card>
      {chosen.length > 0 && (
        <div className="sticky bottom-0 z-20 mt-3 flex flex-wrap items-center gap-3 rounded-lg border bg-background/95 px-4 py-3 text-sm backdrop-blur">
          <span className="font-medium">{chosen.length} selected</span>
          <span className="text-muted-foreground" aria-live="polite">{diff === 0 ? "Debits equal credits" : `Difference ${formatMoney(Math.abs(diff) / 100)} ${diff > 0 ? "Dr" : "Cr"}`}</span>
          <Button
            className="ml-auto" disabled={pending || chosen.length < 2 || diff !== 0}
            onClick={async () => {
              setPending(true)
              const res = await reconcileItems(chosen.map((i) => i.id))
              setPending(false)
              if (res.error) toast.error(res.error)
              else { toast.success(res.message); setPicked([]) }
            }}
          >
            {pending ? "Reconciling…" : "Reconcile"}
          </Button>
        </div>
      )}
    </section>
  )
}
