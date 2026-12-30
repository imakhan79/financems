"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import { DETAIL_TYPE_VALUES, type ActionState } from "@/lib/types"
import type { ImportRow } from "@/lib/accounts-csv"

const PATH = "/heads-of-accounts/chart-of-accounts"
const refresh = () => revalidatePath(PATH, "layout")

const code = z.string().trim().regex(/^[0-9]{3,8}$/, "Code must be 3–8 digits")
const name = z.string().trim().min(2, "Name is required").max(120)
const detail_type = z.enum(DETAIL_TYPE_VALUES)
const voucherType = z.enum(["BPV", "CPV", "BRV", "CRV", "JV", "SI", "OB"])
const ids = z.array(z.uuid()).min(1, "Select at least one account").max(1000)
const emptyToNull = (v: string) => (v === "" ? null : v)
const prefix = z.string().trim().regex(/^[0-9]{0,8}$/, "Code prefixes must be digits").transform(emptyToNull)
const tags = z.array(z.string().trim().min(1).max(40)).max(20, "Use at most 20 tags").transform((t) => [...new Set(t)])

const accountSchema = z
  .object({
    code,
    name,
    detail_type,
    parent_id: z.string().transform(emptyToNull).pipe(z.uuid().nullable()),
    description: z.string().trim().max(500).transform(emptyToNull),
    is_active: z.boolean(),
    is_group: z.boolean(),
    code_from: prefix,
    code_to: prefix,
    allow_reconcile: z.boolean(),
    default_tax_rate: z
      .string()
      .transform((v) => (v.trim() === "" ? null : Number(v)))
      .pipe(z.number().min(0, "Tax rate can't be negative").max(100, "Tax rate can't exceed 100%").nullable()),
    allowed_voucher_types: z.array(voucherType).transform((v) => (v.length ? v : null)),
    tags,
  })
  .refine((a) => (a.code_from === null) === (a.code_to === null), "Enter both the start and end of the code prefix range")

function parse(fd: FormData) {
  const s = (k: string) => String(fd.get(k) ?? "")
  return accountSchema.safeParse({
    code: s("code"),
    name: s("name"),
    detail_type: s("detail_type"),
    parent_id: s("parent_id"),
    description: s("description"),
    is_active: fd.get("is_active") === "on",
    is_group: fd.get("is_group") === "on",
    code_from: s("code_from"),
    code_to: s("code_to"),
    allow_reconcile: fd.get("allow_reconcile") === "on",
    default_tax_rate: s("default_tax_rate"),
    allowed_voucher_types: fd.getAll("allowed_voucher_types"),
    tags: s("tags").split(",").map((t) => t.trim()).filter(Boolean),
  })
}

function friendly(e: { message: string; code?: string }) {
  if (e.message.includes("accounts_code_key")) return "An account with this code already exists."
  if (e.message.includes("coa_code_range")) return "The code prefix range must have the same number of digits at both ends, lowest first."
  if (e.code === "23503") return "Some of these accounts have postings, sub-accounts or linked records. Archive them instead."
  if (e.code === "PGRST202") return "The database is missing the chart of accounts update. Apply the 20261230 migrations first."
  return e.message
}

export async function createAccount(_: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = parse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  // The database sets the base type from detail_type; the column just needs a valid value.
  const { error } = await supabase.from("chart_of_accounts").insert({ ...parsed.data, type: "asset" })
  if (error) return { error: friendly(error) }
  refresh()
  return { ok: true, message: `Account ${parsed.data.code} created` }
}

export async function updateAccount(id: string, _: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = parse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error, count } = await supabase.from("chart_of_accounts").update(parsed.data, { count: "exact" }).eq("id", id)
  if (error) return { error: friendly(error) }
  if (!count) return { error: "Account not found." }
  refresh()
  return { ok: true, message: `Account ${parsed.data.code} updated` }
}

export async function deleteAccounts(accountIds: string[]): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = ids.safeParse(accountIds)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  // One statement: either every selected account is deleted or none is.
  const { error, count } = await supabase.from("chart_of_accounts").delete({ count: "exact" }).in("id", parsed.data)
  if (error) return { error: friendly(error) }
  if (!count) return { error: "Account not found or you are not allowed to delete it." }
  refresh()
  return { ok: true, message: count === 1 ? "Account deleted" : `${count} accounts deleted` }
}

const patchSchema = z.union([
  z.strictObject({ is_active: z.boolean() }),
  z.strictObject({ allow_reconcile: z.boolean() }),
  z.strictObject({ detail_type }),
  z.strictObject({ tags }),
])

/** Same change on several accounts, all or nothing. */
export async function patchAccounts(accountIds: string[], patch: z.input<typeof patchSchema>): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const a = ids.safeParse(accountIds)
  if (!a.success) return { error: a.error.issues[0].message }
  const p = patchSchema.safeParse(patch)
  if (!p.success) return { error: "That change is not valid." }
  const supabase = await createClient()
  const { error, count } = await supabase.from("chart_of_accounts").update(p.data, { count: "exact" }).in("id", a.data)
  if (error) return { error: friendly(error) }
  if (!count) return { error: "No accounts were changed." }
  refresh()
  return { ok: true, message: count === 1 ? "Account updated" : `${count} accounts updated` }
}

/** Copies an account's settings under the next free code. */
export async function duplicateAccount(id: string): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const supabase = await createClient()
  const { data: src } = await supabase
    .from("chart_of_accounts")
    .select("code, name, type, detail_type, parent_id, is_group, description, allow_reconcile, allowed_voucher_types, default_tax_rate, tags")
    .eq("id", id)
    .maybeSingle()
  if (!src) return { error: "Account not found." }
  if (src.detail_type === "equity_unaffected") return { error: "There can only be one Current Year Earnings account." }
  const width = src.code.length
  const start = Number(src.code) + 1
  const candidates = Array.from({ length: 200 }, (_, i) => String(start + i).padStart(width, "0")).filter((c) => c.length === width)
  const { data: taken, error: takenError } = await supabase.from("chart_of_accounts").select("code").in("code", candidates)
  if (takenError) return { error: takenError.message }
  const used = new Set((taken ?? []).map((t) => t.code))
  const next = candidates.find((c) => !used.has(c))
  if (!next) return { error: `No free code found after ${src.code}.` }
  const { error } = await supabase.from("chart_of_accounts").insert({ ...src, code: next, name: `${src.name.slice(0, 113)} (copy)` })
  if (error) return { error: friendly(error) }
  refresh()
  return { ok: true, message: `Copied to account ${next}` }
}

export async function mergeAccounts(targetId: string, sourceIds: string[]): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = z.object({ t: z.uuid(), s: ids }).safeParse({ t: targetId, s: sourceIds })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.rpc("merge_accounts", { p_target: parsed.data.t, p_sources: parsed.data.s })
  if (error) return { error: friendly(error) }
  refresh()
  return { ok: true, message: "Accounts merged" }
}

const amount = z.number().min(0, "Opening amounts can't be negative").max(1e15)
const setupSchema = z.object({
  date: z.iso.date("Choose the opening date"),
  rows: z
    .array(z.object({ id: z.uuid().optional(), code, name, detail_type, opening_debit: amount.optional(), opening_credit: amount.optional() }))
    .min(1, "Nothing to save")
    .max(1000),
})
export type SetupInput = z.input<typeof setupSchema>

export async function saveSetup(input: SetupInput): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = setupSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const row = issue.path[0] === "rows" && typeof issue.path[1] === "number" ? input.rows[issue.path[1]] : undefined
    return { error: row ? `${row.code || "New account"}: ${issue.message}` : issue.message }
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("save_account_setup", { p_date: parsed.data.date, p_rows: parsed.data.rows })
  if (error) return { error: friendly(error) }
  refresh()
  return { ok: true, message: `${data} account${data === 1 ? "" : "s"} saved` }
}

const importSchema = z
  .array(
    z.object({
      code,
      name: name.optional(),
      detail_type: detail_type.optional(),
      parent_code: code.optional(),
      is_group: z.boolean().optional(),
      code_from: z.string().max(8).optional(),
      code_to: z.string().max(8).optional(),
      allow_reconcile: z.boolean().optional(),
      default_tax_rate: z.number().min(0).max(100).optional(),
      tags: tags.optional(),
      description: z.string().max(500).optional(),
      is_active: z.boolean().optional(),
    }),
  )
  .min(1, "The file has no accounts")
  .max(2000, "Import at most 2,000 accounts at a time")

export async function importAccounts(rows: ImportRow[]): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = importSchema.safeParse(rows)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { error: typeof issue.path[0] === "number" ? `Account ${rows[issue.path[0]]?.code}: ${issue.message}` : issue.message }
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("import_accounts", { p_rows: parsed.data })
  if (error) return { error: friendly(error) }
  refresh()
  return { ok: true, message: `${data.created} created, ${data.updated} updated` }
}

export async function reconcileItems(lineIds: string[]): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = z.array(z.uuid()).min(2, "Select at least two journal items").max(500).safeParse(lineIds)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("reconcile_lines", { p_line_ids: parsed.data })
  if (error) return { error: friendly(error) }
  refresh()
  return { ok: true, message: `Reconciled as A${data}` }
}

export async function unreconcile(id: string): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const supabase = await createClient()
  const { error } = await supabase.rpc("unreconcile", { p_reconciliation_id: id })
  if (error) return { error: friendly(error) }
  refresh()
  return { ok: true, message: "Reconciliation undone" }
}
