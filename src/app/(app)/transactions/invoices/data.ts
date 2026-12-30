import "server-only"
import { createClient } from "@/lib/supabase/server"
import type { AccountOption, PartyOption } from "@/lib/lookups"

export async function loadInvoiceLookups() {
  const supabase = await createClient()
  const [c, a, s] = await Promise.all([
    supabase.from("entities").select("id, code, name, entity_type, payment_terms_days").eq("entity_type", "customer").eq("is_active", true).order("name"),
    supabase.from("chart_of_accounts").select("id, code, name, type, subtype, allowed_voucher_types, default_tax_rate").eq("type", "revenue").eq("is_group", false).eq("is_active", true).is("subtype", null).order("code"),
    supabase.from("company_settings").select("default_tax_rate, invoice_terms").single(),
  ])
  return {
    customers: (c.data ?? []) as (PartyOption & { payment_terms_days: number })[],
    // Issuing posts an SI voucher, so hide accounts that refuse that journal.
    revenueAccounts: ((a.data ?? []) as AccountOption[]).filter((x) => !x.allowed_voucher_types || x.allowed_voucher_types.includes("SI")),
    defaultTaxRate: Number(s.data?.default_tax_rate ?? 0),
    terms: (s.data?.invoice_terms as string | null) ?? "",
  }
}
