export interface BankHistory {
  id: number
  table_name: string
  action: "insert" | "update" | "delete"
  changed_at: string
  changed_by: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
}

const LABELS: Record<string, string> = {
  bank_name: "Bank name", account_title: "Account title", account_number: "Account number", iban: "IBAN", swift_code: "SWIFT / BIC", branch: "Branch",
  house_bank: "House bank ID", account_ref: "Account ID", account_type: "Account type", country: "Country", bank_key: "Branch / bank code", city: "City",
  contact_name: "Contact", contact_phone: "Contact phone", contact_email: "Contact email", opened_on: "Opened with bank", closed_on: "Closed on",
  overdraft_limit: "Overdraft limit", minimum_balance: "Minimum balance", payment_limit: "Limit per payment", notes: "Notes",
  name: "Name", designation: "Designation", signing_rule: "Signs", valid_from: "Valid from", valid_to: "Valid to",
}
const VERBS = { insert: "added", delete: "removed", update: "changed" }

export function describeBankChange(h: BankHistory): string[] {
  const row = h.new_data ?? h.old_data ?? {}
  const subject =
    h.table_name === "bank_signatories" ? `Signatory ${row.name}`
    : h.table_name === "bank_cheque_lots" ? `Cheque book ${row.first_no}–${row.last_no}`
    : h.table_name === "bank_cheque_voids" ? `Cancellation of cheque ${row.cheque_no}`
    : h.table_name === "bank_statements" ? `Statement ${row.statement_no}`
    : "Bank account"
  if (h.action !== "update") return [`${subject} ${VERBS[h.action]}`]
  const text = (v: unknown) => (v === null || v === undefined || v === "" ? "none" : String(v))
  const changes = Object.keys(LABELS)
    .filter((k) => h.old_data && h.new_data && k in h.old_data && JSON.stringify(h.old_data[k]) !== JSON.stringify(h.new_data[k]))
    .map((k) => `${LABELS[k]}: ${text(h.old_data![k])} → ${text(h.new_data![k])}`)
  return changes.length && h.table_name !== "bank_details" ? [`${subject} changed`, ...changes] : changes
}
