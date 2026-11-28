# ABC Enterprise — Finance Management System

Double-entry finance system built with Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4,
shadcn/ui, Zustand, Recharts and Supabase (PostgreSQL + Row-Level Security).

## Modules

| Sidebar | Route | What it does |
| --- | --- | --- |
| **Dashboard** | `/dashboard` | Cash on hand, AP, AR, 12-month net income, revenue vs expense trend, top expenses, payables aging, bank balances, bills due |
| **Heads of Accounts › Chart of Accounts** | `/heads-of-accounts/chart-of-accounts` | CRUD for ledger accounts grouped by Asset / Liability / Equity / Revenue / Expense, with hierarchy and live balances |
| **Heads of Accounts › Bank Details** | `/heads-of-accounts/banks` | Company bank accounts; each gets its own GL account (1101–1199) and a posted opening balance |
| **Heads of Accounts › Vendors (AP)** | `/heads-of-accounts/vendors` | Supplier directory, opening payables, bills, payments, open balance and overdue tracking |

## Accounting model

All money movement is a **journal entry** with at least two **journal lines**. The database, not the UI,
enforces the rules:

- Each line is a strictly positive debit **or** credit, never both (`CHECK` constraint).
- Each entry balances, Σ debit = Σ credit. A `DEFERRABLE INITIALLY DEFERRED` constraint trigger checks this at commit.
- Posted lines are immutable and entries can't be deleted. A mistake is corrected by **voiding**, which
  posts an exact reversing entry and keeps the audit trail.
- Clients can't write journal tables at all. Postings go through `SECURITY DEFINER` functions that
  check the caller's role:

| Function | Debit | Credit |
| --- | --- | --- |
| `create_bank_account` (opening balance) | Bank GL | 3900 Opening Balance Equity |
| `create_vendor` (opening payable) | 3900 Opening Balance Equity | 2000 Accounts Payable (tagged with vendor) |
| `record_vendor_bill` | Expense / asset account | 2000 Accounts Payable (tagged with vendor) |
| `record_vendor_payment` | 2000 Accounts Payable (tagged with vendor) | Bank GL |
| `post_journal_entry` | any balanced set of lines (source `manual`) | |
| `void_journal_entry` | reverse of the original | |

Balances come from security-invoker views (`account_balances`, `vendor_balances`, `vendor_bill_status`,
`bank_account_balances`, `monthly_pnl`, `expense_by_account`), so RLS applies to every report.

### Roles

`profiles.role` is `admin`, `accountant` or `viewer`. The **first user to sign up becomes admin** and later
sign-ups are `viewer` (read-only). Promote a user in the SQL editor:

```sql
update public.profiles set role = 'accountant' where email = 'someone@example.com';
```

## Setup

1. **Environment.** Copy `.env.example` to `.env.local` and fill in your Supabase URL and anon key.
2. **Database.** Apply `supabase/migrations/*.sql`, either by pasting it into the Supabase SQL editor or with
   `npx supabase link --project-ref <ref> && npx supabase db push`.
3. **Run.**
   ```bash
   npm install
   npm run dev
   ```

> **Windows:** run commands from the folder's real casing (`C:\Users\CZ\Financems`). A path with
> different casing makes the bundler load React twice, and the build fails with
> `Cannot read properties of null (reading 'useContext')`.

## Project layout

```
src/
  app/
    (app)/                      authenticated shell: sidebar + topbar
      dashboard/                metrics + Recharts
      heads-of-accounts/
        chart-of-accounts/      accounts CRUD (server actions)
        banks/                  bank accounts
        vendors/ [id]/          vendors, bills, payments
    login/  auth/callback/      Supabase email/password auth
  components/app/               sidebar, dialogs, form fields, page header
  components/ui/                shadcn/ui (base-ui)
  lib/supabase/                 server, browser and proxy clients
  stores/ui-store.ts            Zustand: sidebar collapse / groups (persisted)
  proxy.ts                      session refresh + route gating (Next 16 "proxy", formerly middleware)
supabase/migrations/            schema, RLS, posting functions, seed chart of accounts
```
