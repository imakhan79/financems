import { BookOpenText, Building2, LayoutDashboard, Landmark, Truck, type LucideIcon } from "lucide-react"

export interface NavLeaf {
  title: string
  href: string
  icon: LucideIcon
  description?: string
}
export interface NavModule {
  key: string
  title: string
  icon: LucideIcon
  href?: string
  children?: NavLeaf[]
}

/** Sidebar modules, in wireframe order. */
export const NAV_MODULES: NavModule[] = [
  { key: "dashboard", title: "Dashboard", icon: LayoutDashboard, href: "/dashboard" },
  {
    key: "heads-of-accounts",
    title: "Heads of Accounts",
    icon: Building2,
    children: [
      {
        title: "Chart of Accounts",
        href: "/heads-of-accounts/chart-of-accounts",
        icon: BookOpenText,
        description: "Ledger accounts by Asset, Liability, Equity, Revenue and Expense",
      },
      {
        title: "Bank Details",
        href: "/heads-of-accounts/banks",
        icon: Landmark,
        description: "Company bank accounts and opening balances",
      },
      {
        title: "Vendors (AP)",
        href: "/heads-of-accounts/vendors",
        icon: Truck,
        description: "Supplier directory and payables",
      },
    ],
  },
]
