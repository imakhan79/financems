"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import type { ActionState } from "@/lib/types"

const schema = z
  .object({
    id: z.uuid().nullish(),
    customer_id: z.uuid("Choose a customer"),
    invoice_date: z.iso.date(),
    due_date: z.iso.date(),
    notes: z.string().trim().max(1000).default(""),
    terms: z.string().trim().max(1000).default(""),
    lines: z
      .array(
        z.object({
          description: z.string().trim().min(1, "Each line needs a description").max(300),
          revenue_account_id: z.uuid("Choose a revenue account for each line"),
          quantity: z.coerce.number().positive("Quantity must be greater than zero").max(1e9),
          unit_price: z.coerce.number().min(0).max(1e13),
          discount_pct: z.coerce.number().min(0).max(100),
          tax_rate: z.coerce.number().min(0).max(100),
        }),
      )
      .min(1, "Add at least one line"),
  })
  .refine((d) => d.due_date >= d.invoice_date, "Due date can't be before the invoice date")

export async function saveInvoice(_: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  let raw: unknown
  try {
    raw = JSON.parse(String(fd.get("payload") ?? "{}"))
  } catch {
    return { error: "Could not read the form." }
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const d = { ...parsed.data, issue: fd.get("intent") === "issue" }
  const supabase = await createClient()
  const header = { customer_id: d.customer_id, invoice_date: d.invoice_date, due_date: d.due_date, notes: d.notes || null, terms: d.terms || null }

  let id = d.id ?? null
  if (id) {
    const { error } = await supabase.from("invoices").update(header).eq("id", id)
    if (error) return { error: error.message }
    const del = await supabase.from("invoice_lines").delete().eq("invoice_id", id)
    if (del.error) return { error: del.error.message }
  } else {
    const { data, error } = await supabase.from("invoices").insert(header).select("id").single()
    if (error) return { error: error.message }
    id = data.id as string
  }
  const ins = await supabase.from("invoice_lines").insert(d.lines.map((l, i) => ({ ...l, invoice_id: id, line_no: i + 1 })))
  if (ins.error) return { error: ins.error.message }

  if (d.issue) {
    const { error } = await supabase.rpc("issue_invoice", { p_invoice_id: id })
    if (error) {
      revalidatePath("/transactions/invoices")
      return { error: `Saved as draft, but not issued: ${error.message}`, id: id! }
    }
  }
  revalidatePath("/transactions/invoices")
  revalidatePath("/reports/invoices")
  revalidatePath("/dashboard")
  redirect(`/transactions/invoices/${id}`)
}

export async function issueInvoice(id: string): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("issue_invoice", { p_invoice_id: id })
  if (error) return { error: error.message }
  revalidatePath(`/transactions/invoices/${id}`)
  revalidatePath("/transactions/invoices")
  return { ok: true, message: `Issued ${data}` }
}

export async function deleteDraft(id: string): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const supabase = await createClient()
  const { error } = await supabase.from("invoices").delete().eq("id", id).eq("status", "draft")
  if (error) return { error: error.message }
  revalidatePath("/transactions/invoices")
  redirect("/transactions/invoices")
}
