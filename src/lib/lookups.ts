import "server-only"
import { createClient } from "@/lib/supabase/server"
import type { AccountType, AccountSubtype, EntityType, VoucherType } from "@/lib/types"

export interface AccountOption {
  id: string
  code: string
  name: string
  type: AccountType
  subtype: AccountSubtype | null
  /** null = every journal */
  allowed_voucher_types?: VoucherType[] | null
  default_tax_rate?: string | number | null
}
export interface PartyOption {
  id: string
  code: string
  name: string
  entity_type: EntityType
}
export interface CashBankOption {
  id: string // GL account id
  label: string
  kind: "bank" | "cash"
  balance: string
  /** Next unused number from the registered cheque books. */
  nextCheque?: string
}

/** Lookups shared by voucher and invoice forms. */
export async function loadPostingLookups() {
  const supabase = await createClient()
  const [accounts, parties, balances, banks, cheques] = await Promise.all([
    supabase
      .from("chart_of_accounts")
      .select("id, code, name, type, subtype, allowed_voucher_types")
      .eq("is_active", true)
      .eq("is_group", false)
      .order("code"),
    supabase.from("entities").select("id, code, name, entity_type").eq("is_active", true).in("entity_type", ["vendor", "customer"]).order("name"),
    supabase.from("account_balances").select("id, balance").in("subtype", ["cash", "bank"]),
    supabase.from("bank_accounts_view").select("control_account_id, bank_name, account_number, is_active"),
    supabase.rpc("next_cheque_numbers"),
  ])
  const accs = (accounts.data ?? []) as AccountOption[]
  const bal = new Map((balances.data ?? []).map((b: { id: string; balance: string }) => [b.id, b.balance]))
  const bankRows = (banks.data ?? []) as { control_account_id: string; bank_name: string; account_number: string; is_active: boolean }[]
  const nextCheque = new Map(((cheques.data ?? []) as { account_id: string; next_no: string }[]).map((c) => [c.account_id, c.next_no]))
  const inactiveBanks = new Set(bankRows.filter((b) => !b.is_active).map((b) => b.control_account_id))
  const cashBank: CashBankOption[] = accs
    .filter((a) => (a.subtype === "cash" || a.subtype === "bank") && !inactiveBanks.has(a.id))
    .map((a) => ({ id: a.id, label: `${a.code} · ${a.name}`, kind: a.subtype as "bank" | "cash", balance: bal.get(a.id) ?? "0", nextCheque: nextCheque.get(a.id) }))
  return { accounts: accs, parties: (parties.data ?? []) as PartyOption[], cashBank }
}
