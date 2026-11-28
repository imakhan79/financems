"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import type { ActionState } from "@/lib/types"

const opt = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))

const profile = z.object({
  name: z.string().trim().min(2, "Name is required").max(160),
  contact_person: opt(),
  email: opt().pipe(z.email("Email looks invalid").nullable()),
  phone: opt(40),
  address: opt(500),
  ntn: opt(40),
  strn: opt(40),
  payment_terms_days: z.coerce.number().int().min(0).max(365),
  credit_limit: z
    .string()
    .transform((v) => (v.trim() === "" ? null : Number(v)))
    .pipe(z.number().min(0, "Credit limit can't be negative").nullable()),
  notes: opt(1000),
})

function read(fd: FormData) {
  return {
    name: fd.get("name") ?? "",
    contact_person: fd.get("contact_person") ?? "",
    email: fd.get("email") ?? "",
    phone: fd.get("phone") ?? "",
    address: fd.get("address") ?? "",
    ntn: fd.get("ntn") ?? "",
    strn: fd.get("strn") ?? "",
    payment_terms_days: fd.get("payment_terms_days") || 30,
    credit_limit: String(fd.get("credit_limit") ?? ""),
    notes: fd.get("notes") ?? "",
  }
}

const base = (t: "vendor" | "customer") => `/heads-of-accounts/${t === "vendor" ? "vendors" : "customers"}`

export async function createParty(type: "vendor" | "customer", _: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = profile
    .extend({
      code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/, "Code: 2–20 letters, digits or dashes"),
      opening_balance: z.coerce.number().finite().min(0, "Opening balance can't be negative"),
      opening_date: z.iso.date(),
    })
    .safeParse({ ...read(fd), code: fd.get("code") ?? "", opening_balance: fd.get("opening_balance") || 0, opening_date: fd.get("opening_date") ?? "" })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = parsed.data
  const supabase = await createClient()
  const { error } = await supabase.rpc("create_party", {
    p_entity_type: type,
    p_code: d.code,
    p_name: d.name,
    p_contact_person: d.contact_person,
    p_email: d.email,
    p_phone: d.phone,
    p_address: d.address,
    p_ntn: d.ntn,
    p_strn: d.strn,
    p_payment_terms_days: d.payment_terms_days,
    p_credit_limit: d.credit_limit,
    p_opening_balance: d.opening_balance,
    p_opening_date: d.opening_date,
    p_notes: d.notes,
  })
  if (error) return { error: error.code === "23505" ? `Code ${d.code} is already in use.` : error.message }
  revalidatePath(base(type))
  revalidatePath("/dashboard")
  return { ok: true, message: `${d.name} added` }
}

export async function updateParty(type: "vendor" | "customer", id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = profile.extend({ is_active: z.boolean() }).safeParse({ ...read(fd), is_active: fd.get("is_active") === "on" })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.from("entities").update(parsed.data).eq("id", id).eq("entity_type", type)
  if (error) return { error: error.message }
  revalidatePath(base(type))
  revalidatePath(`${base(type)}/${id}`)
  return { ok: true, message: "Saved" }
}
