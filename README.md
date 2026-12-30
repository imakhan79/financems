# ABC Enterprise — Finance Management System

Double-entry finance system built with Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4,
shadcn/ui, Zustand, Recharts and Supabase (PostgreSQL + Row-Level Security).

## Modules (sidebar)

1. **Dashboard** (`/dashboard`): cash on hand, AP, AR, 12-month net income, revenue vs expense trend (Recharts), top expenses, receivables aging, bank balances, invoices due.
2. **Heads of Accounts**: Chart of Accounts (Odoo-style: detailed account types, code-prefix groups, filters and grouping, tags, allowed journals, default taxes, opening-balance setup, reconciliation, merge, CSV import/export, change history), Bank Details (SAP-style: house banks, limits, signatories, cheque books and register, statement import, matching, reconciliation), Vendors (AP), Customers (AR), Expense Heads (categories, budgets, spend).
3. **Accounts Transaction File**: Payment Vouchers (BPV/CPV toggle), Receipt Vouchers (BRV/CRV toggle, applied to invoices), Journal Vouchers (multi-line; Σ Dr = Σ Cr enforced before submit and in the DB), Invoices (lines with qty, rate, discount %, tax %; draft → issue → print).
4. **Reports (read-only)**: Ledger (any head, date-filtered, optional party, running balance), Trial Balance, Profit & Loss, Balance Sheet, Invoice-Wise Report (Paid / Pending / Part-paid / Overdue).

## Accounting model

Every transaction is a **voucher** (`vouchers`) with **voucher_lines** (debit/credit splits). The database enforces:

- each line is a positive debit **or** credit, never both;
- each voucher has ≥ 2 lines and Σ debit = Σ credit (deferred constraint trigger, checked at commit);
- AR/AP lines carry a customer/vendor (`entity_id`), giving per-party sub-ledgers;
- posted vouchers are immutable and never deleted. **Void** keeps them for audit and excludes them from every balance and report;
- nothing can post on or before `company_settings.lock_date`;
- clients can't write vouchers directly. Everything goes through `SECURITY DEFINER` functions that check the role:

| Function | Posting |
| --- | --- |
| `post_voucher('BPV'/'CPV', …)` | Dr lines you enter · Cr bank/cash (net, auto-added) |
| `post_voucher('BRV'/'CRV', …)` | Dr bank/cash (net, auto-added) · Cr lines you enter; optional invoice allocations |
| `post_voucher('JV', …)` | any balanced set of lines |
| `issue_invoice` (SI) | Dr Trade Receivables (total) · Cr Revenue (gross) · Dr Sales Discounts · Cr Sales Tax Payable |
| `create_bank_account` / `create_party` (OB) | opening balances against 3900 Opening Balance Equity |
| `void_voucher` | marks void (reason required; SI blocked while receipts are applied) |

Numbers are gapless per type and fiscal year, e.g. `BPV-2026-27-00001`. The fiscal year starts in July by default (`company_settings.fiscal_year_start_month`).
Reports are SQL functions (`report_ledger`, `report_trial_balance`, `report_profit_and_loss`, `report_balance_sheet`) and security-invoker views, so RLS applies to all of them. Master-data changes are written to `audit_log`.

### Roles

`profiles.role` is `admin`, `accountant` or `viewer`. The **first user to sign up becomes admin** and later
sign-ups are `viewer` (read-only). Promote a user in the SQL editor:

```sql
update public.profiles set role = 'accountant' where email = 'someone@example.com';
```

## Setup

1. **Environment.** Copy `.env.example` to `.env.local` and fill in your Supabase URL and anon key.
2. **Database.** Apply `supabase/migrations/*.sql` in order, **one file per run** (`20261230000001` adds an enum
   value that must be committed before `20261230000002` uses it), either by pasting it into the Supabase SQL editor or with
   `npx supabase link --project-ref <ref> && npx supabase db push`.
3. **Demo data (optional).** After the first user has signed up, run `supabase/seed/demo_data.sql` in the
   SQL editor to load Jan–Nov 2026 of sample activity (banks, parties, invoices, vouchers). It posts through
   the app's own functions, runs once, and can't be undone (vouchers are only voidable), so use a demo project.
4. **Run.**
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
      heads-of-accounts/        chart-of-accounts, banks, vendors/[id], customers/[id], expense-heads
      transactions/             payment-vouchers, receipt-vouchers, journal-vouchers (+ /new),
                                invoices (+ /new, /[id]), vouchers/[id] (view, print, void)
      reports/                  ledger, trial-balance, profit-and-loss, balance-sheet, invoices
    login/  auth/callback/      Supabase email/password auth
  components/app/               sidebar, dialogs, form fields, page header
  components/ui/                shadcn/ui (base-ui)
  lib/supabase/                 server, browser and proxy clients
  stores/ui-store.ts            Zustand: sidebar collapse / groups (persisted)
  proxy.ts                      session refresh + route gating (Next 16 "proxy", formerly middleware)
supabase/migrations/            schema, RLS, posting functions, seed chart of accounts
```
