"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import type { ActionState } from "@/lib/types"

const money = z.coerce.number().finite().min(0).max(1e14)
const uuidOrNull = z
  .string()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(z.uuid().nullable())

const payloadSchema = z.object({
  voucher_type: z.enum(["BPV", "CPV", "BRV", "CRV", "JV"]),
  voucher_date: z.iso.date("Voucher date is required"),
  cash_bank_account_id: uuidOrNull,
  entity_id: uuidOrNull,
  narration: z.string().trim().max(500).optional().default(""),
  instrument_type: z.enum(["cheque", "online_transfer", "pay_order", "cash", "other"]).nullish(),
  instrument_no: z.string().trim().max(60).optional().default(""),
  instrument_date: z
    .string()
    .nullish()
    .transform((v) => (v ? v : null)),
  lines: z
    .array(
      z.object({
        account_id: z.uuid("Every line needs an account"),
        entity_id: uuidOrNull,
        debit: money,
        credit: money,
        narration: z.string().trim().max(300).optional().default(""),
      }),
    )
    .min(1, "Add at least one line"),
  allocations: z.array(z.object({ invoice_id: z.uuid(), amount: money.positive() })).default([]),
})

const LIST: Record<string, string> = {
  BPV: "/transactions/payment-vouchers",
  CPV: "/transactions/payment-vouchers",
  BRV: "/transactions/receipt-vouchers",
  CRV: "/transactions/receipt-vouchers",
  JV: "/transactions/journal-vouchers",
}

export async function postVoucher(_: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  let raw: unknown
  try {
    raw = JSON.parse(String(fd.get("payload") ?? "{}"))
  } catch {
    return { error: "Could not read the form. Please try again." }
  }
  const parsed = payloadSchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = parsed.data
  const lines = d.lines.filter((l) => l.debit > 0 || l.credit > 0)
  if (!lines.length) return { error: "Enter an amount on at least one line" }
  if (d.voucher_type === "JV") {
    const dr = lines.reduce((s, l) => s + Math.round(l.debit * 100), 0)
    const cr = lines.reduce((s, l) => s + Math.round(l.credit * 100), 0)
    if (dr !== cr) return { error: `Debits and credits differ by ${((dr - cr) / 100).toFixed(2)}` }
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("post_voucher", {
    p_voucher_type: d.voucher_type,
    p_voucher_date: d.voucher_date,
    p_lines: lines.map((l) => ({ ...l, narration: l.narration || null })),
    p_cash_bank_account_id: d.cash_bank_account_id,
    p_entity_id: d.entity_id,
    p_narration: d.narration || null,
    p_instrument_type: d.instrument_type ?? null,
    p_instrument_no: d.instrument_no || null,
    p_instrument_date: d.instrument_date,
    p_allocations: d.allocations,
  })
  if (error) return { error: error.message }
  revalidatePath(LIST[d.voucher_type])
  revalidatePath("/dashboard")
  redirect(`/transactions/vouchers/${data}?created=1`)
}

export async function voidVoucher(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const reason = String(fd.get("reason") ?? "").trim()
  if (reason.length < 3) return { error: "Give a reason (at least 3 characters)" }
  const supabase = await createClient()
  const { error } = await supabase.rpc("void_voucher", { p_voucher_id: id, p_reason: reason })
  if (error) return { error: error.message }
  revalidatePath(`/transactions/vouchers/${id}`)
  Object.values(LIST).forEach((p) => revalidatePath(p))
  revalidatePath("/transactions/invoices")
  return { ok: true, message: "Voucher voided" }
}
