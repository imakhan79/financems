"use client"

import { useActionState, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, NativeSelect } from "@/components/app/form-fields"
import { formatMoney, todayISO } from "@/lib/format"
import type { AccountOption, PartyOption } from "@/lib/lookups"
import { saveInvoice } from "./actions"

export interface InvoiceDraft {
  id?: string
  customer_id: string
  invoice_date: string
  due_date: string
  notes: string
  terms: string
  lines: { description: string; revenue_account_id: string; quantity: string; unit_price: string; discount_pct: string; tax_rate: string }[]
}

const r2 = (n: number) => Math.round(n * 100) / 100
let k = 1

export function InvoiceForm({
  draft,
  customers,
  revenueAccounts,
  defaultTaxRate,
  terms,
}: {
  draft?: InvoiceDraft
  customers: (PartyOption & { payment_terms_days: number })[]
  revenueAccounts: AccountOption[]
  defaultTaxRate: number
  terms: string
}) {
  const [state, action, pending] = useActionState(saveInvoice, {})
  const today = todayISO()
  const [customerId, setCustomerId] = useState(draft?.customer_id ?? "")
  const [invoiceDate, setInvoiceDate] = useState(draft?.invoice_date ?? today)
  const [dueDate, setDueDate] = useState(draft?.due_date ?? today)
  const [notes, setNotes] = useState(draft?.notes ?? "")
  const [termsText, setTermsText] = useState(draft?.terms ?? terms)
  // An account's own default tax rate wins over the company default.
  const taxFor = (accountId: string) => String(Number(revenueAccounts.find((a) => a.id === accountId)?.default_tax_rate ?? defaultTaxRate))
  const newLine = () => ({ key: k++, description: "", revenue_account_id: revenueAccounts[0]?.id ?? "", quantity: "1", unit_price: "", discount_pct: "0", tax_rate: taxFor(revenueAccounts[0]?.id ?? "") })
  const [lines, setLines] = useState(() => (draft?.lines.length ? draft.lines.map((l) => ({ ...l, key: k++ })) : [newLine()]))

  const calc = lines.map((l) => {
    const gross = r2((Number(l.quantity) || 0) * (Number(l.unit_price) || 0))
    const disc = r2((gross * (Number(l.discount_pct) || 0)) / 100)
    const tax = r2(((gross - disc) * (Number(l.tax_rate) || 0)) / 100)
    return { gross, disc, tax, total: r2(gross - disc + tax) }
  })
  const sum = (f: "gross" | "disc" | "tax" | "total") => r2(calc.reduce((s, c) => s + c[f], 0))

  const onCustomer = (id: string) => {
    setCustomerId(id)
    const c = customers.find((x) => x.id === id)
    if (c) {
      const d = new Date(invoiceDate + "T00:00:00Z")
      d.setUTCDate(d.getUTCDate() + c.payment_terms_days)
      setDueDate(d.toISOString().slice(0, 10))
    }
  }
  const update = (key: number, patch: Partial<(typeof lines)[number]>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const payload = JSON.stringify({
    id: draft?.id ?? null,
    customer_id: customerId,
    invoice_date: invoiceDate,
    due_date: dueDate,
    notes,
    terms: termsText,
    lines: lines.map((l) => ({ description: l.description, revenue_account_id: l.revenue_account_id, quantity: l.quantity, unit_price: l.unit_price, discount_pct: l.discount_pct, tax_rate: l.tax_rate })),
  })

  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="payload" value={payload} />
      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-3">
          <Field label="Customer" htmlFor="customer">
            <NativeSelect id="customer" value={customerId} onChange={(e) => onCustomer(e.target.value)} required>
              <option value="">Select customer…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
            </NativeSelect>
          </Field>
          <Field label="Invoice date" htmlFor="inv-date">
            <Input id="inv-date" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
          </Field>
          <Field label="Due date" htmlFor="due-date">
            <Input id="due-date" type="date" value={dueDate} min={invoiceDate} onChange={(e) => setDueDate(e.target.value)} required />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Items</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, newLine()])}>
            <Plus /> Add item
          </Button>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="hidden grid-cols-[minmax(0,1.8fr)_minmax(0,1.6fr)_5rem_7rem_4.5rem_4.5rem_7rem_2rem] gap-2 px-1 text-xs font-medium text-muted-foreground lg:grid">
            <span>Description</span><span>Revenue account</span><span className="text-right">Qty</span><span className="text-right">Unit price</span>
            <span className="text-right">Disc %</span><span className="text-right">Tax %</span><span className="text-right">Amount</span><span />
          </div>
          {lines.map((l, i) => (
            <div key={l.key} className="grid gap-2 rounded-lg border p-2 lg:items-center lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1.6fr)_5rem_7rem_4.5rem_4.5rem_7rem_2rem] lg:border-0 lg:p-0">
              <Input aria-label={`Item ${i + 1} description`} value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} required maxLength={300} placeholder="Item or service" />
              <NativeSelect aria-label={`Item ${i + 1} revenue account`} value={l.revenue_account_id} onChange={(e) => update(l.key, { revenue_account_id: e.target.value, tax_rate: taxFor(e.target.value) })} required>
                {revenueAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </NativeSelect>
              <Input aria-label={`Item ${i + 1} quantity`} type="number" min="0.001" step="0.001" className="text-right" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} required />
              <Input aria-label={`Item ${i + 1} unit price`} type="number" min="0" step="0.01" className="text-right" value={l.unit_price} onChange={(e) => update(l.key, { unit_price: e.target.value })} required />
              <Input aria-label={`Item ${i + 1} discount percent`} type="number" min="0" max="100" step="0.01" className="text-right" value={l.discount_pct} onChange={(e) => update(l.key, { discount_pct: e.target.value })} />
              <Input aria-label={`Item ${i + 1} tax percent`} type="number" min="0" max="100" step="0.01" className="text-right" value={l.tax_rate} onChange={(e) => update(l.key, { tax_rate: e.target.value })} />
              <span className="self-center text-right text-sm font-medium tabular-nums">{formatMoney(calc[i].total, { currency: false })}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove item ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <dl className="ml-auto mt-2 grid w-full max-w-xs gap-1 border-t pt-3 text-sm">
            {[
              ["Subtotal", sum("gross")],
              ["Discount", -sum("disc")],
              ["Sales tax", sum("tax")],
            ].map(([label, v]) => (
              <div key={label as string} className="flex justify-between"><dt className="text-muted-foreground">{label}</dt><dd className="tabular-nums">{formatMoney(v as number, { currency: false })}</dd></div>
            ))}
            <div className="flex justify-between border-t pt-1 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{formatMoney(sum("total"))}</dd></div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
          <Field label="Notes to customer" htmlFor="notes"><Textarea id="notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} /></Field>
          <Field label="Terms" htmlFor="terms"><Textarea id="terms" rows={3} value={termsText} onChange={(e) => setTermsText(e.target.value)} maxLength={1000} /></Field>
        </CardContent>
      </Card>

      {state.error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{state.error}</p>}
      <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6 lg:-mx-8 lg:px-8">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Invoice total <span className="font-semibold text-foreground tabular-nums">{formatMoney(sum("total"))}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="intent" value="draft" variant="outline" size="lg" disabled={pending}>
          Save draft
        </Button>
        <Button type="submit" name="intent" value="issue" size="lg" disabled={pending || sum("total") <= 0}>
          {pending ? "Saving…" : "Save & issue"}
        </Button>
        </div>
      </div>
    </form>
  )
}
