export type AppRole = "admin" | "accountant" | "viewer"
export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense" | "off_balance"
export type AccountSubtype =
  | "cash"
  | "bank"
  | "accounts_receivable"
  | "accounts_payable"
  | "opening_balance_equity"
  | "retained_earnings"
  | "sales_tax_payable"
  | "sales_discount"
export type EntityType = "bank" | "vendor" | "customer"
export type VoucherType = "BPV" | "CPV" | "BRV" | "CRV" | "JV" | "SI" | "OB"
export type ExpenseCategory = "cost_of_sales" | "administrative" | "selling_distribution" | "financial" | "other"
export type InstrumentType = "cheque" | "online_transfer" | "pay_order" | "cash" | "other"
export type PaymentStatus = "draft" | "void" | "paid" | "overdue" | "partially_paid" | "pending"

export const ACCOUNT_TYPES: { value: AccountType; label: string; normal: "debit" | "credit" }[] = [
  { value: "asset", label: "Asset", normal: "debit" },
  { value: "liability", label: "Liability", normal: "credit" },
  { value: "equity", label: "Equity", normal: "credit" },
  { value: "revenue", label: "Revenue", normal: "credit" },
  { value: "expense", label: "Expense", normal: "debit" },
  { value: "off_balance", label: "Off balance", normal: "credit" },
]

/** Detailed account types (same list as Odoo). The base type and control subtype follow from these in the database. */
export const DETAIL_TYPES = [
  { value: "asset_receivable", label: "Receivable", type: "asset" },
  { value: "asset_cash", label: "Bank and Cash", type: "asset" },
  { value: "asset_current", label: "Current Assets", type: "asset" },
  { value: "asset_non_current", label: "Non-current Assets", type: "asset" },
  { value: "asset_prepayments", label: "Prepayments", type: "asset" },
  { value: "asset_fixed", label: "Fixed Assets", type: "asset" },
  { value: "liability_payable", label: "Payable", type: "liability" },
  { value: "liability_credit_card", label: "Credit Card", type: "liability" },
  { value: "liability_current", label: "Current Liabilities", type: "liability" },
  { value: "liability_non_current", label: "Non-current Liabilities", type: "liability" },
  { value: "equity", label: "Equity", type: "equity" },
  { value: "equity_unaffected", label: "Current Year Earnings", type: "equity" },
  { value: "income", label: "Income", type: "revenue" },
  { value: "income_other", label: "Other Income", type: "revenue" },
  { value: "expense", label: "Expenses", type: "expense" },
  { value: "expense_other", label: "Other Expenses", type: "expense" },
  { value: "expense_depreciation", label: "Depreciation", type: "expense" },
  { value: "expense_direct_cost", label: "Cost of Revenue", type: "expense" },
  { value: "off_balance", label: "Off-Balance Sheet", type: "off_balance" },
] as const satisfies readonly { value: string; label: string; type: AccountType }[]
export type DetailType = (typeof DETAIL_TYPES)[number]["value"]
export const DETAIL_TYPE_VALUES = DETAIL_TYPES.map((d) => d.value) as [DetailType, ...DetailType[]]
export const detailType = (v: DetailType) => DETAIL_TYPES.find((d) => d.value === v)!

export const EXPENSE_CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: "cost_of_sales", label: "Cost of sales" },
  { value: "administrative", label: "Administrative" },
  { value: "selling_distribution", label: "Selling & distribution" },
  { value: "financial", label: "Financial charges" },
  { value: "other", label: "Other" },
]

export const VOUCHER_LABELS: Record<VoucherType, string> = {
  BPV: "Bank Payment",
  CPV: "Cash Payment",
  BRV: "Bank Receipt",
  CRV: "Cash Receipt",
  JV: "Journal",
  SI: "Sales Invoice",
  OB: "Opening Balance",
}

export const INSTRUMENTS: { value: InstrumentType; label: string }[] = [
  { value: "cheque", label: "Cheque" },
  { value: "online_transfer", label: "Online transfer" },
  { value: "pay_order", label: "Pay order" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
]

export interface Account {
  id: string
  code: string
  name: string
  type: AccountType
  subtype: AccountSubtype | null
  parent_id: string | null
  is_group: boolean
  description: string | null
  is_active: boolean
  is_system: boolean
}

/** Row of the account_overview view. */
export interface AccountRow extends Account {
  detail_type: DetailType
  code_from: string | null
  code_to: string | null
  allow_reconcile: boolean
  allowed_voucher_types: VoucherType[] | null
  default_tax_rate: string | null
  tags: string[]
  balance: string
  opening_debit: string
  opening_credit: string
  entry_count: number
  has_postings: boolean
  /** Set by the insights functions; absent when they are unavailable. */
  compare?: number | null
  budget?: number | null
  trend?: number[]
}

export interface AccountBalance extends Omit<Account, "description"> {
  total_debit: string
  total_credit: string
  balance: string
}

export interface BankAccount {
  id: string
  code: string
  control_account_id: string
  gl_code: string
  opening_balance: string
  opening_date: string
  is_active: boolean
  bank_name: string
  account_title: string
  account_number: string
  iban: string | null
  branch: string | null
  swift_code: string | null
  currency: string
  balance: string
}

export const BANK_ACCOUNT_TYPES = [
  { value: "current", label: "Current" },
  { value: "savings", label: "Savings" },
  { value: "fixed_deposit", label: "Fixed deposit" },
  { value: "overdraft", label: "Overdraft / running finance" },
  { value: "other", label: "Other" },
] as const

/** Row of the bank_position view. */
export interface BankPosition extends BankAccount {
  house_bank: string
  account_ref: string
  account_type: (typeof BANK_ACCOUNT_TYPES)[number]["value"]
  country: string
  bank_key: string | null
  city: string | null
  contact_name: string | null
  contact_phone: string | null
  contact_email: string | null
  opened_on: string | null
  closed_on: string | null
  overdraft_limit: string
  minimum_balance: string
  payment_limit: string | null
  notes: string | null
  available: string
  statement_date: string | null
  statement_balance: string | null
  unmatched_lines: number
}

export interface Entity {
  id: string
  entity_type: EntityType
  code: string
  name: string
  contact_person: string | null
  email: string | null
  phone: string | null
  address: string | null
  ntn: string | null
  strn: string | null
  payment_terms_days: number
  credit_limit: string | null
  control_account_id: string
  opening_balance: string
  opening_date: string
  is_active: boolean
  notes: string | null
}

export interface EntityBalance {
  id: string
  entity_type: EntityType
  code: string
  name: string
  email: string | null
  phone: string | null
  payment_terms_days: number
  credit_limit: string | null
  is_active: boolean
  balance: string
}

export interface InvoiceRow {
  id: string
  invoice_no: string | null
  customer_id: string
  customer_name: string
  customer_code: string
  invoice_date: string
  due_date: string
  status: "draft" | "issued" | "void"
  subtotal: string
  discount_total: string
  tax_total: string
  total: string
  amount_received: string
  balance_due: string
  payment_status: PaymentStatus
  notes: string | null
  terms: string | null
  voucher_id: string | null
}

export interface VoucherRow {
  id: string
  voucher_type: VoucherType
  voucher_no: string
  voucher_date: string
  entity_id: string | null
  party_name: string | null
  cash_bank_account_id: string | null
  cash_bank_account_name: string | null
  instrument_type: InstrumentType | null
  instrument_no: string | null
  instrument_date: string | null
  narration: string | null
  total_amount: string
  status: "posted" | "void"
  void_reason: string | null
  created_at: string
}

export interface ActionState {
  ok?: boolean
  error?: string
  message?: string
  id?: string
}
