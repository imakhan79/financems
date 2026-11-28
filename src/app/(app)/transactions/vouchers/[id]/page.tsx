import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Ban } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { canWrite, requireProfile } from "@/lib/auth"
import { Money, PageHeader } from "@/components/app/page-header"
import { FormDialog } from "@/components/app/form-dialog"
import { Field } from "@/components/app/form-fields"
import { PrintButton } from "@/components/app/print-button"
import { voidVoucher } from "@/components/app/vouchers/actions"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMoney } from "@/lib/format"
import { INSTRUMENTS, VOUCHER_LABELS, type VoucherRow } from "@/lib/types"

export const metadata: Metadata = { title: "Voucher" }

interface Line {
  id: string
  line_no: number
  debit: string
  credit: string
  narration: string | null
  chart_of_accounts: { code: string; name: string } | null
  entities: { name: string; code: string } | null
}

export default async function VoucherPage({ params, searchParams }: PageProps<"/transactions/vouchers/[id]">) {
  const { id } = await params
  const sp = await searchParams
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const profile = await requireProfile()
  const supabase = await createClient()
  const [vRes, lRes, aRes, invRes, settings] = await Promise.all([
    supabase.from("voucher_register").select("*").eq("id", id).maybeSingle(),
    supabase.from("voucher_lines").select("id, line_no, debit, credit, narration, chart_of_accounts(code, name), entities(name, code)").eq("voucher_id", id).order("line_no"),
    supabase.from("invoice_allocations").select("amount, invoices(id, invoice_no)").eq("voucher_id", id),
    supabase.from("invoices").select("id, invoice_no").eq("voucher_id", id).maybeSingle(),
    supabase.from("company_settings").select("company_name, address, ntn").single(),
  ])
  const v = vRes.data as VoucherRow | null
  if (!v) notFound()
  const lines = (lRes.data ?? []) as unknown as Line[]
  const allocations = (aRes.data ?? []) as unknown as { amount: string; invoices: { id: string; invoice_no: string } | null }[]
  const dr = lines.reduce((s, l) => s + Number(l.debit), 0)
  const cr = lines.reduce((s, l) => s + Number(l.credit), 0)
  const company = settings.data as { company_name: string; address: string | null; ntn: string | null } | null

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={v.voucher_no}
          description={`${VOUCHER_LABELS[v.voucher_type]} voucher · ${formatDate(v.voucher_date)}`}
          breadcrumbs={[{ label: "Accounts Transaction File" }, { label: "Vouchers" }, { label: v.voucher_no }]}
          actions={
            <>
              <PrintButton />
              {canWrite(profile.role) && v.status === "posted" && (
                <FormDialog
                  title={`Void ${v.voucher_no}?`}
                  description="The voucher stays on record but is excluded from every balance and report. This can't be undone."
                  action={voidVoucher.bind(null, v.id)}
                  submitLabel="Void voucher"
                  submitVariant="destructive"
                  successMessage="Voucher voided"
                  trigger={
                    <Button variant="destructive">
                      <Ban /> Void
                    </Button>
                  }
                >
                  <Field label="Reason" htmlFor="reason">
                    <Textarea id="reason" name="reason" required minLength={3} rows={3} placeholder="e.g. Cheque bounced, duplicate entry" />
                  </Field>
                </FormDialog>
              )}
            </>
          }
        />
        {sp.created && <p className="mb-4 rounded-md bg-positive/10 px-4 py-2 text-sm text-positive">Voucher posted.</p>}
      </div>

      <Card className="print:border-0 print:shadow-none">
        <CardContent className="grid gap-6 pt-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-lg font-semibold">{company?.company_name ?? "ABC Enterprise"}</div>
              {company?.address && <div className="text-sm text-muted-foreground">{company.address}</div>}
              {company?.ntn && <div className="text-sm text-muted-foreground">NTN {company.ntn}</div>}
            </div>
            <div className="text-right">
              <div className="text-sm uppercase tracking-wide text-muted-foreground">{VOUCHER_LABELS[v.voucher_type]} Voucher</div>
              <div className="font-mono text-lg font-semibold">{v.voucher_no}</div>
              {v.status === "void" && <Badge variant="destructive">VOID: {v.void_reason}</Badge>}
            </div>
          </div>

          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <Item label="Date" value={formatDate(v.voucher_date)} />
            <Item label="Party" value={v.party_name} />
            <Item label="Cash / bank" value={v.cash_bank_account_name} />
            <Item
              label="Instrument"
              value={v.instrument_type ? `${INSTRUMENTS.find((i) => i.value === v.instrument_type)?.label} ${v.instrument_no ?? ""} ${v.instrument_date ? formatDate(v.instrument_date) : ""}` : null}
            />
            {v.narration && <Item label="Narration" value={v.narration} className="sm:col-span-2 lg:col-span-4" />}
            {invRes.data && (
              <Item label="Invoice" value={<Link className="underline" href={`/transactions/invoices/${invRes.data.id}`}>{invRes.data.invoice_no}</Link>} />
            )}
          </dl>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">#</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Party</TableHead>
                <TableHead className="hidden md:table-cell">Narration</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>{l.line_no}</TableCell>
                  <TableCell>
                    <span className="font-mono text-xs">{l.chart_of_accounts?.code}</span> {l.chart_of_accounts?.name}
                  </TableCell>
                  <TableCell>{l.entities?.name ?? ""}</TableCell>
                  <TableCell className="hidden md:table-cell">{l.narration}</TableCell>
                  <TableCell className="text-right">{Number(l.debit) ? <Money value={l.debit} /> : ""}</TableCell>
                  <TableCell className="text-right">{Number(l.credit) ? <Money value={l.credit} /> : ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={4} className="font-medium">Total</TableCell>
                <TableCell className="text-right font-semibold"><Money value={dr} /></TableCell>
                <TableCell className="text-right font-semibold"><Money value={cr} /></TableCell>
              </TableRow>
            </TableFooter>
          </Table>

          {allocations.length > 0 && (
            <div className="text-sm">
              <div className="mb-1 font-medium">Applied to invoices</div>
              {allocations.map((a) => (
                <div key={a.invoices?.id} className="flex justify-between border-b py-1">
                  <Link href={`/transactions/invoices/${a.invoices?.id}`} className="font-mono text-xs underline">{a.invoices?.invoice_no}</Link>
                  <span className="tabular-nums">{formatMoney(a.amount)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="mt-8 hidden grid-cols-3 gap-8 text-center text-xs text-muted-foreground print:grid">
            {["Prepared by", "Checked by", "Approved by"].map((s) => (
              <div key={s} className="border-t pt-2">{s}</div>
            ))}
          </div>
        </CardContent>
      </Card>
    </>
  )
}

function Item({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value || "—"}</dd>
    </div>
  )
}
