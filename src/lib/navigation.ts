import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BarChart3,
  BookOpenText,
  Building2,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  Landmark,
  NotebookPen,
  Receipt,
  Scale,
  ScrollText,
  Tags,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react"

export interface NavLeaf {
  title: string
  href: string
  icon: LucideIcon
}
export interface NavModule {
  key: string
  title: string
  icon: LucideIcon
  href?: string
  children?: NavLeaf[]
}

/** The four modules of the wireframe, in order. */
export const NAV_MODULES: NavModule[] = [
  { key: "dashboard", title: "Dashboard", icon: LayoutDashboard, href: "/dashboard" },
  {
    key: "heads-of-accounts",
    title: "Heads of Accounts",
    icon: Building2,
    children: [
      { title: "Chart of Accounts", href: "/heads-of-accounts/chart-of-accounts", icon: BookOpenText },
      { title: "Bank Details", href: "/heads-of-accounts/banks", icon: Landmark },
      { title: "Vendors (AP)", href: "/heads-of-accounts/vendors", icon: Truck },
      { title: "Customers (AR)", href: "/heads-of-accounts/customers", icon: Users },
      { title: "Expense Heads", href: "/heads-of-accounts/expense-heads", icon: Tags },
    ],
  },
  {
    key: "transactions",
    title: "Accounts Transaction File",
    icon: Wallet,
    children: [
      { title: "Payment Vouchers", href: "/transactions/payment-vouchers", icon: ArrowUpFromLine },
      { title: "Receipt Vouchers", href: "/transactions/receipt-vouchers", icon: ArrowDownToLine },
      { title: "Journal Vouchers", href: "/transactions/journal-vouchers", icon: NotebookPen },
      { title: "Invoices", href: "/transactions/invoices", icon: FileText },
    ],
  },
  {
    key: "reports",
    title: "Reports",
    icon: BarChart3,
    children: [
      { title: "Ledgers", href: "/reports/ledger", icon: ScrollText },
      { title: "Trial Balance", href: "/reports/trial-balance", icon: Scale },
      { title: "Profit & Loss", href: "/reports/profit-and-loss", icon: BarChart3 },
      { title: "Balance Sheet", href: "/reports/balance-sheet", icon: FileSpreadsheet },
      { title: "Invoice-Wise Report", href: "/reports/invoices", icon: Receipt },
    ],
  },
]
