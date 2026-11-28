"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import type { ActionState } from "@/lib/types"

const BASE = "/heads-of-accounts/vendors"
const opt = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
const optUuid = z
  .string()
  .transform((v) => (v === "" ? null : v))
  .pipe(z.uuid().nullable())
const amount = z.coerce
  .number({ error: "Enter an amount" })
  .finite()
  .positive("Amount must be greater than zero")
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "Use at most two decimals")
  .refine((n) => n < 1e15, "Amount is too large")

const profileSchema = z.object({
  name: z.string().trim().min(2, "Vendor name is required").max(160),
  contact_person: opt(),
  email: opt().pipe(z.email("Email looks invalid").nullable()),
  phone: opt(40),
  address: opt(500),
  tax_id: opt(40),
  payment_terms_days: z.coerce.number().int().min(0).max(365),
  default_expense_account_id: optUuid,
  notes: opt(1000),
})

function readProfile(fd: FormData) {
  return {
    name: fd.get("name") ?? "",
    contact_person: fd.get("contact_person") ?? "",
    email: fd.get("email") ?? "",
    phone: fd.get("phone") ?? "",
    address: fd.get("address") ?? "",
    tax_id: fd.get("tax_id") ?? "",
    payment_terms_days: fd.get("payment_terms_days") || 30,
    default_expense_account_id: fd.get("default_expense_account_id") ?? "",
    notes: fd.get("notes") ?? "",
  }
}

function done(vendorId?: string) {
  revalidatePath(BASE)
  if (vendorId) revalidatePath(`${BASE}/${vendorId}`)
  revalidatePath("/dashboard")
}

export async function createVendor(_: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = profileSchema
    .extend({
      code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/, "Code: 2–20 letters, digits or dashes"),
      opening_balance: z.coerce.number().finite().min(0, "Opening payable can't be negative"),
      opening_date: z.iso.date(),
    })
    .safeParse({
      ...readProfile(fd),
      code: fd.get("code") ?? "",
      opening_balance: fd.get("opening_balance") || 0,
      opening_date: fd.get("opening_date") ?? "",
    })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = parsed.data
  const supabase = await createClient()
  const { error } = await supabase.rpc("create_vendor", {
    p_code: d.code,
    p_name: d.name,
    p_contact_person: d.contact_person,
    p_email: d.email,
    p_phone: d.phone,
    p_address: d.address,
    p_tax_id: d.tax_id,
    p_payment_terms_days: d.payment_terms_days,
    p_default_expense_account_id: d.default_expense_account_id,
    p_opening_balance: d.opening_balance,
    p_opening_date: d.opening_date,
    p_notes: d.notes,
  })
  if (error) return { error: error.code === "23505" ? `Vendor code ${d.code} is already in use.` : error.message }
  done()
  return { ok: true, message: `${d.name} added` }
}

export async function updateVendor(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = profileSchema.extend({ is_active: z.boolean() }).safeParse({ ...readProfile(fd), is_active: fd.get("is_active") === "on" })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.from("vendors").update(parsed.data).eq("id", id)
  if (error) return { error: error.message }
  done(id)
  return { ok: true, message: "Vendor updated" }
}

export async function recordBill(vendorId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = z
    .object({
      bill_no: z.string().trim().min(1, "Bill / invoice number is required").max(60),
      bill_date: z.iso.date("Bill date is required"),
      due_date: z
        .string()
        .transform((v) => (v === "" ? null : v))
        .pipe(z.iso.date().nullable()),
      amount,
      expense_account_id: z.uuid("Choose the account to charge"),
      memo: opt(500),
    })
    .refine((d) => !d.due_date || d.due_date >= d.bill_date, "Due date can't be before the bill date")
    .safeParse({
      bill_no: fd.get("bill_no") ?? "",
      bill_date: fd.get("bill_date") ?? "",
      due_date: fd.get("due_date") ?? "",
      amount: fd.get("amount"),
      expense_account_id: fd.get("expense_account_id") ?? "",
      memo: fd.get("memo") ?? "",
    })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = parsed.data
  const supabase = await createClient()
  const { error } = await supabase.rpc("record_vendor_bill", {
    p_vendor_id: vendorId,
    p_bill_no: d.bill_no,
    p_bill_date: d.bill_date,
    p_amount: d.amount,
    p_expense_account_id: d.expense_account_id,
    p_due_date: d.due_date,
    p_memo: d.memo,
  })
  if (error) return { error: error.code === "23505" ? `Bill ${d.bill_no} is already recorded for this vendor.` : error.message }
  done(vendorId)
  return { ok: true, message: `Bill ${d.bill_no} recorded` }
}

export async function recordPayment(vendorId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = z
    .object({
      bank_account_id: z.uuid("Choose the bank account paid from"),
      bill_id: optUuid,
      payment_date: z.iso.date("Payment date is required"),
      amount,
      reference: opt(60),
      memo: opt(500),
    })
    .safeParse({
      bank_account_id: fd.get("bank_account_id") ?? "",
      bill_id: fd.get("bill_id") ?? "",
      payment_date: fd.get("payment_date") ?? "",
      amount: fd.get("amount"),
      reference: fd.get("reference") ?? "",
      memo: fd.get("memo") ?? "",
    })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = parsed.data
  const supabase = await createClient()
  const { error } = await supabase.rpc("record_vendor_payment", {
    p_vendor_id: vendorId,
    p_bank_account_id: d.bank_account_id,
    p_payment_date: d.payment_date,
    p_amount: d.amount,
    p_bill_id: d.bill_id,
    p_reference: d.reference,
    p_memo: d.memo,
  })
  if (error) return { error: error.message }
  done(vendorId)
  return { ok: true, message: "Payment recorded" }
}

/** Voids the journal entry behind a bill or payment by posting its exact reversal. */
export async function voidEntry(vendorId: string, journalEntryId: string, reason: string): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const supabase = await createClient()
  const { error } = await supabase.rpc("void_journal_entry", { p_entry_id: journalEntryId, p_reason: reason })
  if (error) return { error: error.message }
  done(vendorId)
  return { ok: true, message: "Voided. A reversing entry was posted." }
}
