"use client"

import { useActionState, useMemo, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, NativeSelect } from "@/components/app/form-fields"
import { formatDate, formatMoney, todayISO } from "@/lib/format"
import { INSTRUMENTS, type VoucherType } from "@/lib/types"
import type { AccountOption, CashBankOption, PartyOption } from "@/lib/lookups"
import { cn } from "@/lib/utils"
import { postVoucher } from "./actions"

export interface OpenInvoice {
  id: string
  invoice_no: string
  customer_id: string
  due_date: string
  balance_due: string
}

type Mode = "payment" | "receipt" | "journal"
interface Line {
  key: number
  account_id: string
  entity_id: string
  debit: string
  credit: string
  narration: string
}

const cents = (v: string) => Math.round((Number(v) || 0) * 100)
let lineKey = 1
const blank = (over: Partial<Line> = {}): Line => ({ key: lineKey++, account_id: "", entity_id: "", debit: "", credit: "", narration: "", ...over })

export function VoucherForm({
  mode,
  accounts,
  parties,
  cashBank,
  openInvoices = [],
  defaultPartyId,
  defaultInvoiceId,
}: {
  mode: Mode
  accounts: AccountOption[]
  parties: PartyOption[]
  cashBank: CashBankOption[]
  openInvoices?: OpenInvoice[]
  defaultPartyId?: string
  /** Receipt against one invoice: pre-fills the amount and applies it to that invoice. */
  defaultInvoiceId?: string
}) {
  const [state, action, pending] = useActionState(postVoucher, {})
  const [channel, setChannel] = useState<"bank" | "cash">(cashBank.some((c) => c.kind === "bank") ? "bank" : "cash")
  const channelAccounts = cashBank.filter((c) => c.kind === channel)
  const [cashBankId, setCashBankId] = useState(channelAccounts[0]?.id ?? "")
  const [date, setDate] = useState(todayISO())
  const [partyId, setPartyId] = useState(defaultPartyId ?? "")
  const [narration, setNarration] = useState("")
  const [instrument, setInstrument] = useState({ type: "", no: "", date: "" })
  // Offer the next cheque from the book, but never replace a number the user typed.
  const chequeFor = (bankId: string) => (mode === "payment" ? (cashBank.find((c) => c.id === bankId)?.nextCheque ?? "") : "")
  const pickInstrument = (type: string, bankId: string) =>
    setInstrument((cur) => {
      const suggested = cur.no === "" || cashBank.some((c) => c.nextCheque === cur.no)
      return { ...cur, type, no: suggested ? (type === "cheque" ? chequeFor(bankId) : "") : cur.no }
    })
  const party = parties.find((p) => p.id === partyId)
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const ap = accounts.find((a) => a.subtype === "accounts_payable")
  const ar = accounts.find((a) => a.subtype === "accounts_receivable")

  const initialLines = (): Line[] => {
    const p = parties.find((x) => x.id === defaultPartyId)
    if (mode === "payment" && p?.entity_type === "vendor" && ap) return [blank({ account_id: ap.id })]
    const inv = openInvoices.find((i) => i.id === defaultInvoiceId && i.customer_id === p?.id)
    if (mode === "receipt" && p?.entity_type === "customer" && ar) return [blank({ account_id: ar.id, credit: inv ? String(Number(inv.balance_due)) : "" })]
    return mode === "journal" ? [blank(), blank()] : [blank()]
  }
  const [lines, setLines] = useState<Line[]>(initialLines)
  const [alloc, setAlloc] = useState<Record<string, string>>(() => {
    const inv = openInvoices.find((i) => i.id === defaultInvoiceId && i.customer_id === defaultPartyId)
    return inv ? { [inv.id]: String(Number(inv.balance_due)) } : {}
  })

  const onParty = (id: string) => {
    setPartyId(id)
    setAlloc({})
    const p = parties.find((x) => x.id === id)
    const ctrl = mode === "payment" && p?.entity_type === "vendor" ? ap : mode === "receipt" && p?.entity_type === "customer" ? ar : undefined
    if (ctrl && lines.length === 1 && !lines[0].account_id) setLines([{ ...lines[0], account_id: ctrl.id }])
  }
  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const dr = lines.reduce((s, l) => s + cents(l.debit), 0)
  const cr = lines.reduce((s, l) => s + cents(l.credit), 0)
  const net = mode === "payment" ? dr - cr : mode === "receipt" ? cr - dr : 0
  const balanced = mode !== "journal" || (dr === cr && dr > 0)
  const customerInvoices = openInvoices.filter((i) => i.customer_id === partyId)
  const allocTotal = Object.values(alloc).reduce((s, v) => s + cents(v), 0)
  const arCredit = lines.filter((l) => l.account_id === ar?.id && (!l.entity_id || l.entity_id === partyId)).reduce((s, l) => s + cents(l.credit) - cents(l.debit), 0)

  const voucherType: VoucherType =
    mode === "journal" ? "JV" : mode === "payment" ? (channel === "bank" ? "BPV" : "CPV") : channel === "bank" ? "BRV" : "CRV"
  const payload = JSON.stringify({
    voucher_type: voucherType,
    voucher_date: date,
    cash_bank_account_id: mode === "journal" ? null : cashBankId || null,
    entity_id: partyId || null,
    narration,
    instrument_type: mode !== "journal" && instrument.type ? instrument.type : null,
    instrument_no: instrument.no,
    instrument_date: instrument.date || null,
    lines: lines.map((l) => ({
      account_id: l.account_id,
      entity_id: l.entity_id || null,
      debit: Number(l.debit) || 0,
      credit: Number(l.credit) || 0,
      narration: l.narration,
    })),
    allocations: Object.entries(alloc)
      .filter(([, v]) => Number(v) > 0)
      .map(([invoice_id, amount]) => ({ invoice_id, amount: Number(amount) })),
  })

  const groups = (["asset", "liability", "equity", "revenue", "expense", "off_balance"] as const).filter((g) => accounts.some((a) => a.type === g))
  const accountOptions = (current: string) =>
    groups.map((g) => (
      <optgroup key={g} label={(g[0].toUpperCase() + g.slice(1)).replace("_", " ")}>
        {accounts
          .filter((a) => a.type === g && (a.id === current || !a.allowed_voucher_types || a.allowed_voucher_types.includes(voucherType)) && (mode === "journal" || a.id !== cashBankId || a.id === current))
          .map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} · {a.name}
            </option>
          ))}
      </optgroup>
    ))
  const needsParty = (accountId: string) => {
    const s = byId.get(accountId)?.subtype
    return s === "accounts_payable" ? "vendor" : s === "accounts_receivable" ? "customer" : null
  }

  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="payload" value={payload} />
      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-2 lg:grid-cols-3">
          {mode !== "journal" && (
            <div className="grid gap-1.5 sm:col-span-2 lg:col-span-3">
              <span className="text-sm font-medium">{mode === "payment" ? "Pay from" : "Receive into"}</span>
              <div role="radiogroup" className="inline-flex w-fit rounded-lg border p-0.5">
                {(["bank", "cash"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={channel === c}
                    onClick={() => {
                      setChannel(c)
                      const next = cashBank.find((x) => x.kind === c)?.id ?? ""
                      setCashBankId(next)
                      pickInstrument(instrument.type, next)
                    }}
                    className={cn("rounded-md px-4 py-1.5 text-sm font-medium transition-colors", channel === c ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                  >
                    {c === "bank" ? (mode === "payment" ? "Bank Payment (BPV)" : "Bank Receipt (BRV)") : mode === "payment" ? "Cash Payment (CPV)" : "Cash Receipt (CRV)"}
                  </button>
                ))}
              </div>
            </div>
          )}
          <Field label="Date" htmlFor="v-date">
            <Input id="v-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          {mode !== "journal" && (
            <Field label={channel === "bank" ? "Bank account" : "Cash account"} htmlFor="v-cb">
              <NativeSelect id="v-cb" value={cashBankId} onChange={(e) => { setCashBankId(e.target.value); pickInstrument(instrument.type, e.target.value) }} required>
                {channelAccounts.length === 0 && <option value="">No {channel} accounts — add one first</option>}
                {channelAccounts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({formatMoney(c.balance, { currency: false })})
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label={mode === "payment" ? "Paid to (party)" : mode === "receipt" ? "Received from (party)" : "Party (optional)"} htmlFor="v-party">
            <NativeSelect id="v-party" value={partyId} onChange={(e) => onParty(e.target.value)}>
              <option value="">— None —</option>
              <optgroup label="Vendors">
                {parties.filter((p) => p.entity_type === "vendor").map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
              </optgroup>
              <optgroup label="Customers">
                {parties.filter((p) => p.entity_type === "customer").map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
              </optgroup>
            </NativeSelect>
          </Field>
          {mode !== "journal" && channel === "bank" && (
            <>
              <Field label="Instrument" htmlFor="v-inst">
                <NativeSelect id="v-inst" value={instrument.type} onChange={(e) => pickInstrument(e.target.value, cashBankId)}>
                  <option value="">—</option>
                  {INSTRUMENTS.filter((i) => i.value !== "cash").map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
                </NativeSelect>
              </Field>
              <Field label="Cheque / ref no." htmlFor="v-inst-no">
                <Input id="v-inst-no" value={instrument.no} onChange={(e) => setInstrument({ ...instrument, no: e.target.value })} maxLength={60} />
              </Field>
              <Field label="Instrument date" htmlFor="v-inst-date">
                <Input id="v-inst-date" type="date" value={instrument.date} onChange={(e) => setInstrument({ ...instrument, date: e.target.value })} />
              </Field>
            </>
          )}
          <Field label="Narration" htmlFor="v-narr" className="sm:col-span-2 lg:col-span-3">
            <Textarea id="v-narr" rows={2} value={narration} onChange={(e) => setNarration(e.target.value)} maxLength={500} placeholder="What is this voucher for?" />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">
            {mode === "payment" ? "Debit (what was paid for)" : mode === "receipt" ? "Credit (what was received for)" : "Journal lines"}
          </CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, blank()])}>
            <Plus /> Add line
          </Button>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_8rem_8rem_minmax(0,1.3fr)_2rem] gap-2 px-1 text-xs font-medium text-muted-foreground md:grid">
            <span>Account</span>
            <span>Sub-ledger party</span>
            <span className="text-right">Debit</span>
            <span className="text-right">Credit</span>
            <span>Line narration</span>
            <span />
          </div>
          {lines.map((l, idx) => {
            const sub = needsParty(l.account_id)
            return (
              <div key={l.key} className="grid gap-2 rounded-lg border p-2 md:items-center md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_8rem_8rem_minmax(0,1.3fr)_2rem] md:border-0 md:p-0">
                <NativeSelect aria-label={`Line ${idx + 1} account`} value={l.account_id} onChange={(e) => update(l.key, { account_id: e.target.value, entity_id: "" })} required>
                  <option value="">Select account…</option>
                  {accountOptions(l.account_id)}
                </NativeSelect>
                {sub ? (
                  <NativeSelect aria-label={`Line ${idx + 1} party`} value={l.entity_id} onChange={(e) => update(l.key, { entity_id: e.target.value })}>
                    <option value="">{party?.entity_type === sub ? `${party.name} (voucher party)` : `Select ${sub}…`}</option>
                    {parties.filter((p) => p.entity_type === sub).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </NativeSelect>
                ) : (
                  <span className="hidden text-xs text-muted-foreground md:block md:self-center">—</span>
                )}
                <Input aria-label={`Line ${idx + 1} debit`} type="number" min="0" step="0.01" inputMode="decimal" className="text-right tabular-nums"
                  value={l.debit} onChange={(e) => update(l.key, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} placeholder="0.00" />
                <Input aria-label={`Line ${idx + 1} credit`} type="number" min="0" step="0.01" inputMode="decimal" className="text-right tabular-nums"
                  value={l.credit} onChange={(e) => update(l.key, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} placeholder="0.00" />
                <Input aria-label={`Line ${idx + 1} narration`} value={l.narration} onChange={(e) => update(l.key, { narration: e.target.value })} maxLength={300} />
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${idx + 1}`} disabled={lines.length <= (mode === "journal" ? 2 : 1)}
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                  <Trash2 />
                </Button>
              </div>
            )
          })}

          <div className="mt-2 grid gap-1 border-t pt-3 text-sm md:items-center md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_8rem_8rem_minmax(0,1.3fr)_2rem] md:gap-2">
            <span className="font-medium md:col-span-2">Totals</span>
            <span className="text-right tabular-nums">{formatMoney(dr / 100, { currency: false })}</span>
            <span className="text-right tabular-nums">{formatMoney(cr / 100, { currency: false })}</span>
            <span className="md:col-span-2">
              {mode === "journal" ? (
                <span className={balanced ? "text-positive" : "text-destructive"}>
                  {balanced ? "Balanced" : `Difference ${formatMoney((dr - cr) / 100, { currency: false })}`}
                </span>
              ) : (
                <span className={net > 0 ? "" : "text-destructive"}>
                  {mode === "payment" ? "Credit" : "Debit"} {channel} {formatMoney(net / 100)}
                </span>
              )}
            </span>
          </div>
        </CardContent>
      </Card>

      {mode !== "payment" && party?.entity_type === "customer" && customerInvoices.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Apply to invoices</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {customerInvoices.map((i) => (
              <div key={i.id} className="grid grid-cols-[1fr_auto_9rem] items-center gap-3">
                <span>
                  <span className="font-mono text-xs">{i.invoice_no}</span> <span className="text-muted-foreground">due {formatDate(i.due_date)}</span>
                </span>
                <span className="tabular-nums text-muted-foreground">{formatMoney(i.balance_due, { currency: false })} open</span>
                <Input type="number" min="0" step="0.01" max={i.balance_due} className="text-right" aria-label={`Apply to ${i.invoice_no}`}
                  value={alloc[i.id] ?? ""} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })} />
              </div>
            ))}
            <p className={cn("text-xs", allocTotal > arCredit ? "text-destructive" : "text-muted-foreground")}>
              Applied {formatMoney(allocTotal / 100)} of {formatMoney(Math.max(arCredit, 0) / 100)} credited to receivables on this voucher.
            </p>
          </CardContent>
        </Card>
      )}

      {state.error && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.error}
        </p>
      )}
      <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6 lg:-mx-8 lg:px-8">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {mode === "journal" ? (
            <>
              Debits <span className="font-medium text-foreground tabular-nums">{formatMoney(dr / 100, { currency: false })}</span> · Credits{" "}
              <span className="font-medium text-foreground tabular-nums">{formatMoney(cr / 100, { currency: false })}</span>
              {" · "}
              <span className={balanced ? "text-positive" : "text-destructive"}>{balanced ? "Balanced" : "Not balanced"}</span>
            </>
          ) : (
            <>
              {mode === "payment" ? "Total paid" : "Total received"}{" "}
              <span className="font-semibold text-foreground tabular-nums">{formatMoney(Math.max(net, 0) / 100)}</span>
            </>
          )}
        </p>
        <Button type="submit" size="lg" disabled={pending || !balanced || (mode !== "journal" && (net <= 0 || !cashBankId)) || allocTotal > arCredit}>
          {pending ? "Posting…" : `Post ${voucherType}`}
        </Button>
      </div>
    </form>
  )
}
