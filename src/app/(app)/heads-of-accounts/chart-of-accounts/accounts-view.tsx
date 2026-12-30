"use client"

import { useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Columns3, Download, Filter, Layers, MoreHorizontal, Pencil, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FormDialog } from "@/components/app/form-dialog"
import { NativeSelect } from "@/components/app/form-fields"
import { EmptyState, Money } from "@/components/app/page-header"
import { DETAIL_TYPES, detailType, type AccountRow, type AccountType, type ActionState, type DetailType } from "@/lib/types"
import { accountsToCsv } from "@/lib/accounts-csv"
import type { Range } from "@/lib/periods"
import { formatMoney, toNumber } from "@/lib/format"
import { cn } from "@/lib/utils"
import { AccountFields, DetailTypeOptions, isManaged } from "./account-form"
import { ConfirmDialog, MergeDialog } from "./dialogs"
import { Sparkline } from "./sparkline"
import { deleteAccounts, duplicateAccount, patchAccounts, updateAccount } from "./actions"

const PATH = "/heads-of-accounts/chart-of-accounts"

// Within one section filters widen the list (OR); between sections they narrow it (AND), as in Odoo.
const TYPE_FILTERS: { key: string; label: string; test: (a: AccountRow) => boolean }[] = [
  { key: "receivable", label: "Receivable", test: (a) => a.detail_type === "asset_receivable" },
  { key: "payable", label: "Payable", test: (a) => a.detail_type === "liability_payable" },
  { key: "asset", label: "Assets", test: (a) => a.type === "asset" },
  { key: "liability", label: "Liabilities", test: (a) => a.type === "liability" },
  { key: "equity", label: "Equity", test: (a) => a.type === "equity" },
  { key: "revenue", label: "Income", test: (a) => a.type === "revenue" },
  { key: "expense", label: "Expenses", test: (a) => a.type === "expense" },
  { key: "off_balance", label: "Off balance", test: (a) => a.type === "off_balance" },
]
const OTHER_FILTERS = [
  { key: "entries", label: "With entries", test: (a: AccountRow) => a.entry_count > 0 },
  { key: "reconcile", label: "Allows reconciliation", test: (a: AccountRow) => a.allow_reconcile },
]
type GroupBy = "group" | "type" | "none"
type SortKey = "code" | "name" | "type" | "balance" | "change"
type ColKey = "trend" | "budget" | "type" | "reconcile" | "opening" | "tax" | "journals" | "tags"
const COLUMNS: { key: ColKey; label: string }[] = [
  { key: "trend", label: "12-month trend" },
  { key: "budget", label: "Budget" },
  { key: "type", label: "Type" },
  { key: "reconcile", label: "Allow reconciliation" },
  { key: "opening", label: "Opening balance" },
  { key: "tax", label: "Default tax" },
  { key: "journals", label: "Allowed journals" },
  { key: "tags", label: "Tags" },
]
const change = (a: AccountRow) => toNumber(a.balance) - (a.compare ?? 0)
/** Adds up balance, comparison, budget and trend for a group or type heading. */
function totals(rows: AccountRow[]): Pick<AccountRow, "balance" | "compare" | "budget" | "trend"> {
  // A heading's budget only means something if everything spent under it is budgeted.
  const unbudgeted = rows.some((a) => (a.budget ?? null) === null && toNumber(a.balance) !== 0)
  const budgets = unbudgeted ? [] : rows.filter((a) => (a.budget ?? null) !== null)
  const trends = rows.flatMap((a) => (a.trend ? [a.trend] : []))
  return {
    balance: String(rows.reduce((s, a) => s + toNumber(a.balance), 0)),
    compare: rows.reduce((s, a) => s + (a.compare ?? 0), 0),
    budget: budgets.length ? budgets.reduce((s, a) => s + a.budget!, 0) : null,
    trend: trends.length ? trends[0].map((_, i) => trends.reduce((s, t) => s + t[i], 0)) : undefined,
  }
}
type Line = { kind: "account"; a: AccountRow; depth: number } | { kind: "head"; id: string; label: ReactNode; count: number; total: number | null; depth: number }

export function AccountsView({
  accounts, initialType, writable, isAdmin, insights, period, comparing,
}: {
  accounts: AccountRow[]
  initialType?: AccountType
  writable: boolean
  isAdmin: boolean
  /** Trend data is available. */
  insights: boolean
  /** Balances cover this period; null means all time. */
  period: Range | null
  comparing: boolean
}) {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const [filters, setFilters] = useState<Set<string>>(() => new Set(initialType ? [initialType] : []))
  const [status, setStatus] = useState<"active" | "archived" | "all">("active")
  const [groupBy, setGroupBy] = useState<GroupBy>("group")
  const [panel, setPanel] = useState<string | null>(null)
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "code", dir: 1 })
  const [cols, setCols] = useState<Set<ColKey>>(() => new Set(["type", "trend", "tags"]))
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirm, setConfirm] = useState<{ kind: "delete" | "merge"; accounts: AccountRow[] } | null>(null)
  const [busy, setBusy] = useState(false)

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const allTags = useMemo(() => [...new Set(accounts.flatMap((a) => a.tags))].sort(), [accounts])
  /** Account ids from the parent up to the root. */
  const ancestors = (a: AccountRow) => {
    const out: string[] = []
    for (let p = a.parent_id; p && !out.includes(p); p = byId.get(p)?.parent_id ?? null) out.push(p)
    return out
  }
  const toggle = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set)
    if (!next.delete(v)) next.add(v)
    return next
  }

  const q = query.trim().toLowerCase()
  const typeOn = TYPE_FILTERS.filter((f) => filters.has(f.key))
  const otherOn = OTHER_FILTERS.filter((f) => filters.has(f.key))
  const tagsOn = allTags.filter((t) => filters.has(`tag:${t}`))
  // Like Odoo, a number searches by code prefix and text searches names, tags and notes.
  const matches = (a: AccountRow) =>
    (status === "all" || a.is_active === (status === "active")) &&
    (!typeOn.length || typeOn.some((f) => f.test(a))) &&
    otherOn.every((f) => f.test(a)) &&
    (!tagsOn.length || tagsOn.some((t) => a.tags.includes(t))) &&
    (!panel || a.id === panel || ancestors(a).includes(panel)) &&
    (!q || (/^\d+$/.test(q) ? a.code.startsWith(q) : [a.name, a.description ?? "", ...a.tags].some((s) => s.toLowerCase().includes(q))))

  const compare = (a: AccountRow, b: AccountRow) => {
    const c =
      sort.key === "balance" ? toNumber(a.balance) - toNumber(b.balance)
      : sort.key === "change" ? change(a) - change(b)
      : sort.key === "name" ? a.name.localeCompare(b.name)
      : sort.key === "type" ? DETAIL_TYPES.findIndex((d) => d.value === a.detail_type) - DETAIL_TYPES.findIndex((d) => d.value === b.detail_type)
      : a.code.localeCompare(b.code)
    return c * sort.dir || a.code.localeCompare(b.code)
  }

  const hits = accounts.filter(matches)
  const leaves = hits.filter((a) => !a.is_group).sort(compare)
  const lines: Line[] = []
  if (groupBy === "none") leaves.forEach((a) => lines.push({ kind: "account", a, depth: 0 }))
  else if (groupBy === "type") {
    for (const d of DETAIL_TYPES) {
      const rows = leaves.filter((a) => a.detail_type === d.value)
      if (!rows.length) continue
      lines.push({ kind: "head", id: d.value, label: d.label, count: rows.length, total: rows.reduce((s, a) => s + toNumber(a.balance), 0), depth: 0 })
      if (!collapsed.has(d.value)) rows.forEach((a) => lines.push({ kind: "account", a, depth: 1 }))
    }
  } else {
    const shown = new Set(hits.map((a) => a.id))
    hits.forEach((a) => ancestors(a).forEach((id) => shown.add(id)))
    const children = new Map<string | null, AccountRow[]>()
    for (const a of accounts) if (shown.has(a.id)) children.set(a.parent_id, [...(children.get(a.parent_id) ?? []), a])
    // Totals cover the listed accounts, so they always equal the rows underneath.
    const leafSet = new Set(leaves.map((a) => a.id))
    const below = (id: string): AccountRow[] => (children.get(id) ?? []).flatMap((a) => (a.is_group ? below(a.id) : leafSet.has(a.id) ? [a] : []))
    const walk = (parent: string | null, depth: number) => {
      for (const a of (children.get(parent) ?? []).sort(compare)) {
        lines.push({ kind: "account", a: a.is_group ? { ...a, ...totals(below(a.id)) } : a, depth })
        if (a.is_group && !collapsed.has(a.id)) walk(a.id, depth + 1)
      }
    }
    walk(null, 0)
  }

  const selectable = lines.flatMap((l) => (l.kind === "account" ? [l.a.id] : []))
  // Only act on rows still on screen, so a filter change can't leave hidden accounts selected.
  const selection = selectable.filter((id) => picked.has(id)).map((id) => byId.get(id)!)
  const clear = () => setPicked(new Set())
  const run = async (action: () => Promise<ActionState>, keep = false) => {
    setBusy(true)
    const res = await action()
    setBusy(false)
    if (res.error) toast.error(res.error)
    else {
      toast.success(res.message ?? "Done")
      if (!keep) clear()
    }
  }
  const exportCsv = () => {
    const rows = selection.length ? selection : groupBy === "group" ? selectable.map((id) => byId.get(id)!) : leaves
    const url = URL.createObjectURL(new Blob([accountsToCsv(rows, accounts, period ? `${period.from} to ${period.to}` : undefined)], { type: "text/csv;charset=utf-8" }))
    const link = Object.assign(document.createElement("a"), { href: url, download: "chart-of-accounts.csv" })
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const chips = [
    ...[...typeOn, ...otherOn].map((f) => ({ key: f.key, label: f.label, off: () => setFilters(toggle(filters, f.key)) })),
    ...tagsOn.map((t) => ({ key: `tag:${t}`, label: `Tag: ${t}`, off: () => setFilters(toggle(filters, `tag:${t}`)) })),
    ...(status !== "active" ? [{ key: "status", label: status === "archived" ? "Archived" : "Including archived", off: () => setStatus("active") }] : []),
    ...(panel ? [{ key: "panel", label: `Group: ${byId.get(panel)?.name}`, off: () => setPanel(null) }] : []),
  ]
  const hasBudgets = period !== null && accounts.some((a) => a.budget !== null && a.budget !== undefined)
  const show = (c: ColKey) => cols.has(c) && (c !== "trend" || insights) && (c !== "budget" || hasBudgets)
  const ledgerRange = period ? `&from=${period.from}&to=${period.to}` :''

  const sortHead = (k: SortKey, label: string, className?: string) => (
    <TableHead className={className} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" className="inline-flex items-center gap-1 tracking-[inherit] uppercase hover:text-foreground" onClick={() => setSort({ key: k, dir: sort.key === k && sort.dir === 1 ? -1 : 1 })}>
        {label}
        {sort.key === k && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
      </button>
    </TableHead>
  )

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by code, name or tag" className="pl-8" aria-label="Search accounts" />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline"><Filter /> Filters</Button>} />
          <DropdownMenuContent className="w-56">
            <DropdownMenuGroup>
              {TYPE_FILTERS.map((f) => (
                <DropdownMenuCheckboxItem key={f.key} checked={filters.has(f.key)} onCheckedChange={() => setFilters(toggle(filters, f.key))}>{f.label}</DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            {OTHER_FILTERS.map((f) => (
              <DropdownMenuCheckboxItem key={f.key} checked={filters.has(f.key)} onCheckedChange={() => setFilters(toggle(filters, f.key))}>{f.label}</DropdownMenuCheckboxItem>
            ))}
            {allTags.length > 0 && <DropdownMenuSeparator />}
            {allTags.map((t) => (
              <DropdownMenuCheckboxItem key={t} checked={filters.has(`tag:${t}`)} onCheckedChange={() => setFilters(toggle(filters, `tag:${t}`))}>Tag: {t}</DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup value={status} onValueChange={(v) => setStatus(v as typeof status)}>
              <DropdownMenuRadioItem value="active">Active</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="archived">Archived</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="all">Active and archived</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline"><Layers /> Group by</Button>} />
          <DropdownMenuContent className="w-48">
            <DropdownMenuRadioGroup value={groupBy} onValueChange={(v) => { setGroupBy(v as GroupBy); setCollapsed(new Set()) }}>
              <DropdownMenuRadioItem value="group">Account group</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="type">Account type</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="none">No grouping</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline"><Columns3 /> Columns</Button>} />
          <DropdownMenuContent className="w-52">
            {COLUMNS.map((c) => (
              <DropdownMenuCheckboxItem key={c.key} checked={cols.has(c.key)} onCheckedChange={() => setCols(toggle(cols, c.key))}>{c.label}</DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" onClick={exportCsv}><Download /> Export</Button>
        <span className="ml-auto text-sm text-muted-foreground" aria-live="polite">{leaves.length} account{leaves.length === 1 ? "" : "s"}</span>
      </div>

      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={c.off} aria-label={`Remove filter ${c.label}`} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground hover:bg-accent">
              {c.label} <X className="size-3" />
            </button>
          ))}
        </div>
      )}

      {writable && selection.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-accent/40 px-3 py-2 text-sm">
          <span className="font-medium">{selection.length} selected</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => patchAccounts(selection.map((a) => a.id), { is_active: false }))}>Archive</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => patchAccounts(selection.map((a) => a.id), { is_active: true }))}>Unarchive</Button>
          <NativeSelect
            aria-label="Change type of selected accounts" value="" disabled={busy} className="h-7 w-40"
            onChange={(e) => { const v = e.target.value as DetailType; if (v) run(() => patchAccounts(selection.map((a) => a.id), { detail_type: v })) }}
          >
            <option value="">Change type…</option>
            <DetailTypeOptions only={(d) => d !== "equity_unaffected"} />
          </NativeSelect>
          {isAdmin && (
            <Button size="sm" variant="outline" disabled={busy || selection.length < 2} onClick={() => setConfirm({ kind: "merge", accounts: selection })}>Merge</Button>
          )}
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => setConfirm({ kind: "delete", accounts: selection })}>Delete</Button>
          <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>
        </div>
      )}

      {/* Comparison columns need the panel's width. */}
      <div className={cn("grid items-start gap-4", !comparing && "xl:grid-cols-[13rem_minmax(0,1fr)]")}>
        {!comparing && <GroupPanel accounts={accounts} selected={panel} onSelect={setPanel} />}
        <Card className="overflow-hidden p-0">
          {lines.length === 0 ? (
            <div className="p-6"><EmptyState title="No accounts match" description="Remove a filter or try a different search." /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  {writable && (
                    <TableHead className="w-8 pl-4">
                      <input
                        type="checkbox" aria-label="Select all accounts" className="size-4 accent-primary align-middle"
                        checked={selectable.length > 0 && selection.length === selectable.length}
                        ref={(el) => { if (el) el.indeterminate = selection.length > 0 && selection.length < selectable.length }}
                        onChange={(e) => setPicked(new Set(e.target.checked ? selectable : []))}
                      />
                    </TableHead>
                  )}
                  {sortHead("code", "Code", cn("w-24", !writable && "pl-4"))}
                  {sortHead("name", "Account name")}
                  {show("type") && sortHead("type", "Type", "hidden md:table-cell")}
                  {show("reconcile") && <TableHead className="hidden lg:table-cell">Reconcile</TableHead>}
                  {show("tax") && <TableHead className="hidden text-right md:table-cell">Tax %</TableHead>}
                  {show("journals") && <TableHead className="hidden md:table-cell">Journals</TableHead>}
                  {show("tags") && allTags.length > 0 && <TableHead className="hidden lg:table-cell">Tags</TableHead>}
                  {show("opening") && <><TableHead className="hidden text-right md:table-cell">Opening Dr</TableHead><TableHead className="hidden text-right md:table-cell">Opening Cr</TableHead></>}
                  {show("trend") && <TableHead className="hidden lg:table-cell">12 months</TableHead>}
                  {sortHead("balance", "Balance", "text-right")}
                  {show("budget") && <TableHead className="hidden text-right md:table-cell">Budget</TableHead>}
                  {comparing && <TableHead className="hidden text-right sm:table-cell">Compared</TableHead>}
                  {comparing && sortHead("change", "Change", "hidden text-right sm:table-cell")}
                  <TableHead className="w-20 pr-4"><span className="sr-only">Actions</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((l) => {
                  if (l.kind === "head") {
                    const extra = (writable ? 1 : 0) + 2 + (show("type") ? 1 : 0) + (show("reconcile") ? 1 : 0) + (show("tax") ? 1 : 0) + (show("journals") ? 1 : 0) + (show("tags") && allTags.length ? 1 : 0) + (show("opening") ? 2 : 0) + (show("trend") ? 1 : 0) + (show("budget") ? 1 : 0) + (comparing ? 2 : 0)
                    // Hidden responsive columns make a fixed colSpan wrong on small screens, so the total sits in the same cell.
                    return (
                      <TableRow key={l.id} className="bg-muted/40 hover:bg-muted/60">
                        <TableCell colSpan={extra + 2} className="px-4">
                          <button type="button" className="flex w-full items-center gap-2 font-semibold" aria-expanded={!collapsed.has(l.id)} onClick={() => setCollapsed(toggle(collapsed, l.id))}>
                            {collapsed.has(l.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                            {l.label} <span className="font-normal text-muted-foreground">({l.count})</span>
                            <Money value={l.total ?? 0} className="ml-auto" />
                          </button>
                        </TableCell>
                      </TableRow>
                    )
                  }
                  const { a, depth } = l
                  const original = byId.get(a.id)!
                  const fixedReconcile = a.is_group || ["asset_receivable", "liability_payable", "asset_cash", "off_balance"].includes(a.detail_type)
                  return (
                    <TableRow key={a.id} className={cn(a.is_group && "bg-muted/40 hover:bg-muted/60", !a.is_active && "opacity-60")} data-state={picked.has(a.id) ? "selected" : undefined}>
                      {writable && (
                        <TableCell className="pl-4">
                          <input type="checkbox" aria-label={`Select ${a.code} ${a.name}`} className="size-4 accent-primary align-middle" checked={picked.has(a.id)} onChange={() => setPicked(toggle(picked, a.id))} />
                        </TableCell>
                      )}
                      <TableCell className={cn("font-mono text-xs", !writable && "pl-4")}>{a.code}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5" style={{ paddingLeft: depth * 16 }}>
                          {a.is_group && (
                            <button type="button" aria-expanded={!collapsed.has(a.id)} aria-label={`${collapsed.has(a.id) ? "Expand" : "Collapse"} ${a.name}`} onClick={() => setCollapsed(toggle(collapsed, a.id))}>
                              {collapsed.has(a.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                            </button>
                          )}
                          <Link href={`${PATH}/${a.id}`} className={cn("hover:underline", a.is_group ? "font-semibold" : "font-medium")}>{a.name}</Link>
                          {a.is_group && a.code_from && <span className="text-xs text-muted-foreground">{a.code_from}–{a.code_to}</span>}
                          {!a.is_active && <Badge variant="outline">Archived</Badge>}
                        </div>
                      </TableCell>
                      {show("type") && <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{a.is_group ? "" : detailType(a.detail_type).label}</TableCell>}
                      {show("reconcile") && (
                        <TableCell className="hidden lg:table-cell">
                          {!a.is_group && (
                            <input
                              type="checkbox" className="size-4 accent-primary align-middle" aria-label={`Allow reconciliation on ${a.name}`}
                              checked={a.allow_reconcile} disabled={!writable || busy || fixedReconcile}
                              onChange={(e) => { const on = e.target.checked; run(() => patchAccounts([a.id], { allow_reconcile: on }), true) }}
                            />
                          )}
                        </TableCell>
                      )}
                      {show("tax") && <TableCell className="hidden text-right tabular-nums md:table-cell">{a.default_tax_rate === null ? "" : Number(a.default_tax_rate)}</TableCell>}
                      {show("journals") && <TableCell className="hidden text-xs text-muted-foreground md:table-cell">{a.is_group ? "" : (a.allowed_voucher_types?.join(", ") ?? "All")}</TableCell>}
                      {show("tags") && allTags.length > 0 && (
                        <TableCell className="hidden lg:table-cell"><div className="flex flex-wrap gap-1">{a.tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</div></TableCell>
                      )}
                      {show("opening") && [a.opening_debit, a.opening_credit].map((v, i) => (
                        <TableCell key={i} className="hidden text-right md:table-cell">{toNumber(v) ? <Money value={v} /> : ""}</TableCell>
                      ))}
                      {show("trend") && <TableCell className="hidden py-0 lg:table-cell">{a.trend && <Sparkline points={a.trend} label={a.name} />}</TableCell>}
                      <TableCell className={cn("text-right", a.is_group && "font-semibold")}>
                        {a.is_group ? <Money value={a.balance} /> : <Link href={`${PATH}/${a.id}#items`} className="hover:underline"><Money value={a.balance} /></Link>}
                      </TableCell>
                      {show("budget") && <TableCell className="hidden text-right md:table-cell"><BudgetCell actual={toNumber(a.balance)} budget={a.budget} /></TableCell>}
                      {comparing && <TableCell className="hidden text-right text-muted-foreground sm:table-cell"><Money value={a.compare ?? 0} className="text-muted-foreground" /></TableCell>}
                      {comparing && <TableCell className="hidden text-right sm:table-cell"><ChangeCell value={change(a)} base={a.compare ?? 0} /></TableCell>}
                      <TableCell className="pr-4">
                        <div className="flex justify-end gap-1">
                          {writable && (
                            <FormDialog
                              title={`Edit ${a.code} · ${a.name}`} action={updateAccount.bind(null, a.id)}
                              trigger={<Button variant="ghost" size="icon-sm" aria-label={`Edit ${a.name}`}><Pencil /></Button>}
                            >
                              <AccountFields account={original} parents={accounts} />
                            </FormDialog>
                          )}
                          <DropdownMenu>
                            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More actions for ${a.name}`}><MoreHorizontal /></Button>} />
                            <DropdownMenuContent align="end" className="w-44">
                              <DropdownMenuItem onClick={() => router.push(`${PATH}/${a.id}`)}>Open account</DropdownMenuItem>
                              {!a.is_group && <DropdownMenuItem onClick={() => router.push(`/reports/ledger?account=${a.id}${ledgerRange}`)}>Ledger report</DropdownMenuItem>}
                              {writable && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem disabled={a.detail_type === "equity_unaffected"} onClick={() => run(() => duplicateAccount(a.id), true)}>Duplicate</DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => run(() => patchAccounts([a.id], { is_active: !a.is_active }), true)}>{a.is_active ? "Archive" : "Unarchive"}</DropdownMenuItem>
                                  <DropdownMenuItem variant="destructive" disabled={isManaged(a) || a.has_postings} onClick={() => setConfirm({ kind: "delete", accounts: [original] })}>Delete</DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>

      {confirm?.kind === "delete" && (
        <ConfirmDialog
          title={confirm.accounts.length === 1 ? `Delete ${confirm.accounts[0].code} · ${confirm.accounts[0].name}?` : `Delete ${confirm.accounts.length} accounts?`}
          description="Accounts with postings, sub-accounts or linked records can't be deleted; archive those instead."
          confirmLabel="Delete" destructive
          action={() => deleteAccounts(confirm.accounts.map((a) => a.id))}
          onClose={() => setConfirm(null)} onDone={clear}
        />
      )}
      {confirm?.kind === "merge" && <MergeDialog accounts={confirm.accounts} onClose={() => setConfirm(null)} onDone={clear} />}
    </div>
  )
}

function ChangeCell({ value, base }: { value: number; base: number }) {
  if (Math.abs(value) < 0.005) return <span className="text-muted-foreground">—</span>
  const Icon = value > 0 ? ArrowUp : ArrowDown
  // No colour: whether a rise is good depends on the account.
  return (
    <span className="inline-flex flex-col items-end leading-tight tabular-nums">
      <span>{formatMoney(value, { currency: false })}</span>
      <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
        <Icon className="size-3" aria-hidden />
        {base === 0 ? "new" : `${Math.abs((value / base) * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`}
      </span>
    </span>
  )
}

function BudgetCell({ actual, budget }: { actual: number; budget?: number | null }) {
  if (budget === null || budget === undefined) return null
  const over = actual > budget
  const pct = budget > 0 ? Math.round((actual / budget) * 100) : null
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <Money value={budget} />
      <span className={cn("text-xs", over ? "font-medium text-destructive" : "text-muted-foreground")}>
        {pct === null ? (over ? "Over budget" : "") : over ? `Over: ${pct}% used` : `${pct}% used`}
      </span>
    </span>
  )
}

/** Side panel with the account-group tree; picking a group limits the list to it. */
function GroupPanel({ accounts, selected, onSelect }: { accounts: AccountRow[]; selected: string | null; onSelect: (id: string | null) => void }) {
  const groups = accounts.filter((a) => a.is_group)
  const item = (id: string | null, label: ReactNode, depth: number) => (
    <button
      type="button" onClick={() => onSelect(id)} aria-pressed={selected === id} style={{ paddingLeft: 10 + depth * 12 }}
      className={cn("w-full truncate rounded-md py-1.5 pr-2 text-left text-sm hover:bg-accent/60", selected === id && "bg-accent font-medium text-accent-foreground")}
    >
      {label}
    </button>
  )
  const branch = (parent: string | null, depth: number): ReactNode =>
    groups.filter((g) => g.parent_id === parent).map((g) => (
      <li key={g.id}>
        {item(g.id, <><span className="font-mono text-xs text-muted-foreground">{g.code}</span> {g.name}</>, depth)}
        {groups.some((c) => c.parent_id === g.id) && <ul>{branch(g.id, depth + 1)}</ul>}
      </li>
    ))
  return (
    <nav aria-label="Account groups" className="hidden xl:block">
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
        <li>{item(null, "All accounts", 0)}</li>
        {branch(null, 0)}
      </ul>
    </nav>
  )
}

