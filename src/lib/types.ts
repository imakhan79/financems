export type AppRole = "admin" | "accountant" | "viewer"
export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense"
export type AccountSubtype = "cash" | "bank" | "accounts_receivable" | "accounts_payable" | "opening_balance_equity"

export const ACCOUNT_TYPES: { value: AccountType; label: string; normal: "debit" | "credit" }[] = [
  { value: "asset", label: "Asset", normal: "debit" },
  { value: "liability", label: "Liability", normal: "credit" },
  { value: "equity", label: "Equity", normal: "credit" },
  { value: "revenue", label: "Revenue", normal: "credit" },
  { value: "expense", label: "Expense", normal: "debit" },
]

/** Subtypes a user may assign directly; bank & opening-balance equity are system-managed. */
export const USER_SUBTYPES: { value: AccountSubtype; label: string; type: AccountType }[] = [
  { value: "cash", label: "Cash", type: "asset" },
  { value: "accounts_receivable", label: "Accounts Receivable", type: "asset" },
  { value: "accounts_payable", label: "Accounts Payable", type: "liability" },
]

export interface AccountBalance {
  id: string
  code: string
  name: string
  type: AccountType
  subtype: AccountSubtype | null
  parent_id: string | null
  is_active: boolean
  is_system: boolean
  total_debit: string
  total_credit: string
  balance: string
}

export interface Account {
  id: string
  code: string
  name: string
  type: AccountType
  subtype: AccountSubtype | null
  parent_id: string | null
  description: string | null
  is_active: boolean
  is_system: boolean
}

export interface BankAccountBalance {
  id: string
  account_id: string
  bank_name: string
  account_title: string
  account_number: string
  iban: string | null
  branch: string | null
  swift_code: string | null
  currency: string
  opening_balance: string
  opening_date: string
  is_active: boolean
  gl_code: string
  current_balance: string
}

export interface Vendor {
  id: string
  code: string
  name: string
  contact_person: string | null
  email: string | null
  phone: string | null
  address: string | null
  tax_id: string | null
  payment_terms_days: number
  default_expense_account_id: string | null
  opening_balance: string
  opening_date: string
  is_active: boolean
  notes: string | null
}

export interface VendorBalance {
  id: string
  code: string
  name: string
  email: string | null
  phone: string | null
  payment_terms_days: number
  is_active: boolean
  balance: string
}

export type BillStatus = "open" | "partial" | "paid" | "overdue" | "void"

export interface VendorBillStatus {
  id: string
  vendor_id: string
  vendor_name: string
  bill_no: string
  bill_date: string
  due_date: string
  amount: string
  amount_paid: string
  amount_due: string
  memo: string | null
  status: BillStatus
  journal_entry_id: string
}

export interface VendorPayment {
  id: string
  vendor_id: string
  bill_id: string | null
  bank_account_id: string
  payment_date: string
  amount: string
  reference: string | null
  memo: string | null
  journal_entry_id: string
}

export interface ActionState {
  ok?: boolean
  error?: string
  message?: string
}
