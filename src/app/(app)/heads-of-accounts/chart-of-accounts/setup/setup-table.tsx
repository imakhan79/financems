"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Plus, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { NativeSelect } from "@/components/app/form-fields"
import { formatMoney, toNumber } from "@/lib/format"
import type { AccountRow, DetailType } from "@/lib/types"
import { DetailTypeOptions, isManaged } from "../account-form"
import { saveSetup, type SetupInput } from "../actions"

interface Edit { code: string; name: string; detail_type: DetailType; debit: string; credit: string }
interface Row { key: string; account?: AccountRow; original?: Edit }

const cents = (v: string) => Math.round((Number(v) || 0) * 100)
const amountText = (v: string) => (toNumber(v) ? String(toNumber(v)) : "")
const toEdit = (a: AccountRow): Edit => ({ code: a.code, name: a.name, detail_type: a.detail_type, debit: amountText(a.opening_debit), credit: amountText(a.opening_credit) })
let n = 0

export function SetupTable({ accounts, defaultDate }: { accounts: AccountRow[]; defaultDate: string }) {
  const router = useRouter()
  const [date, setDate] = useState(defaultDate)
  const [added, setAdded] = useState<string[]>([])
  const [edits, setEdits] = useState<Record<string, Edit>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  const rows: Row[] = [...accounts.map((a) => ({ key: a.id, account: a, original: toEdit(a) })), ...added.map((key) => ({ key }))]
  const value = (r: Row): Edit => edits[r.key] ?? r.original!
  const dirty = (r: Row) => !r.original || (edits[r.key] && JSON.stringify(edits[r.key]) !== JSON.stringify(r.original))
  const change = (r: Row, patch: Partial<Edit>) => setEdits((e) => ({ ...e, [r.key]: { ...(e[r.key] ?? r.original!), ...patch } }))
  const changed = rows.filter(dirty)

  // What saving will add to Opening Balance Equity.
  const equityChange = changed.reduce((s, r) => {
    const v = value(r)
    return s + cents(v.credit) - cents(v.debit) - cents(r.original?.credit ?? "") + cents(r.original?.debit ?? "")
  }, 0)

  const save = async () => {
    const input: SetupInput = {
      date,
      rows: changed.map((r) => {
        const v = value(r)
        const opening = v.debit !== (r.original?.debit ?? "") || v.credit !== (r.original?.credit ?? "")
        return {
          ...(r.account ? { id: r.account.id } : {}),
          code: v.code, name: v.name, detail_type: v.detail_type,
          ...(opening ? { opening_debit: Number(v.debit) || 0, opening_credit: Number(v.credit) || 0 } : {}),
        }
      }),
    }
    setPending(true)
    setError(undefined)
    const res = await saveSetup(input)
    setPending(false)
    if (res.error) return setError(res.error)
    toast.success(res.message)
    setEdits({})
    setAdded([])
    router.refresh()
  }

  /** Why the opening balance is read-only here, if it is. */
  const openingLock = (r: Row, type: DetailType) =>
    type === "asset_receivable" ? "Set on each customer"
    : type === "liability_payable" ? "Set on each vendor"
    : r.account?.subtype === "bank" ? "Set in Bank Details"
    : r.account?.subtype === "opening_balance_equity" ? "Balancing account"
    : type === "off_balance" ? "Use a journal voucher"
    : null

  return (
    <div className="grid gap-4">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Opening entry date</span>
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" required />
        <span className="text-muted-foreground">Changed opening balances post as one opening voucher, balanced to Opening Balance Equity.</span>
      </label>
      <Card className="overflow-hidden p-0">
        <Table className="min-w-[52rem]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-28 pl-4">Code</TableHead>
              <TableHead>Account name</TableHead>
              <TableHead className="w-52">Type</TableHead>
              <TableHead className="w-36 text-right">Opening debit</TableHead>
              <TableHead className="w-36 text-right">Opening credit</TableHead>
              <TableHead className="w-10 pr-4"><span className="sr-only">Remove</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const v = value(r)
              const managed = Boolean(r.account && isManaged(r.account))
              const lock = openingLock(r, v.detail_type)
              const label = v.name || "new account"
              return (
                <TableRow key={r.key} className={dirty(r) ? "bg-accent/40" : undefined}>
                  <TableCell className="pl-4"><Input aria-label={`Code of ${label}`} inputMode="numeric" value={v.code} readOnly={managed} onChange={(e) => change(r, { code: e.target.value })} className="font-mono text-xs read-only:border-transparent" /></TableCell>
                  <TableCell><Input aria-label={`Name of ${label}`} value={v.name} maxLength={120} onChange={(e) => change(r, { name: e.target.value })} /></TableCell>
                  <TableCell>
                    <NativeSelect aria-label={`Type of ${label}`} value={v.detail_type} disabled={managed} onChange={(e) => change(r, { detail_type: e.target.value as DetailType })}>
                      <DetailTypeOptions only={managed ? undefined : (d) => d !== "equity_unaffected"} />
                    </NativeSelect>
                  </TableCell>
                  {lock ? (
                    <TableCell colSpan={2} className="text-right text-xs text-muted-foreground">
                      {toNumber(v.debit) || toNumber(v.credit) ? `${formatMoney(v.debit || v.credit, { currency: false })} ${toNumber(v.debit) ? "Dr" : "Cr"} · ` : ""}{lock}
                    </TableCell>
                  ) : (
                    <>
                      <TableCell><Input aria-label={`Opening debit of ${label}`} type="number" min={0} step="0.01" className="text-right" value={v.debit} onChange={(e) => change(r, { debit: e.target.value, credit: "" })} /></TableCell>
                      <TableCell><Input aria-label={`Opening credit of ${label}`} type="number" min={0} step="0.01" className="text-right" value={v.credit} onChange={(e) => change(r, { credit: e.target.value, debit: "" })} /></TableCell>
                    </>
                  )}
                  <TableCell className="pr-4">
                    {!r.account && <Button variant="ghost" size="icon-sm" aria-label={`Remove ${label}`} onClick={() => setAdded((a) => a.filter((k) => k !== r.key))}><X /></Button>}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        <div className="border-t p-3">
          <Button
            variant="ghost" size="sm"
            onClick={() => {
              const key = `new-${n++}`
              setEdits((e) => ({ ...e, [key]: { code: "", name: "", detail_type: "expense", debit: "", credit: "" } }))
              setAdded((a) => [...a, key])
            }}
          >
            <Plus /> Add an account
          </Button>
        </div>
      </Card>
      <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6 lg:-mx-8 lg:px-8">
        <div className="text-sm" aria-live="polite">
          {error ? <p role="alert" className="text-destructive">{error}</p> : (
            <p className="text-muted-foreground">
              {changed.length} change{changed.length === 1 ? "" : "s"}
              {equityChange !== 0 && ` · Opening Balance Equity ${equityChange > 0 ? "debited" : "credited"} ${formatMoney(Math.abs(equityChange) / 100)}`}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="lg" disabled={pending || !changed.length} onClick={() => { setEdits({}); setAdded([]); setError(undefined) }}>Discard</Button>
          <Button size="lg" disabled={pending || !changed.length} onClick={save}>{pending ? "Saving…" : "Save changes"}</Button>
        </div>
      </div>
    </div>
  )
}
