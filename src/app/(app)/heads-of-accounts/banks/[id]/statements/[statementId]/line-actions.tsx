"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FormDialog } from "@/components/app/form-dialog"
import { Field, NativeSelect } from "@/components/app/form-fields"
import { formatDate, formatMoney } from "@/lib/format"
import type { AccountOption, PartyOption } from "@/lib/lookups"
import { matchLine, postLine } from "../../../actions"

export interface BookEntry { id: string; voucher_no: string; voucher_date: string; amount: string; narration: string | null; party: string | null; instrument_no: string | null }
interface Line { id: string; line_date: string; description: string | null; reference: string | null; amount: string }

const cents = (v: string) => Math.round(Number(v) * 100)
const SHOWN = 50

export function MatchDialog({ line, entries }: { line: Line; entries: BookEntry[] }) {
  return (
    <FormDialog title={`Match ${formatMoney(line.amount)}`} description={`${formatDate(line.line_date)} · ${line.description ?? line.reference ?? "No description"}`}
      action={matchLine.bind(null, line.id)} submitLabel="Match" wide trigger={<Button variant="outline" size="sm">Match</Button>}>
      <Entries line={line} entries={entries} />
    </FormDialog>
  )
}

function Entries({ line, entries }: { line: Line; entries: BookEntry[] }) {
  const [picked, setPicked] = useState<string[]>([])
  const [q, setQ] = useState("")
  const target = cents(line.amount)
  const days = (e: BookEntry) => Math.abs(Date.parse(e.voucher_date) - Date.parse(line.line_date))
  const needle = q.trim().toLowerCase()
  // Same amount first, then nearest date. Picked rows always stay visible.
  const found = entries
    .filter((e) => picked.includes(e.id) || !needle || [e.voucher_no, e.narration, e.party, e.instrument_no, e.amount].some((v) => v?.toLowerCase().includes(needle)))
    .sort((a, b) => Number(cents(b.amount) === target) - Number(cents(a.amount) === target) || days(a) - days(b))
  const rows = found.filter((e, i) => i < SHOWN || picked.includes(e.id))
  const total = entries.filter((e) => picked.includes(e.id)).reduce((s, e) => s + cents(e.amount), 0)
  return (
    <>
      <Input aria-label="Search entries" placeholder="Search voucher, party, cheque or amount" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border text-sm">
        {rows.map((e) => (
          <li key={e.id}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/50">
              <input type="checkbox" name="entry" value={e.id} checked={picked.includes(e.id)} className="size-4 shrink-0 accent-primary"
                onChange={(ev) => setPicked(ev.target.checked ? [...picked, e.id] : picked.filter((x) => x !== e.id))} />
              <span className="min-w-0 flex-1">
                <span className="font-mono text-xs">{e.voucher_no}</span> <span className="text-muted-foreground">{formatDate(e.voucher_date)}</span>
                <span className="block truncate">{[e.party ?? e.narration, e.instrument_no].filter(Boolean).join(" · ")}</span>
              </span>
              <span className={`tabular-nums ${cents(e.amount) === target ? "font-semibold" : ""}`}>{formatMoney(e.amount, { currency: false })}</span>
            </label>
          </li>
        ))}
        {!rows.length && <li className="px-3 py-6 text-center text-muted-foreground">No unmatched entries found.</li>}
      </ul>
      {found.length > rows.length && <p className="text-xs text-muted-foreground">Showing the closest {rows.length} of {found.length}. Search to find others.</p>}
      <p aria-live="polite" className={`text-sm ${total === target ? "text-positive" : "text-muted-foreground"}`}>
        Selected {formatMoney(total / 100, { currency: false })} of {formatMoney(target / 100, { currency: false })}
      </p>
    </>
  )
}

export function PostDialog({ line, accounts, parties }: { line: Line; accounts: AccountOption[]; parties: PartyOption[] }) {
  const incoming = Number(line.amount) > 0
  return (
    <FormDialog title={`Post ${formatMoney(Math.abs(Number(line.amount)))} ${incoming ? "received" : "paid"}`}
      description={`Creates a bank ${incoming ? "receipt" : "payment"} voucher dated ${formatDate(line.line_date)} and matches it to this line.`}
      action={postLine.bind(null, line.id)} submitLabel="Post voucher" trigger={<Button variant="ghost" size="sm">Post new</Button>}>
      <PostFields line={line} incoming={incoming} accounts={accounts} parties={parties} />
    </FormDialog>
  )
}

function PostFields({ line, incoming, accounts, parties }: { line: Line; incoming: boolean; accounts: AccountOption[]; parties: PartyOption[] }) {
  const [accountId, setAccountId] = useState("")
  const journal = incoming ? "BRV" : "BPV"
  const subtype = accounts.find((a) => a.id === accountId)?.subtype
  const kind = subtype === "accounts_payable" ? "vendor" : subtype === "accounts_receivable" ? "customer" : null
  return (
    <>
      <Field label={incoming ? "Received for (credit)" : "Paid for (debit)"} htmlFor="p-account">
        <NativeSelect id="p-account" name="account_id" value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
          <option value="">Select account…</option>
          {accounts.filter((a) => !a.allowed_voucher_types || a.allowed_voucher_types.includes(journal)).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
        </NativeSelect>
      </Field>
      {kind && (
        <Field label={kind === "vendor" ? "Vendor" : "Customer"} htmlFor="p-party">
          <NativeSelect id="p-party" name="entity_id" defaultValue="" required>
            <option value="">Select {kind}…</option>
            {parties.filter((p) => p.entity_type === kind).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </Field>
      )}
      <Field label="Narration" htmlFor="p-narration"><Input id="p-narration" name="narration" defaultValue={line.description ?? ""} maxLength={300} required /></Field>
    </>
  )
}
