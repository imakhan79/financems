import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { AlertTriangle, Pencil, Plus, ScrollText, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { PageHeader } from "@/components/app/page-header"
import { ActionButton, FormDialog } from "@/components/app/form-dialog"
import { Field, FieldRow, NativeSelect } from "@/components/app/form-fields"
import { Stat } from "@/components/app/party/party-list"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMoney, todayISO, toNumber } from "@/lib/format"
import { BANK_ACCOUNT_TYPES, type BankPosition } from "@/lib/types"
import { cn } from "@/lib/utils"
import { BankFields } from "../bank-form"
import { BankStatus, bankWarnings } from "../status"
import {
  addChequeLot, cancelCheque, closeBankAccount, deleteChequeLot, deleteSignatory, reopenBankAccount, restoreCheque, saveSignatory, updateBankAccount,
} from "../actions"
import { describeBankChange, type BankHistory } from "./history"
import { StatementImport } from "./statement-import"

export const metadata: Metadata = { title: "Bank account" }
const LIST = "/heads-of-accounts/banks"
const TABS = [
  ["details", "Details"],
  ["signatories", "Signatories"],
  ["cheques", "Cheques"],
  ["statements", "Statements"],
  ["history", "History"],
] as const
const CHEQUE_STATUS = ["outstanding", "cleared", "cancelled", "void"] as const
const PAGE = 100

interface Signatory { id: string; name: string; designation: string | null; signing_rule: "singly" | "jointly"; payment_limit: string | null; valid_from: string; valid_to: string | null }
interface Lot { id: string; first_no: number; last_no: number; digits: number; received_on: string; note: string | null }
interface Cheque { id: string; cheque_no: string | null; voucher_id: string | null; voucher_no: string | null; cheque_date: string; payee: string | null; amount: string | null; status: (typeof CHEQUE_STATUS)[number]; cleared_on: string | null; note: string | null }
interface Statement { id: string; statement_no: string; from_date: string; to_date: string; opening_balance: string; closing_balance: string; line_count: number; matched_count: number }

function Panel({ title, action, empty, children }: { title: string; action?: React.ReactNode; empty?: string | false; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2>{action}</div>
      <div className="overflow-hidden rounded-xl border bg-card">{empty ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p> : children}</div>
    </section>
  )
}

function SignatoryFields({ s }: { s?: Signatory }) {
  return (
    <>
      <FieldRow>
        <Field label="Name" htmlFor="name"><Input id="name" name="name" defaultValue={s?.name} required /></Field>
        <Field label="Designation" htmlFor="designation"><Input id="designation" name="designation" defaultValue={s?.designation ?? ""} /></Field>
      </FieldRow>
      <FieldRow>
        <Field label="Signs" htmlFor="signing_rule">
          <NativeSelect id="signing_rule" name="signing_rule" defaultValue={s?.signing_rule ?? "jointly"}><option value="jointly">Jointly with another</option><option value="singly">Alone</option></NativeSelect>
        </Field>
        <Field label="Limit per payment" htmlFor="payment_limit" hint="Empty for no limit"><Input id="payment_limit" name="payment_limit" type="number" min={0} step="0.01" defaultValue={s?.payment_limit ?? ""} /></Field>
      </FieldRow>
      <FieldRow>
        <Field label="Valid from" htmlFor="valid_from"><Input id="valid_from" name="valid_from" type="date" defaultValue={s?.valid_from ?? todayISO()} required /></Field>
        <Field label="Valid to" htmlFor="valid_to" hint="Empty if there is no end date"><Input id="valid_to" name="valid_to" type="date" defaultValue={s?.valid_to ?? ""} /></Field>
      </FieldRow>
    </>
  )
}

export default async function BankAccountPage({ params, searchParams }: PageProps<"/heads-of-accounts/banks/[id]">) {
  const [{ id }, sp, profile] = await Promise.all([params, searchParams, requireProfile()])
  const supabase = await createClient()
  const { data, error } = await supabase.from("bank_position").select("*").eq("id", id).maybeSingle()
  if (error && error.code !== "22P02") return <p role="alert" className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>
  if (!data) notFound()
  const bank = data as BankPosition
  const tab = TABS.find(([k]) => k === sp.tab)?.[0] ?? "details"
  const writable = canWrite(profile.role)
  const editable = writable && !bank.closed_on
  const money = (v: string | number | null) => formatMoney(v, { currency: bank.currency })
  const warnings = bankWarnings(bank)
  const failed = (e: { message: string } | null) => e && <p role="alert" className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{e.message}</p>

  let content: React.ReactNode
  if (tab === "details") {
    const facts: [string, React.ReactNode][] = [
      ["House bank", `${bank.house_bank} · ${bank.bank_name}`],
      ["Account ID", bank.account_ref],
      ["Account title", bank.account_title],
      ["Account number", <span key="n" className="font-mono">{bank.account_number}</span>],
      ["Account type", BANK_ACCOUNT_TYPES.find((t) => t.value === bank.account_type)?.label],
      ["Currency", bank.currency],
      ["IBAN", bank.iban && <span key="i" className="font-mono break-all">{bank.iban}</span>],
      ["SWIFT / BIC", bank.swift_code && <span key="s" className="font-mono">{bank.swift_code}</span>],
      ["Branch", [bank.branch, bank.city, bank.country].filter(Boolean).join(", ")],
      ["Branch / bank code", bank.bank_key],
      ["Ledger account", <Link key="g" href={`/heads-of-accounts/chart-of-accounts/${bank.control_account_id}`} className="font-mono hover:underline">{bank.gl_code}</Link>],
      ["Opening balance", `${money(bank.opening_balance)} on ${formatDate(bank.opening_date)}`],
      ["Overdraft limit", toNumber(bank.overdraft_limit) ? money(bank.overdraft_limit) : "None"],
      ["Minimum balance", toNumber(bank.minimum_balance) ? money(bank.minimum_balance) : "None"],
      ["Limit per payment", bank.payment_limit ? money(bank.payment_limit) : "None"],
      ["Opened with bank", bank.opened_on && formatDate(bank.opened_on)],
      ["Bank contact", [bank.contact_name, bank.contact_phone, bank.contact_email].filter(Boolean).join(" · ")],
      ["Notes", bank.notes],
    ]
    content = (
      <>
        <dl className="mb-6 grid gap-x-8 gap-y-3 rounded-xl border bg-card p-4 text-sm lg:grid-cols-2">
          {facts.map(([k, v]) => <div key={k} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2"><dt className="text-muted-foreground">{k}</dt><dd>{v || "Not set"}</dd></div>)}
        </dl>
        {editable && (
          <FormDialog title="Close bank account" description="The balance must be zero. Nothing can be posted to a closed account, and its history stays." action={closeBankAccount.bind(null, id)} submitLabel="Close account" submitVariant="destructive" trigger={<Button variant="outline">Close account</Button>}>
            <Field label="Closed on" htmlFor="closed_on"><Input id="closed_on" name="closed_on" type="date" defaultValue={todayISO()} required /></Field>
          </FormDialog>
        )}
        {writable && bank.closed_on && <ActionButton variant="outline" action={reopenBankAccount.bind(null, id)}>Reopen account</ActionButton>}
      </>
    )
  } else if (tab === "signatories") {
    const res = await supabase.from("bank_signatories").select("*").eq("entity_id", id).order("name")
    const rows = (res.data ?? []) as Signatory[]
    const today = todayISO()
    content = (
      <>
        {failed(res.error)}
        <Panel title="Authorised signatories" empty={!rows.length && "No signatories recorded. Add the people allowed to sign for this account."}
          action={editable && <FormDialog title="Add signatory" action={saveSignatory.bind(null, id, null)} trigger={<Button size="sm"><Plus /> Add signatory</Button>}><SignatoryFields /></FormDialog>}>
          <Table>
            <TableHeader><TableRow><TableHead className="pl-4">Name</TableHead><TableHead>Signs</TableHead><TableHead className="text-right">Limit per payment</TableHead><TableHead className="hidden sm:table-cell">Valid</TableHead><TableHead className="w-24" /></TableRow></TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="pl-4"><div className="font-medium">{s.name}</div><div className="text-xs text-muted-foreground">{s.designation}</div></TableCell>
                  <TableCell>{s.signing_rule === "singly" ? "Alone" : "Jointly"}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.payment_limit ? money(s.payment_limit) : "No limit"}</TableCell>
                  <TableCell className="hidden sm:table-cell">{formatDate(s.valid_from)} – {s.valid_to ? formatDate(s.valid_to) : "open"} {(s.valid_from > today || (s.valid_to && s.valid_to < today)) && <Badge variant="outline">Not valid today</Badge>}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {editable && (
                      <>
                        <FormDialog title={`Edit ${s.name}`} action={saveSignatory.bind(null, id, s.id)} trigger={<Button variant="ghost" size="icon-sm" aria-label={`Edit ${s.name}`}><Pencil /></Button>}><SignatoryFields s={s} /></FormDialog>
                        <ActionButton variant="ghost" size="icon-sm" aria-label={`Remove ${s.name}`} confirmText="Remove?" action={deleteSignatory.bind(null, s.id)}><Trash2 /></ActionButton>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
        <p className="text-sm text-muted-foreground">Signatories are a record for your team. The system enforces the account&apos;s own limit per payment, not each person&apos;s.</p>
      </>
    )
  } else if (tab === "cheques") {
    const status = CHEQUE_STATUS.find((s) => s === sp.status)
    const page = Math.max(1, Math.trunc(Number(sp.page)) || 1)
    let query = supabase.from("bank_cheques").select("*", { count: "exact" }).eq("entity_id", id)
    if (status) query = query.eq("status", status)
    const [lots, next, cheques] = await Promise.all([
      supabase.from("bank_cheque_lots").select("*").eq("entity_id", id).order("first_no"),
      supabase.rpc("next_cheque_numbers").eq("entity_id", id),
      query.order("cheque_date", { ascending: false }).order("cheque_number", { ascending: false }).order("id").range((page - 1) * PAGE, page * PAGE - 1),
    ])
    const lotRows = (lots.data ?? []) as Lot[]
    // Distinct numbers used, void vouchers included: the paper cheque is gone either way.
    const used = await Promise.all(lotRows.map(async (l) => {
      const r = await supabase.from("bank_cheques").select("cheque_number").eq("entity_id", id).gte("cheque_number", l.first_no).lte("cheque_number", l.last_no).limit(1000)
      return new Set((r.data ?? []).map((c) => c.cheque_number)).size
    }))
    const rows = (cheques.data ?? []) as Cheque[]
    const nextNo = (next.data as { next_no: string }[] | null)?.[0]?.next_no
    const pages = Math.ceil((cheques.count ?? 0) / PAGE)
    const url = (s?: string, p = 1) => `${LIST}/${id}?tab=cheques${s ? `&status=${s}` : ""}${p > 1 ? `&page=${p}` : ""}`
    content = (
      <>
        {failed(lots.error ?? next.error ?? cheques.error)}
        <Panel title="Cheque books" empty={!lotRows.length && "No cheque books yet. Add one and payment vouchers will suggest the next cheque number."}
          action={editable && (
            <FormDialog title="Add cheque book" action={addChequeLot.bind(null, id)} trigger={<Button size="sm"><Plus /> Add cheque book</Button>}>
              <FieldRow>
                <Field label="First cheque number" htmlFor="first"><Input id="first" name="first" inputMode="numeric" className="font-mono" required /></Field>
                <Field label="Last cheque number" htmlFor="last"><Input id="last" name="last" inputMode="numeric" className="font-mono" required /></Field>
              </FieldRow>
              <FieldRow>
                <Field label="Received on" htmlFor="received_on"><Input id="received_on" name="received_on" type="date" defaultValue={todayISO()} required /></Field>
                <Field label="Note" htmlFor="note"><Input id="note" name="note" /></Field>
              </FieldRow>
            </FormDialog>
          )}>
          <Table>
            <TableHeader><TableRow><TableHead className="pl-4">Numbers</TableHead><TableHead>Received</TableHead><TableHead className="text-right">Used</TableHead><TableHead className="text-right">Left</TableHead><TableHead className="w-12" /></TableRow></TableHeader>
            <TableBody>
              {lotRows.map((l, i) => {
                const pad = (n: number) => String(n).padStart(l.digits, "0")
                const total = l.last_no - l.first_no + 1
                return (
                  <TableRow key={l.id}>
                    <TableCell className="pl-4"><span className="font-mono">{pad(l.first_no)}–{pad(l.last_no)}</span>{l.note && <div className="text-xs text-muted-foreground">{l.note}</div>}</TableCell>
                    <TableCell>{formatDate(l.received_on)}</TableCell>
                    <TableCell className="text-right tabular-nums">{used[i]}</TableCell>
                    <TableCell className="text-right tabular-nums">{total - used[i]}</TableCell>
                    <TableCell>{editable && <ActionButton variant="ghost" size="icon-sm" aria-label="Remove cheque book" confirmText="Remove?" action={deleteChequeLot.bind(null, l.id)}><Trash2 /></ActionButton>}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Panel>
        {nextNo && <p className="-mt-3 mb-6 text-sm text-muted-foreground">Next cheque: <span className="font-mono text-foreground">{nextNo}</span></p>}
        <Panel title="Cheque register" empty={!rows.length && "No cheques to show."}
          action={
            <div className="flex flex-wrap items-center gap-1">
              {[undefined, ...CHEQUE_STATUS].map((s) => (
                <Link key={s ?? "all"} href={url(s)} aria-current={status === s ? "page" : undefined} className={cn(buttonVariants({ variant: status === s ? "secondary" : "ghost", size: "sm" }), "capitalize")}>{s ?? "All"}</Link>
              ))}
              {editable && (
                <FormDialog title="Cancel a cheque" description="For a spoiled, lost or stopped cheque that no voucher uses. The number can't be used for payments." action={cancelCheque.bind(null, id)} submitLabel="Cancel cheque" trigger={<Button variant="outline" size="sm">Cancel a cheque</Button>}>
                  <Field label="Cheque number" htmlFor="cheque_no"><Input id="cheque_no" name="cheque_no" inputMode="numeric" className="font-mono" required /></Field>
                  <Field label="Reason" htmlFor="reason"><Input id="reason" name="reason" placeholder="e.g. Spoiled while printing" required /></Field>
                </FormDialog>
              )}
            </div>
          }>
          <Table>
            <TableHeader><TableRow><TableHead className="pl-4">Cheque</TableHead><TableHead>Date</TableHead><TableHead className="hidden sm:table-cell">Paid to</TableHead><TableHead className="hidden md:table-cell">Voucher</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="pl-4 font-mono">{c.cheque_no ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(c.cheque_date)}</TableCell>
                  <TableCell className="hidden sm:table-cell">{c.payee ?? <span className="text-muted-foreground">{c.note ?? "—"}</span>}</TableCell>
                  <TableCell className="hidden md:table-cell">{c.voucher_id && <Link href={`/transactions/vouchers/${c.voucher_id}`} className="font-mono text-xs hover:underline">{c.voucher_no}</Link>}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.amount ? formatMoney(c.amount, { currency: false }) : "—"}</TableCell>
                  <TableCell>
                    <span className="capitalize">{c.status}</span>
                    {c.cleared_on && <span className="text-xs text-muted-foreground"> {formatDate(c.cleared_on)}</span>}
                    {editable && c.status === "cancelled" && <ActionButton variant="ghost" size="sm" confirmText="Allow again?" action={restoreCheque.bind(null, c.id)}>Undo</ActionButton>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
        {pages > 1 && (
          <div className="flex items-center gap-3 text-sm">
            {page > 1 && <Link className="hover:underline" href={url(status, page - 1)}>Previous</Link>}
            <span className="text-muted-foreground">Page {page} of {pages}</span>
            {page < pages && <Link className="hover:underline" href={url(status, page + 1)}>Next</Link>}
          </div>
        )}
      </>
    )
  } else if (tab === "statements") {
    const res = await supabase.from("bank_statement_overview").select("*").eq("entity_id", id).order("to_date", { ascending: false })
    const rows = (res.data ?? []) as Statement[]
    content = (
      <>
        {failed(res.error)}
        <Panel title="Bank statements" empty={!rows.length && "No statements yet. Import one from your bank as CSV or MT940 to reconcile this account."}
          action={editable && <StatementImport entityId={id} accountNumber={bank.account_number} iban={bank.iban} currency={bank.currency} last={rows[0] ? { to: rows[0].to_date, closing: toNumber(rows[0].closing_balance) } : null} />}>
          <Table>
            <TableHeader><TableRow><TableHead className="pl-4">Statement</TableHead><TableHead>Period</TableHead><TableHead className="hidden text-right md:table-cell">Opening</TableHead><TableHead className="text-right">Closing</TableHead><TableHead className="text-right">Matched</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="pl-4"><Link href={`${LIST}/${id}/statements/${s.id}`} className="font-medium hover:underline">{s.statement_no}</Link></TableCell>
                  <TableCell>{formatDate(s.from_date)} – {formatDate(s.to_date)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{formatMoney(s.opening_balance, { currency: false })}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(s.closing_balance, { currency: false })}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.matched_count} of {s.line_count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      </>
    )
  } else {
    const res = await supabase.rpc("bank_account_history", { p_id: id })
    const rows = ((res.data ?? []) as BankHistory[]).map((h) => ({ h, text: describeBankChange(h) })).filter((r) => r.text.length)
    content = (
      <>
        {failed(res.error)}
        <Panel title="Change history" empty={!rows.length && "No changes recorded."}>
          <ol className="grid gap-3 p-4 text-sm">
            {rows.map(({ h, text }) => (
              <li key={h.id}>
                <div className="text-xs text-muted-foreground">{h.changed_by ?? "System"} · {new Date(h.changed_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi" })}</div>
                {text.map((t) => <div key={t}>{t}</div>)}
              </li>
            ))}
          </ol>
        </Panel>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={`${bank.bank_name} · ${bank.account_ref}`}
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Bank Details", href: LIST }, { label: `${bank.house_bank} ${bank.account_ref}` }]}
        actions={
          <>
            <BankStatus bank={bank} />
            <Link href={`/reports/ledger?account=${bank.control_account_id}`} className={buttonVariants({ variant: "outline" })}><ScrollText /> Ledger report</Link>
            {editable && (
              <FormDialog title={`Edit ${bank.bank_name} ${bank.account_ref}`} action={updateBankAccount.bind(null, id, bank.iban)} wide trigger={<Button><Pencil /> Edit</Button>}><BankFields bank={bank} /></FormDialog>
            )}
          </>
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Balance in books" value={money(bank.balance)} tone={toNumber(bank.balance) < 0 ? "bad" : undefined} />
        <Stat label="Available with overdraft limit" value={money(bank.available)} tone={toNumber(bank.available) < 0 ? "bad" : undefined} />
        <Stat label={bank.statement_date ? `Bank statement, ${formatDate(bank.statement_date)}` : "Bank statement"} value={bank.statement_date ? money(bank.statement_balance) : "None yet"} />
        <Stat label="Statement lines to match" value={String(bank.unmatched_lines)} />
      </div>
      {warnings.length > 0 && (
        <p className="mb-4 flex items-start gap-2 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />{warnings.join(". ")}.</p>
      )}
      <nav aria-label="Bank account sections" className="mb-4 flex gap-1 overflow-x-auto border-b">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`${LIST}/${id}?tab=${k}`} aria-current={tab === k ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap", tab === k ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>{label}</Link>
        ))}
      </nav>
      {content}
    </>
  )
}
