"use client"

import { useState, useTransition } from "react"
import { Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Field, FieldRow } from "@/components/app/form-fields"
import { readStatement, type ParsedStatement } from "@/lib/bank-statement"
import { formatDate, formatMoney } from "@/lib/format"
import { importStatement } from "../actions"

const cents = (v: string | number) => Math.round(Number(v) * 100)
const nextDay = (d: string) => new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)
const plain = (s: string) => s.replace(/[^A-Z0-9]/gi, "").toUpperCase()

export function StatementImport({ entityId, accountNumber, iban, currency, last }: {
  entityId: string
  accountNumber: string
  iban: string | null
  currency: string
  last: { to: string; closing: number } | null
}) {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<ParsedStatement | null>(null)
  const [form, setForm] = useState({ no: "", from: "", to: "", opening: "", closing: "" })
  const [error, setError] = useState("")
  const [pending, start] = useTransition()

  const load = async (f: File | undefined) => {
    setError("")
    setFile(null)
    if (!f) return
    if (f.size > 5_000_000) return setError("The file is larger than 5 MB.")
    const p = readStatement(await f.text())
    const dates = p.lines.map((l) => l.date).sort()
    const first = dates[0] ?? "", end = dates[dates.length - 1] ?? ""
    const to = p.closingDate && p.closingDate > end ? p.closingDate : end
    setFile(p)
    setForm({
      no: p.statementNo || (to ? to.slice(0, 7) : ""),
      // Carry on from the previous statement so no day falls between two statements.
      from: last && first && nextDay(last.to) <= first ? nextDay(last.to) : first,
      to,
      opening: String(p.opening ?? last?.closing ?? ""),
      closing: String(p.closing ?? ""),
    })
  }
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value })
  const total = file?.lines.reduce((s, l) => s + cents(l.amount), 0) ?? 0
  const gap = cents(form.opening) + total - cents(form.closing)
  const complete = form.opening !== "" && form.closing !== ""
  const warnings: string[] = []
  if (file?.account && ![accountNumber, iban ?? ""].some((a) => a && (plain(file.account).includes(plain(a)) || plain(a).includes(plain(file.account)))))
    warnings.push(`The file is for account ${file.account}, which doesn't match this account.`)
  if (last && form.opening !== "" && cents(form.opening) !== cents(last.closing))
    warnings.push(`The opening balance differs from the last statement's closing balance of ${formatMoney(last.closing, { currency })}.`)

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setFile(null); setError("") } }}>
      <DialogTrigger render={<Button size="sm"><Upload /> Import statement</Button>} />
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import bank statement</DialogTitle>
          <DialogDescription>CSV with Date, Description and either Amount or Debit and Credit columns, or an MT940 file. Money in is a credit on the bank&apos;s statement.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => {
          e.preventDefault()
          if (!file) return
          start(async () => {
            const res = await importStatement(entityId, {
              statement_no: form.no, from: form.from, to: form.to, opening: Number(form.opening), closing: Number(form.closing), source: file.source, lines: file.lines,
            })
            if (res?.error) setError(res.error)
          })
        }}>
          <Field label="Statement file" htmlFor="st-file"><Input id="st-file" type="file" accept=".csv,.txt,.sta,.mt940,.940" onChange={(e) => load(e.target.files?.[0])} /></Field>
          {file && file.errors.length > 0 && (
            <ul role="alert" className="grid gap-1 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {file.errors.slice(0, 8).map((x) => <li key={x}>{x}</li>)}
              {file.errors.length > 8 && <li>and {file.errors.length - 8} more</li>}
            </ul>
          )}
          {file && !file.errors.length && (
            <>
              <Field label="Statement number" htmlFor="st-no"><Input id="st-no" value={form.no} onChange={set("no")} maxLength={40} required /></Field>
              <FieldRow>
                <Field label="From" htmlFor="st-from"><Input id="st-from" type="date" value={form.from} onChange={set("from")} required /></Field>
                <Field label="To" htmlFor="st-to"><Input id="st-to" type="date" value={form.to} onChange={set("to")} required /></Field>
              </FieldRow>
              <FieldRow>
                <Field label="Opening balance" htmlFor="st-open"><Input id="st-open" type="number" step="0.01" value={form.opening} onChange={set("opening")} required /></Field>
                <Field label="Closing balance" htmlFor="st-close"><Input id="st-close" type="number" step="0.01" value={form.closing} onChange={set("closing")} required /></Field>
              </FieldRow>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <caption className="px-3 py-2 text-left text-muted-foreground">{file.lines.length} transactions, net {formatMoney(total / 100, { currency })}. Check that the dates and signs are right.</caption>
                  <tbody>
                    {file.lines.slice(0, 5).map((l, i) => (
                      <tr key={i} className="border-t"><td className="px-3 py-1.5 whitespace-nowrap">{formatDate(l.date)}</td><td className="px-3 py-1.5">{l.description || l.reference}</td><td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(l.amount, { currency: false })}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {warnings.map((w) => <p key={w} className="text-sm text-destructive">{w}</p>)}
              {complete && gap !== 0 && <p className="text-sm text-destructive">Opening balance plus the transactions is {formatMoney(gap / 100, { currency })} away from the closing balance.</p>}
            </>
          )}
          {error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          <DialogFooter><Button type="submit" disabled={pending || !file || file.errors.length > 0 || !complete || gap !== 0}>{pending ? "Importing…" : "Import and match"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
