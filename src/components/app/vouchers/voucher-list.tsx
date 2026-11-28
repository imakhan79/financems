import Link from "next/link"
import { Plus } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { EmptyState, Money, PageHeader } from "@/components/app/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMoney, toNumber } from "@/lib/format"
import type { VoucherRow, VoucherType } from "@/lib/types"

export async function VoucherList({
  title,
  description,
  types,
  newHref,
  searchParams,
}: {
  title: string
  description: string
  types: VoucherType[]
  newHref: string
  searchParams: Record<string, string | string[] | undefined>
}) {
  const profile = await requireProfile()
  const str = (k: string) => (typeof searchParams[k] === "string" ? (searchParams[k] as string) : "")
  const from = /^\d{4}-\d{2}-\d{2}$/.test(str("from")) ? str("from") : ""
  const to = /^\d{4}-\d{2}-\d{2}$/.test(str("to")) ? str("to") : ""
  const type = types.includes(str("type") as VoucherType) ? (str("type") as VoucherType) : ""
  const q = str("q").trim()

  const supabase = await createClient()
  let query = supabase.from("voucher_register").select("*").in("voucher_type", type ? [type] : types)
  if (from) query = query.gte("voucher_date", from)
  if (to) query = query.lte("voucher_date", to)
  if (q) query = query.or(`voucher_no.ilike.%${q.replace(/[%,()]/g, "")}%,narration.ilike.%${q.replace(/[%,()]/g, "")}%`)
  const { data, error } = await query.order("voucher_date", { ascending: false }).order("voucher_no", { ascending: false }).limit(200)
  const rows = (data ?? []) as VoucherRow[]
  const total = rows.filter((r) => r.status === "posted").reduce((s, r) => s + toNumber(r.total_amount), 0)

  return (
    <>
      <PageHeader
        title={title}
        description={description}
        breadcrumbs={[{ label: "Accounts Transaction File" }, { label: title }]}
        actions={
          canWrite(profile.role) && (
            <Link href={newHref} className={buttonVariants()}>
              <Plus /> New voucher
            </Link>
          )
        }
      />
      <form className="mb-4 flex flex-wrap items-end gap-2" role="search">
        {types.length > 1 && (
          <label className="grid gap-1 text-xs text-muted-foreground">
            Type
            <select name="type" defaultValue={type} className="h-8 rounded-lg border bg-transparent px-2 text-sm text-foreground">
              <option value="">All</option>
              {types.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
        )}
        <label className="grid gap-1 text-xs text-muted-foreground">From<Input type="date" name="from" defaultValue={from} /></label>
        <label className="grid gap-1 text-xs text-muted-foreground">To<Input type="date" name="to" defaultValue={to} /></label>
        <label className="grid gap-1 text-xs text-muted-foreground">Search<Input name="q" defaultValue={q} placeholder="Voucher no. or narration" className="w-56" /></label>
        <button className={buttonVariants({ variant: "outline" })}>Filter</button>
        <span className="ml-auto text-sm text-muted-foreground">{rows.length} vouchers · {formatMoney(total)}</span>
      </form>
      {error && <p className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}
      {rows.length === 0 ? (
        <EmptyState title="No vouchers found" description="Post a voucher or change the filters." />
      ) : (
        <Card className="overflow-hidden p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Voucher no.</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Party</TableHead>
                <TableHead className="hidden lg:table-cell">Cash / bank</TableHead>
                <TableHead className="hidden md:table-cell">Narration</TableHead>
                <TableHead className="pr-4 text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((v) => (
                <TableRow key={v.id} className={v.status === "void" ? "opacity-50" : ""}>
                  <TableCell className="pl-4">
                    <Link href={`/transactions/vouchers/${v.id}`} className="font-mono text-xs font-medium hover:underline">
                      {v.voucher_no}
                    </Link>
                    {v.status === "void" && <Badge variant="outline" className="ml-2">Void</Badge>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(v.voucher_date)}</TableCell>
                  <TableCell>{v.party_name ?? "—"}</TableCell>
                  <TableCell className="hidden lg:table-cell">{v.cash_bank_account_name ?? "—"}</TableCell>
                  <TableCell className="hidden max-w-72 truncate md:table-cell">{v.narration}</TableCell>
                  <TableCell className="pr-4 text-right"><Money value={v.total_amount} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  )
}
