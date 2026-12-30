"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import { ibanValid, MAX_LINES } from "@/lib/bank-statement"
import { BANK_ACCOUNT_TYPES, type ActionState } from "@/lib/types"

const PATH = "/heads-of-accounts/banks"
type Db = Awaited<ReturnType<typeof createClient>>
type DbError = { message: string; code?: string } | null

/** Checks write access, runs one change and refreshes the bank pages. */
async function change(message: string, run: (db: Db) => PromiseLike<{ error: DbError }>, duplicate = "That is already registered."): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const { error } = await run(await createClient())
  if (error) return { error: error.code === "23505" ? duplicate : error.message }
  revalidatePath(PATH, "layout")
  revalidatePath("/dashboard")
  return { ok: true, message }
}

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : (v ?? null))
const opt = (max = 120) => z.preprocess(blankToNull, z.string().trim().max(max).nullable())
const compactUpper = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, "").toUpperCase() || null : null)
const optDate = z.preprocess(blankToNull, z.iso.date("Enter a valid date").nullable())
const optAmount = z.preprocess(blankToNull, z.coerce.number("Enter a valid amount").positive("Limits must be more than zero").max(1e14).nullable())
const amountOrZero = z.preprocess((v) => blankToNull(v) ?? 0, z.coerce.number("Enter a valid amount").min(0, "Enter limits as positive amounts").max(1e14))
const id5 = (label: string) => z.preprocess(compactUpper, z.string().regex(/^[A-Z0-9]{2,5}$/, `${label} must be 2–5 letters or digits`).nullable())

const details = z.object({
  bank_name: z.string().trim().min(2, "Bank name is required").max(120),
  account_title: z.string().trim().min(2, "Account title is required").max(160),
  account_number: z.string().trim().min(4, "Account number is required").max(40),
  iban: z.preprocess(compactUpper, z.string().regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,30}$/, "IBAN looks invalid, e.g. PK36SCBL0000001123456702").nullable()),
  swift_code: z.preprocess(compactUpper, z.string().regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/, "SWIFT/BIC must be 8 or 11 characters").nullable()),
  branch: opt(),
  house_bank: id5("House bank ID"),
  account_ref: id5("Account ID"),
  account_type: z.enum(BANK_ACCOUNT_TYPES.map((t) => t.value)),
  country: z.preprocess(compactUpper, z.string("Country is required").regex(/^[A-Z]{2}$/, "Use a 2-letter country code")),
  bank_key: opt(40),
  city: opt(80),
  contact_name: opt(),
  contact_phone: opt(40),
  contact_email: z.preprocess(blankToNull, z.email("Contact email looks invalid").nullable()),
  opened_on: optDate,
  overdraft_limit: amountOrZero,
  minimum_balance: amountOrZero,
  payment_limit: optAmount,
  notes: opt(1000),
})
const opening = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code"),
  opening_balance: z.coerce.number("Enter a valid opening balance").refine((n) => Math.abs(n) < 1e15, "Amount is too large"),
  opening_date: z.iso.date("Opening date is required"),
})
const DUPLICATE = "This account number, or this house bank and account ID, is already registered."

export async function createBankAccount(_: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = details.extend(opening.shape).safeParse(Object.fromEntries(fd))
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = parsed.data
  if (d.iban && !ibanValid(d.iban)) return { error: "The IBAN's check digits don't match. Check it for a typing mistake." }
  return change(`${d.bank_name} account added`, (db) => db.rpc("save_bank_account", { p_id: null, p: d }), DUPLICATE)
}

export async function updateBankAccount(id: string, savedIban: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = details.safeParse(Object.fromEntries(fd))
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = parsed.data
  // An IBAN saved before this check existed must not block other edits.
  if (d.iban && d.iban !== savedIban && !ibanValid(d.iban)) return { error: "The IBAN's check digits don't match. Check it for a typing mistake." }
  return change("Bank details updated", (db) => db.rpc("save_bank_account", { p_id: id, p: { ...d, is_active: fd.get("is_active") === "on" } }), DUPLICATE)
}

export async function closeBankAccount(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const date = z.iso.date().safeParse(fd.get("closed_on"))
  if (!date.success) return { error: "Enter the closing date" }
  return change("Bank account closed", (db) => db.rpc("close_bank_account", { p_id: id, p_closed_on: date.data }))
}
export async function reopenBankAccount(id: string): Promise<ActionState> {
  return change("Bank account reopened", (db) => db.rpc("close_bank_account", { p_id: id, p_closed_on: null }))
}

const signatory = z
  .object({
    name: z.string().trim().min(2, "Name is required").max(120),
    designation: opt(),
    signing_rule: z.enum(["singly", "jointly"]),
    payment_limit: optAmount,
    valid_from: z.iso.date("Enter the start date"),
    valid_to: optDate,
  })
  .refine((s) => !s.valid_to || s.valid_to >= s.valid_from, "The end date is before the start date")
export async function saveSignatory(entityId: string, id: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  const p = signatory.safeParse(Object.fromEntries(fd))
  if (!p.success) return { error: p.error.issues[0].message }
  return change("Signatory saved", (db) =>
    id ? db.from("bank_signatories").update(p.data).eq("id", id) : db.from("bank_signatories").insert({ ...p.data, entity_id: entityId }))
}
export async function deleteSignatory(id: string): Promise<ActionState> {
  return change("Signatory removed", (db) => db.from("bank_signatories").delete().eq("id", id))
}

const chequeNo = z.string().trim().regex(/^\d{1,15}$/, "Cheque numbers can only contain digits")
export async function addChequeLot(entityId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const p = z.object({ first: chequeNo, last: chequeNo, received_on: z.iso.date("Enter the date received"), note: opt() }).safeParse(Object.fromEntries(fd))
  if (!p.success) return { error: p.error.issues[0].message }
  const first = Number(p.data.first), last = Number(p.data.last)
  if (first < 1 || last < first) return { error: "The last number must be the same as or after the first" }
  if (last - first >= 10000) return { error: "A cheque book can have at most 10,000 cheques" }
  return change("Cheque book added", (db) =>
    db.from("bank_cheque_lots").insert({ entity_id: entityId, first_no: first, last_no: last, digits: p.data.first.length, received_on: p.data.received_on, note: p.data.note }))
}
export async function deleteChequeLot(id: string): Promise<ActionState> {
  return change("Cheque book removed", (db) => db.from("bank_cheque_lots").delete().eq("id", id))
}
export async function cancelCheque(entityId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const p = z.object({ cheque_no: chequeNo, reason: z.string().trim().min(3, "Give a reason").max(200) }).safeParse(Object.fromEntries(fd))
  if (!p.success) return { error: p.error.issues[0].message }
  if (Number(p.data.cheque_no) < 1) return { error: "Enter the cheque number" }
  return change("Cheque cancelled", (db) => db.from("bank_cheque_voids").insert({ entity_id: entityId, cheque_no: Number(p.data.cheque_no), reason: p.data.reason }), "This cheque is already cancelled.")
}
export async function restoreCheque(id: string): Promise<ActionState> {
  return change("Cheque can be used again", (db) => db.from("bank_cheque_voids").delete().eq("id", id))
}

const statement = z.object({
  statement_no: z.string().trim().min(1, "Enter a statement number").max(40),
  from: z.iso.date("Enter the start date"),
  to: z.iso.date("Enter the end date"),
  opening: z.number("Enter the opening balance"),
  closing: z.number("Enter the closing balance"),
  source: z.enum(["csv", "mt940"]),
  lines: z
    .array(z.object({ date: z.iso.date(), description: z.string().max(500), reference: z.string().max(100), amount: z.number().refine((n) => n !== 0) }))
    .min(1, "The statement has no lines")
    .max(MAX_LINES),
})
export async function importStatement(entityId: string, input: unknown): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const p = statement.safeParse(input)
  if (!p.success) return { error: p.error.issues[0].message }
  const d = p.data
  if (d.to < d.from) return { error: "The end date is before the start date" }
  const db = await createClient()
  const { data, error } = await db.rpc("import_bank_statement", {
    p_entity_id: entityId, p_statement_no: d.statement_no, p_from: d.from, p_to: d.to,
    p_opening: d.opening, p_closing: d.closing, p_source: d.source, p_lines: d.lines,
  })
  if (error) return { error: error.code === "23505" ? `Statement ${d.statement_no} is already imported for this account.` : error.message }
  // The import stands even if automatic matching fails; it can be run again on the statement page.
  await db.rpc("auto_match_statement", { p_statement_id: data })
  revalidatePath(PATH, "layout")
  redirect(`${PATH}/${entityId}/statements/${data}`)
}
export async function deleteStatement(entityId: string, id: string): Promise<ActionState> {
  const res = await change("Statement deleted", (db) => db.rpc("delete_bank_statement", { p_id: id }))
  if (res.error) return res
  redirect(`${PATH}/${entityId}?tab=statements`)
}
export async function autoMatch(id: string): Promise<ActionState> {
  let n = 0
  const res = await change("", async (db) => {
    const r = await db.rpc("auto_match_statement", { p_statement_id: id })
    n = r.data ?? 0
    return r
  })
  return res.error ? res : { ok: true, message: n ? `${n} ${n === 1 ? "line" : "lines"} matched` : "No certain matches found. Match the rest by hand." }
}
export async function matchLine(lineId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const ids = z.array(z.uuid()).min(1, "Tick at least one entry").safeParse(fd.getAll("entry"))
  if (!ids.success) return { error: ids.error.issues[0].message }
  return change("Matched", (db) => db.rpc("match_statement_line", { p_line_id: lineId, p_voucher_line_ids: ids.data }))
}
export async function unmatchLine(lineId: string): Promise<ActionState> {
  return change("Match removed", (db) => db.rpc("unmatch_statement_line", { p_line_id: lineId }))
}
export async function postLine(lineId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const p = z
    .object({ account_id: z.uuid("Choose an account"), entity_id: z.preprocess(blankToNull, z.uuid().nullable()), narration: z.string().trim().min(3, "Describe the entry").max(300) })
    .safeParse(Object.fromEntries(fd))
  if (!p.success) return { error: p.error.issues[0].message }
  return change("Voucher posted and matched", (db) =>
    db.rpc("post_statement_line", { p_line_id: lineId, p_account_id: p.data.account_id, p_entity_id: p.data.entity_id ?? null, p_narration: p.data.narration }))
}
