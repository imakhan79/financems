import { DETAIL_TYPES, type AccountRow, type DetailType } from "@/lib/types"

/** One row for the import_accounts database function; absent keys leave existing values alone. */
export interface ImportRow {
  code: string
  name?: string
  detail_type?: DetailType
  parent_code?: string
  is_group?: boolean
  code_from?: string
  code_to?: string
  allow_reconcile?: boolean
  default_tax_rate?: number
  tags?: string[]
  description?: string
  is_active?: boolean
}

const HEADERS = ["Code", "Account Name", "Type", "Parent Code", "Group", "Code Prefix From", "Code Prefix To", "Allow Reconciliation", "Default Tax %", "Tags", "Internal Notes", "Active"]

// The import ignores the balance column that the export adds after these.
/** Quote for CSV; a leading ' stops spreadsheets from running text as a formula. */
function cell(v: string) {
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}
const uncell = (v: string) => v.replace(/^'(?=[=+\-@\t\r])/, "").trim()

export function accountsToCsv(rows: AccountRow[], all: AccountRow[], period?: string) {
  const codeOf = new Map(all.map((a) => [a.id, a.code]))
  const yes = (b: boolean) => (b ? "Yes" : "No")
  const lines = rows.map((a) =>
    [
      a.code, a.name, DETAIL_TYPES.find((d) => d.value === a.detail_type)?.label ?? a.detail_type,
      a.parent_id ? (codeOf.get(a.parent_id) ?? "") : "", yes(a.is_group), a.code_from ?? "", a.code_to ?? "",
      yes(a.allow_reconcile), a.default_tax_rate === null ? "" : String(Number(a.default_tax_rate)), a.tags.join("; "), a.description ?? "", yes(a.is_active),
    ].map(cell).concat(a.is_group ? "" : String(Number(a.balance))).join(","),
  )
  // BOM so Excel reads UTF-8.
  return "\uFEFF" + [[...HEADERS, cell(period ? `Balance ${period}` : "Balance")].join(","), ...lines].join("\r\n")
}

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "")
  const first = src.slice(0, src.search(/\r?\n|$/))
  const sep = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ","
  const rows: string[][] = []
  let row: string[] = []
  let cur = ""
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cur += '"'; i++ }
      else if (c === '"') quoted = false
      else cur += c
    } else if (c === '"' && cur === "") quoted = true
    else if (c === sep) { row.push(cur); cur = "" }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++
      row.push(cur); rows.push(row); row = []; cur = ""
    } else cur += c
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim() !== ""))
}

const ALIASES: Record<string, keyof ImportRow> = {
  code: "code", "account code": "code",
  name: "name", "account name": "name",
  type: "detail_type", "account type": "detail_type", account_type: "detail_type",
  "parent code": "parent_code", parent: "parent_code",
  group: "is_group", "is group": "is_group",
  "code prefix from": "code_from", "code prefix to": "code_to",
  "allow reconciliation": "allow_reconcile", reconcile: "allow_reconcile",
  "default tax %": "default_tax_rate", tags: "tags", tag_ids: "tags",
  "internal notes": "description", description: "description", note: "description",
  active: "is_active",
}
const LABELS = new Map<string, DetailType>(DETAIL_TYPES.flatMap((d) => [[d.label.toLowerCase(), d.value], [d.value, d.value]] as [string, DetailType][]))

/** Maps a CSV (our export, or Odoo's account export) to import rows, collecting readable errors. */
export function readAccountsCsv(text: string): { rows: ImportRow[]; errors: string[] } {
  const [head, ...body] = parseCsv(text)
  if (!head) return { rows: [], errors: ["The file is empty."] }
  const cols = head.map((h) => ALIASES[h.trim().toLowerCase()])
  if (!cols.includes("code")) return { rows: [], errors: ['The first row must be headers and include a "Code" column.'] }
  if (!body.length) return { rows: [], errors: ["The file has headers but no accounts."] }
  const errors: string[] = []
  const seen = new Set<string>()
  const rows = body.map((r, i) => {
    const row: ImportRow = { code: "" }
    const bad = (m: string) => errors.push(`Line ${i + 2}: ${m}`)
    cols.forEach((key, c) => {
      const v = uncell(r[c] ?? "")
      if (!key || v === "") return
      if (key === "detail_type") {
        const t = LABELS.get(v.toLowerCase())
        if (t) row.detail_type = t
        else bad(`unknown type "${v}"`)
      } else if (key === "is_group" || key === "allow_reconcile" || key === "is_active") {
        if (/^(yes|true|1|y)$/i.test(v)) row[key] = true
        else if (/^(no|false|0|n)$/i.test(v)) row[key] = false
        else bad(`"${v}" should be Yes or No`)
      } else if (key === "default_tax_rate") {
        const n = Number(v.replace("%", ""))
        if (n >= 0 && n <= 100) row.default_tax_rate = n
        else bad(`"${v}" is not a tax rate between 0 and 100`)
      } else if (key === "tags") row.tags = [...new Set(v.split(/[;,]/).map((t) => t.trim()).filter(Boolean))]
      else row[key] = v
    })
    if (!/^[0-9]{3,8}$/.test(row.code)) bad(`code "${row.code}" must be 3–8 digits`)
    else if (seen.has(row.code)) bad(`code ${row.code} appears twice`)
    seen.add(row.code)
    return row
  })
  return { rows, errors }
}

