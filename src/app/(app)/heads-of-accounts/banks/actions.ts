"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import type { ActionState } from "@/lib/types"

const PATH = "/heads-of-accounts/banks"
const opt = z
  .string()
  .trim()
  .max(120)
  .transform((v) => (v === "" ? null : v))

const details = z.object({
  bank_name: z.string().trim().min(2, "Bank name is required").max(120),
  account_title: z.string().trim().min(2, "Account title is required").max(160),
  account_number: z.string().trim().min(4, "Account number is required").max(40),
  iban: opt.pipe(
    z
      .string()
      .regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,30}$/, "IBAN looks invalid (no spaces, e.g. PK36SCBL0000001123456702)")
      .nullable(),
  ),
  branch: opt,
  swift_code: opt.pipe(
    z
      .string()
      .regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/, "SWIFT/BIC must be 8 or 11 characters")
      .nullable(),
  ),
})

const createSchema = details.extend({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code"),
  opening_balance: z.coerce.number().finite().refine((n) => Math.abs(n) < 1e15, "Amount is too large"),
  opening_date: z.iso.date("Opening date is required"),
})

const upper = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.replace(/\s+/g, "").toUpperCase() : "")

export async function createBankAccount(_: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = createSchema.safeParse({
    bank_name: formData.get("bank_name") ?? "",
    account_title: formData.get("account_title") ?? "",
    account_number: formData.get("account_number") ?? "",
    iban: upper(formData.get("iban")),
    branch: formData.get("branch") ?? "",
    swift_code: upper(formData.get("swift_code")),
    currency: formData.get("currency") ?? "PKR",
    opening_balance: formData.get("opening_balance") || 0,
    opening_date: formData.get("opening_date") ?? "",
  })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = parsed.data
  const supabase = await createClient()
  const { error } = await supabase.rpc("create_bank_account", {
    p_bank_name: d.bank_name,
    p_account_title: d.account_title,
    p_account_number: d.account_number,
    p_iban: d.iban,
    p_branch: d.branch,
    p_swift_code: d.swift_code,
    p_currency: d.currency,
    p_opening_balance: d.opening_balance,
    p_opening_date: d.opening_date,
  })
  if (error) {
    if (error.code === "23505") return { error: "This bank account number is already registered." }
    return { error: error.message }
  }
  revalidatePath(PATH)
  revalidatePath("/dashboard")
  return { ok: true, message: `${d.bank_name} account added` }
}

export async function updateBankAccount(id: string, _: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = details.extend({ is_active: z.boolean() }).safeParse({
    bank_name: formData.get("bank_name") ?? "",
    account_title: formData.get("account_title") ?? "",
    account_number: formData.get("account_number") ?? "",
    iban: upper(formData.get("iban")),
    branch: formData.get("branch") ?? "",
    swift_code: upper(formData.get("swift_code")),
    is_active: formData.get("is_active") === "on",
  })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { is_active, ...bank } = parsed.data
  const { error } = await supabase.from("bank_details").update(bank).eq("entity_id", id)
  if (error) return { error: error.code === "23505" ? "This bank account number is already registered." : error.message }
  const ent = await supabase.from("entities").update({ is_active, name: `${bank.bank_name} - ${bank.account_number.slice(-4)}` }).eq("id", id)
  if (ent.error) return { error: ent.error.message }
  revalidatePath(PATH)
  return { ok: true, message: "Bank details updated" }
}
