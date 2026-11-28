import type { ReactNode } from "react"
import { PageHeader } from "@/components/app/page-header"
import { PrintButton } from "@/components/app/print-button"
import { buttonVariants } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/server"

export function dateParam(v: string | string[] | undefined, fallback: string) {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fallback
}

export async function fiscalYearStart(today: string) {
  const supabase = await createClient()
  const { data } = await supabase.rpc("fiscal_year_start", { p_date: today })
  return (data as string | null) ?? `${today.slice(0, 4)}-01-01`
}

/** Read-only report frame: title, GET filter form, printable body. */
export function ReportShell({
  title,
  subtitle,
  filters,
  children,
}: {
  title: string
  subtitle: string
  filters: ReactNode
  children: ReactNode
}) {
  return (
    <>
      <div className="print:hidden">
        <PageHeader title={title} breadcrumbs={[{ label: "Reports" }, { label: title }]} actions={<PrintButton />} />
        <form className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3" role="search">
          {filters}
          <button className={buttonVariants()}>Run report</button>
        </form>
      </div>
      <div className="mb-4 hidden print:block">
        <div className="text-lg font-semibold">ABC Enterprise — {title}</div>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">{subtitle}</p>
      {children}
    </>
  )
}

export function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-xs font-medium text-muted-foreground">
      {label}
      {children}
    </label>
  )
}

export const filterInput =
  "h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
