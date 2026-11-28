"use client"

import { Input } from "@/components/ui/input"
import { Field, FieldRow } from "@/components/app/form-fields"
import { todayISO } from "@/lib/format"
import type { BankAccountBalance } from "@/lib/types"

export function BankFields({ bank }: { bank?: BankAccountBalance }) {
  return (
    <>
      <FieldRow>
        <Field label="Bank name" htmlFor="bank_name">
          <Input id="bank_name" name="bank_name" defaultValue={bank?.bank_name} placeholder="e.g. Habib Bank Limited" required />
        </Field>
        <Field label="Branch" htmlFor="branch">
          <Input id="branch" name="branch" defaultValue={bank?.branch ?? ""} placeholder="Branch name or code" />
        </Field>
      </FieldRow>
      <Field label="Account title" htmlFor="account_title">
        <Input id="account_title" name="account_title" defaultValue={bank?.account_title ?? "ABC Enterprise"} required />
      </Field>
      <FieldRow>
        <Field label="Account number" htmlFor="account_number">
          <Input id="account_number" name="account_number" defaultValue={bank?.account_number} required />
        </Field>
        <Field label="SWIFT / BIC" htmlFor="swift_code">
          <Input id="swift_code" name="swift_code" defaultValue={bank?.swift_code ?? ""} className="uppercase" />
        </Field>
      </FieldRow>
      <Field label="IBAN" htmlFor="iban">
        <Input id="iban" name="iban" defaultValue={bank?.iban ?? ""} className="font-mono uppercase" placeholder="PK36SCBL0000001123456702" />
      </Field>
      {bank ? (
        <>
          <div className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            Opening balance of {bank.currency} {Number(bank.opening_balance).toLocaleString("en-US", { minimumFractionDigits: 2 })} was
            posted on {bank.opening_date} and can&apos;t be edited. Correct it with a journal entry.
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="is_active" defaultChecked={bank.is_active} className="size-4 accent-primary" />
            Active (inactive accounts can&apos;t be used for payments)
          </label>
        </>
      ) : (
        <FieldRow>
          <Field label="Opening balance" htmlFor="opening_balance" hint="Posted against Opening Balance Equity (3900). Negative for an overdraft.">
            <Input id="opening_balance" name="opening_balance" type="number" step="0.01" defaultValue="0" inputMode="decimal" />
          </Field>
          <div className="grid grid-cols-[1fr_5rem] gap-3">
            <Field label="As of" htmlFor="opening_date">
              <Input id="opening_date" name="opening_date" type="date" defaultValue={todayISO()} required />
            </Field>
            <Field label="Currency" htmlFor="currency">
              <Input id="currency" name="currency" defaultValue="PKR" maxLength={3} className="uppercase" required />
            </Field>
          </div>
        </FieldRow>
      )}
    </>
  )
}
