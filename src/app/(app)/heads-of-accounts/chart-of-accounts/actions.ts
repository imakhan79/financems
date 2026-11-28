"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import type { ActionState } from "@/lib/types"

const PATH = "/heads-of-accounts/chart-of-accounts"

const accountSchema = z.object({
  code: z.string().trim().regex(/^[0-9]{3,8}$/, "Code must be 3–8 digits"),
  name: z.string().trim().min(2, "Name is required").max(120),
  type: z.enum(["asset", "liability", "equity", "revenue", "expense"]),
  subtype: z
    .enum(["cash", ""])
    .transform((v) => (v === "" ? null : v)),
  parent_id: z
    .string()
    .transform((v) => (v === "" ? null : v))
    .pipe(z.uuid().nullable()),
  description: z
    .string()
    .trim()
    .max(500)
    .transform((v) => (v === "" ? null : v)),
  is_active: z.boolean(),
  is_group: z.boolean(),
})

function parse(formData: FormData) {
  return accountSchema.safeParse({
    code: formData.get("code") ?? "",
    name: formData.get("name") ?? "",
    type: formData.get("type") ?? "",
    subtype: formData.get("subtype") ?? "",
    parent_id: formData.get("parent_id") ?? "",
    description: formData.get("description") ?? "",
    is_active: formData.get("is_active") === "on",
    is_group: formData.get("is_group") === "on",
  })
}

function friendly(message: string) {
  if (message.includes("accounts_code_key")) return "An account with this code already exists."
  return message
}

export async function createAccount(_: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = parse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.from("chart_of_accounts").insert(parsed.data)
  if (error) return { error: friendly(error.message) }
  revalidatePath(PATH)
  return { ok: true, message: `Account ${parsed.data.code} created` }
}

export async function updateAccount(id: string, _: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = parse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { data: existing } = await supabase.from("chart_of_accounts").select("is_system, subtype, is_group").eq("id", id).single()
  if (!existing) return { error: "Account not found." }
  const payload: Partial<typeof parsed.data> = { ...parsed.data }
  // System-managed accounts keep their classification; only names/notes/status change.
  if (existing.is_system || existing.subtype === "bank" || (existing.subtype !== null && existing.subtype !== "cash")) {
    delete payload.type
    delete payload.subtype
  }
  if (existing.is_system) delete payload.is_group
  const { error } = await supabase.from("chart_of_accounts").update(payload).eq("id", id)
  if (error) return { error: friendly(error.message) }
  revalidatePath(PATH)
  return { ok: true, message: `Account ${parsed.data.code} updated` }
}

export async function deleteAccount(id: string): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const supabase = await createClient()
  const { error, count } = await supabase.from("chart_of_accounts").delete({ count: "exact" }).eq("id", id)
  if (error) {
    if (error.code === "23503")
      return { error: "This account has postings, sub-accounts or linked records. Deactivate it instead." }
    return { error: error.message }
  }
  if (!count) return { error: "Account not found or you are not allowed to delete it." }
  revalidatePath(PATH)
  return { ok: true, message: "Account deleted" }
}
