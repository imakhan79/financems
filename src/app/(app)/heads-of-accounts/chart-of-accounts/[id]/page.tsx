import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Pencil, ScrollText } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { loadAccounts } from "@/lib/accounts"
import { PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Stat } from "@/components/app/party/party-list"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatMoney, todayISO, toNumber } from "@/lib/format"
import { VOUCHER_LABELS, detailType } from "@/lib/types"
import { AccountFields } from "../account-form"
import { updateAccount } from "../actions"
import { monthStarts, monthsBack, periodRange } from "@/lib/periods"
import { TrendChart } from "./trend-chart"
import { describeChange, type HistoryEntry } from "./history"
import { JournalItems, type JournalItem } from "./journal-items"

export const metadata: Metadata = { title: "Account" }
const LIST = "/heads-of-accounts/chart-of-accounts"
const PAGE = 100

export default async function AccountPage({ params, searchParams }: PageProps<"/heads-of-accounts/chart-of-accounts/[id]">) {
  const [{ id }, sp, profile] = await Promise.all([params, searchParams, requireProfile()])
  const { accounts, error } = await loadAccounts()
  if (error) return <p role="alert" className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
  const account = accounts.find((a) => a.id === id)
  if (!account) notFound()
  const writable = canWrite(profile.role)
  const open = sp.items === "open" && account.allow_reconcile
  const page = Math.max(1, Math.trunc(Number(sp.page)) || 1)

  const supabase = await createClient()
  let query = supabase.from("account_journal_items").select("*", { count: "exact" }).eq("account_id", id)
  if (open) query = query.is("reconciliation_id", null)
  const today = todayISO()
  const settings = await supabase.from("company_settings").select("fiscal_year_start_month").single()
  const year = periodRange("year", today, settings.data?.fiscal_year_start_month ?? 7)!
  const [trend, ytd, head, items, history] = await Promise.all([
    supabase.rpc("account_trends", { p_to: today, p_months: 24, p_account_id: id }),
    supabase
      .rpc("account_insights", { p_from: year.from, p_to: year.to, p_compare_from: monthsBack(year.from, 12), p_compare_to: monthsBack(year.to, 12) })
      .eq("account_id", id),
    supabase.from("expense_heads").select("monthly_budget").eq("account_id", id).maybeSingle(),
    query
      .order("voucher_date", { ascending: false })
      .order("voucher_created_at", { ascending: false })
      .order("voucher_no")
      .order("line_no")
      .range((page - 1) * PAGE, page * PAGE - 1),
    supabase.rpc("account_history", { p_account_id: id }),
  ])
  const points = ((trend.data as { points: (string | number)[] }[] | null)?.[0]?.points ?? []).map(Number)
  const months = monthStarts(today, 12)
  const chart = points.length === 24 ? months.map((month, i) => ({ month, current: points[i + 12], previous: points[i] })) : []
  const ytdRow = (ytd.data as { value: string; compare_value: string | null }[] | null)?.[0]
  const isFlow = account.type === "revenue" || account.type === "expense"
  const children = accounts.filter((a) => a.parent_id === id)
  const parent = accounts.find((a) => a.id === account.parent_id)
  const opening = toNumber(account.opening_debit) - toNumber(account.opening_credit)
  const changes = ((history.data ?? []) as HistoryEntry[])
    .map((h) => ({ h, text: describeChange(h, (pid) => { const p = accounts.find((a) => a.id === pid); return p ? `${p.code} · ${p.name}` : "a deleted group" }) }))
    .filter((c) => c.text.length)

  const facts: [string, React.ReactNode][] = [
    ["Type", detailType(account.detail_type).label],
    ["Group", parent ? <Link key="p" href={`${LIST}/${parent.id}`} className="hover:underline">{parent.code} · {parent.name}</Link> : "None"],
    ...(account.is_group
      ? ([["Code prefixes", account.code_from ? `${account.code_from}–${account.code_to}` : "Not set"]] as [string, React.ReactNode][])
      : ([
          ["Reconciliation", account.allow_reconcile ? "Allowed" : "Not allowed"],
          ["Allowed journals", account.allowed_voucher_types?.map((v) => VOUCHER_LABELS[v]).join(", ") ?? "All"],
          ...(account.type === "revenue" ? [["Default tax", account.default_tax_rate === null ? "Company default" : `${Number(account.default_tax_rate)}%`]] : []),
        ] as [string, React.ReactNode][])),
    ["Tags", account.tags.length ? <span key="t" className="flex flex-wrap gap-1">{account.tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</span> : "None"],
    ["Internal notes", account.description ?? "None"],
  ]

  return (
    <>
      <PageHeader
        title={`${account.code} · ${account.name}`}
        breadcrumbs={[{ label: "Heads of Accounts" }, { label: "Chart of Accounts", href: LIST }, { label: account.code }]}
        actions={
          <>
            {!account.is_active && <Badge variant="outline">Archived</Badge>}
            {!account.is_group && <Link href={`/reports/ledger?account=${id}`} className={buttonVariants({ variant: "outline" })}><ScrollText /> Ledger report</Link>}
            {writable && (
              <FormDialog title={`Edit ${account.code} · ${account.name}`} action={updateAccount.bind(null, id)} trigger={<Button><Pencil /> Edit</Button>}>
                <AccountFields account={account} parents={accounts} />
              </FormDialog>
            )}
          </>
        }
      />
      {!account.is_group && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={isFlow ? "Balance, all time" : "Balance"} value={formatMoney(account.balance)} />
          {ytdRow && (
            <Stat label={isFlow ? "This fiscal year to date" : "One year ago"} value={formatMoney(isFlow ? ytdRow.value : ytdRow.compare_value)} />
          )}
          <Stat label="Opening balance" value={opening ? `${formatMoney(Math.abs(opening))} ${opening > 0 ? "Dr" : "Cr"}` : "—"} />
          <Stat label="Journal items" value={String(account.entry_count)} />
        </div>
      )}
      {chart.length > 0 && (
        <TrendChart data={chart} isFlow={isFlow} budget={head.data?.monthly_budget ? Number(head.data.monthly_budget) : null} name={account.name} />
      )}
      <Card className="mb-6">
        <CardContent>
          <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            {facts.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
        </CardContent>
      </Card>

      {account.is_group ? (
        <section className="mb-6">
          <h2 className="mb-2 text-base font-semibold">Accounts in this group</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {children.map((c) => (
              <li key={c.id}>
                <Link href={`${LIST}/${c.id}`} className="flex gap-3 px-4 py-2 text-sm hover:bg-accent/50"><span className="font-mono text-xs leading-5">{c.code}</span>{c.name}</Link>
              </li>
            ))}
            {!children.length && <li className="px-4 py-6 text-center text-sm text-muted-foreground">No accounts yet.</li>}
          </ul>
        </section>
      ) : (
        <JournalItems
          key={`${open}-${page}`}
          items={(items.data ?? []) as JournalItem[]}
          error={items.error?.message}
          total={items.count ?? 0}
          page={page}
          pageSize={PAGE}
          basePath={`${LIST}/${id}`}
          openOnly={open}
          reconcilable={account.allow_reconcile}
          isReceivable={account.subtype === "accounts_receivable"}
          writable={writable}
        />
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">History</CardTitle></CardHeader>
        <CardContent>
          {changes.length === 0 ? <p className="text-sm text-muted-foreground">No changes recorded.</p> : (
            <ol className="grid gap-3 text-sm">
              {changes.map(({ h, text }) => (
                <li key={h.id}>
                  <div className="text-xs text-muted-foreground">
                    {h.changed_by ?? "System"} · {new Date(h.changed_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi" })}
                  </div>
                  {text.map((t) => <div key={t}>{t}</div>)}
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </>
  )
}
