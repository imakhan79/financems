"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { assertWriter } from "@/lib/auth"
import type { ActionState } from "@/lib/types"

const PATH = "/heads-of-accounts/expense-heads"
const category = z.enum(["cost_of_sales", "administrative", "selling_distribution", "financial", "other"])
const budget = z
  .string()
  .transform((v) => (v.trim() === "" ? null : Number(v)))
  .pipe(z.number().min(0, "Budget can't be negative").nullable())
const descr = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === "" ? null : v))

export async function createExpenseHead(_: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = z
    .object({ name: z.string().trim().min(2, "Name is required").max(120), category, monthly_budget: budget, description: descr })
    .safeParse({
      name: fd.get("name") ?? "",
      category: fd.get("category") ?? "",
      monthly_budget: String(fd.get("monthly_budget") ?? ""),
      description: fd.get("description") ?? "",
    })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.rpc("create_expense_head", {
    p_name: parsed.data.name,
    p_category: parsed.data.category,
    p_monthly_budget: parsed.data.monthly_budget,
    p_description: parsed.data.description,
  })
  if (error) return { error: error.message }
  revalidatePath(PATH)
  return { ok: true, message: `${parsed.data.name} added` }
}

export async function updateExpenseHead(id: string, accountId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const denied = await assertWriter()
  if (denied) return { error: denied }
  const parsed = z
    .object({ name: z.string().trim().min(2).max(120), category, monthly_budget: budget, description: descr, is_active: z.boolean() })
    .safeParse({
      name: fd.get("name") ?? "",
      category: fd.get("category") ?? "",
      monthly_budget: String(fd.get("monthly_budget") ?? ""),
      description: fd.get("description") ?? "",
      is_active: fd.get("is_active") === "on",
    })
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { name, is_active, ...head } = parsed.data
  const a = await supabase.from("chart_of_accounts").update({ name, is_active }).eq("id", accountId)
  if (a.error) return { error: a.error.message }
  const h = await supabase.from("expense_heads").update(head).eq("id", id)
  if (h.error) return { error: h.error.message }
  revalidatePath(PATH)
  return { ok: true, message: "Expense head updated" }
}
