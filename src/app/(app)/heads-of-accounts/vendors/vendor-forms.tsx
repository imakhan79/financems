"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldRow, NativeSelect } from "@/components/app/form-fields"
import { formatMoney, todayISO, toNumber } from "@/lib/format"
import type { Vendor, VendorBillStatus } from "@/lib/types"

export interface AccountOption {
  id: string
  code: string
  name: string
  type: string
}
export interface BankOption {
  id: string
  bank_name: string
  account_number: string
  currency: string
  current_balance: string
}

function AccountSelect({
  id,
  name,
  accounts,
  defaultValue,
  required,
  emptyLabel,
}: {
  id: string
  name: string
  accounts: AccountOption[]
  defaultValue?: string | null
  required?: boolean
  emptyLabel: string
}) {
  const groups = ["expense", "asset"].map((t) => ({ t, items: accounts.filter((a) => a.type === t) }))
  return (
    <NativeSelect id={id} name={name} defaultValue={defaultValue ?? ""} required={required}>
      <option value="">{emptyLabel}</option>
      {groups.map((g) =>
        g.items.length ? (
          <optgroup key={g.t} label={g.t === "expense" ? "Expenses" : "Assets (capitalise)"}>
            {g.items.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </optgroup>
        ) : null,
      )}
    </NativeSelect>
  )
}

export function VendorFields({ vendor, accounts }: { vendor?: Vendor; accounts: AccountOption[] }) {
  return (
    <>
      <FieldRow>
        <Field label="Vendor code" htmlFor="code" hint={vendor ? "Codes can't be changed." : "e.g. V-0001"}>
          <Input id="code" name="code" defaultValue={vendor?.code} required disabled={Boolean(vendor)} className="uppercase" />
        </Field>
        <Field label="Payment terms (days)" htmlFor="payment_terms_days">
          <Input id="payment_terms_days" name="payment_terms_days" type="number" min={0} max={365}
            defaultValue={vendor?.payment_terms_days ?? 30} required />
        </Field>
      </FieldRow>
      <Field label="Vendor / supplier name" htmlFor="name">
        <Input id="name" name="name" defaultValue={vendor?.name} required />
      </Field>
      <FieldRow>
        <Field label="Contact person" htmlFor="contact_person">
          <Input id="contact_person" name="contact_person" defaultValue={vendor?.contact_person ?? ""} />
        </Field>
        <Field label="Tax ID / NTN" htmlFor="tax_id">
          <Input id="tax_id" name="tax_id" defaultValue={vendor?.tax_id ?? ""} />
        </Field>
      </FieldRow>
      <FieldRow>
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" defaultValue={vendor?.email ?? ""} />
        </Field>
        <Field label="Phone" htmlFor="phone">
          <Input id="phone" name="phone" type="tel" defaultValue={vendor?.phone ?? ""} />
        </Field>
      </FieldRow>
      <Field label="Address" htmlFor="address">
        <Textarea id="address" name="address" rows={2} defaultValue={vendor?.address ?? ""} />
      </Field>
      <Field label="Default expense account" htmlFor="default_expense_account_id" hint="Pre-selected when recording this vendor's bills.">
        <AccountSelect id="default_expense_account_id" name="default_expense_account_id" accounts={accounts}
          defaultValue={vendor?.default_expense_account_id} emptyLabel="None" />
      </Field>
      {vendor ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="is_active" defaultChecked={vendor.is_active} className="size-4 accent-primary" />
          Active (inactive vendors can&apos;t receive new bills)
        </label>
      ) : (
        <FieldRow>
          <Field label="Opening payable" htmlFor="opening_balance" hint="Amount already owed when you start. Credits AP, debits Opening Balance Equity.">
            <Input id="opening_balance" name="opening_balance" type="number" min={0} step="0.01" defaultValue="0" />
          </Field>
          <Field label="As of" htmlFor="opening_date">
            <Input id="opening_date" name="opening_date" type="date" defaultValue={todayISO()} required />
          </Field>
        </FieldRow>
      )}
      <Field label="Notes" htmlFor="notes">
        <Textarea id="notes" name="notes" rows={2} defaultValue={vendor?.notes ?? ""} />
      </Field>
    </>
  )
}

export function BillFields({ vendor, accounts }: { vendor: Vendor; accounts: AccountOption[] }) {
  const [billDate, setBillDate] = useState(todayISO())
  const due = new Date(billDate + "T00:00:00Z")
  due.setUTCDate(due.getUTCDate() + vendor.payment_terms_days)
  return (
    <>
      <FieldRow>
        <Field label="Bill / invoice no." htmlFor="bill_no">
          <Input id="bill_no" name="bill_no" required maxLength={60} />
        </Field>
        <Field label="Amount" htmlFor="amount">
          <Input id="amount" name="amount" type="number" min="0.01" step="0.01" required inputMode="decimal" />
        </Field>
      </FieldRow>
      <FieldRow>
        <Field label="Bill date" htmlFor="bill_date">
          <Input id="bill_date" name="bill_date" type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} required />
        </Field>
        <Field label="Due date" htmlFor="due_date" hint={`Blank = bill date + ${vendor.payment_terms_days} days`}>
          <Input id="due_date" name="due_date" type="date" min={billDate} placeholder={isNaN(due.getTime()) ? "" : due.toISOString().slice(0, 10)} />
        </Field>
      </FieldRow>
      <Field label="Charge to account" htmlFor="expense_account_id" hint="Debited; Accounts Payable is credited.">
        <AccountSelect id="expense_account_id" name="expense_account_id" accounts={accounts}
          defaultValue={vendor.default_expense_account_id} required emptyLabel="Select account…" />
      </Field>
      <Field label="Memo" htmlFor="memo">
        <Textarea id="memo" name="memo" rows={2} />
      </Field>
    </>
  )
}

export function PaymentFields({ banks, openBills, defaultBillId }: { banks: BankOption[]; openBills: VendorBillStatus[]; defaultBillId?: string }) {
  const [billId, setBillId] = useState(defaultBillId ?? "")
  const bill = openBills.find((b) => b.id === billId)
  return (
    <>
      <Field label="Pay from" htmlFor="bank_account_id" hint="Credited; Accounts Payable is debited.">
        <NativeSelect id="bank_account_id" name="bank_account_id" required defaultValue={banks.length === 1 ? banks[0].id : ""}>
          <option value="">Select bank account…</option>
          {banks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.bank_name} •••• {b.account_number.slice(-4)} — {formatMoney(b.current_balance, { currency: b.currency })}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Apply to bill" htmlFor="bill_id" hint="Leave as 'On account' to reduce the overall balance without a specific bill.">
        <NativeSelect id="bill_id" name="bill_id" value={billId} onChange={(e) => setBillId(e.target.value)}>
          <option value="">On account (no specific bill)</option>
          {openBills.map((b) => (
            <option key={b.id} value={b.id}>
              {b.bill_no} — due {formatMoney(b.amount_due, { currency: false })}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <FieldRow>
        <Field label="Amount" htmlFor="amount" hint={bill ? `Open on this bill: ${formatMoney(bill.amount_due)}` : undefined}>
          <Input id="amount" name="amount" type="number" min="0.01" step="0.01" required key={billId}
            defaultValue={bill ? toNumber(bill.amount_due).toFixed(2) : ""} max={bill ? toNumber(bill.amount_due) : undefined} />
        </Field>
        <Field label="Payment date" htmlFor="payment_date">
          <Input id="payment_date" name="payment_date" type="date" defaultValue={todayISO()} required />
        </Field>
      </FieldRow>
      <Field label="Reference" htmlFor="reference" hint="Cheque no., transfer ID, etc.">
        <Input id="reference" name="reference" maxLength={60} />
      </Field>
      <Field label="Memo" htmlFor="memo">
        <Textarea id="memo" name="memo" rows={2} />
      </Field>
    </>
  )
}
