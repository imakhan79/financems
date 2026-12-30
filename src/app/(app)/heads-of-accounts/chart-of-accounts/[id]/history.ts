import { DETAIL_TYPES } from "@/lib/types"

export interface HistoryEntry {
  id: number
  action: "insert" | "update" | "delete" | "merge"
  changed_at: string
  changed_by: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
}

const LABELS: Record<string, string> = {
  code: "Code", name: "Name", detail_type: "Type", parent_id: "Group", is_group: "Account group", code_from: "Prefix from", code_to: "Prefix to",
  allow_reconcile: "Allow reconciliation", allowed_voucher_types: "Allowed journals", default_tax_rate: "Default tax %", tags: "Tags",
  description: "Internal notes", is_active: "Active",
}

/** Turns one audit row into readable "Field: old → new" lines; empty when nothing visible changed. */
export function describeChange(h: HistoryEntry, groupName: (id: string) => string): string[] {
  if (h.action === "insert") return ["Account created"]
  if (h.action === "merge") return [`Merged in: ${((h.new_data?.merged as string[]) ?? []).join(", ")}`]
  const text = (key: string, v: unknown): string => {
    if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) return "none"
    if (typeof v === "boolean") return v ? "yes" : "no"
    if (key === "parent_id") return groupName(String(v))
    if (key === "detail_type") return DETAIL_TYPES.find((d) => d.value === v)?.label ?? String(v)
    return Array.isArray(v) ? v.join(", ") : String(v)
  }
  return Object.keys(LABELS)
    // Columns missing from older rows were added later; that isn't a change someone made.
    .filter((k) => h.old_data && h.new_data && k in h.old_data && JSON.stringify(h.old_data[k]) !== JSON.stringify(h.new_data[k]))
    .map((k) => `${LABELS[k]}: ${text(k, h.old_data![k])} → ${text(k, h.new_data![k])}`)
}
