"use client"

import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldRow, NativeSelect } from "@/components/app/form-fields"
import { formatDate, formatMoney, todayISO, toNumber } from "@/lib/format"
import { BANK_ACCOUNT_TYPES, type BankPosition } from "@/lib/types"

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-4 border-t pt-4">
      <legend className="float-left w-full text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  )
}

const amount = (v?: string | null) => (toNumber(v) ? String(toNumber(v)) : "")

export function BankFields({ bank }: { bank?: BankPosition }) {
  const text = (name: keyof BankPosition, props: React.ComponentProps<typeof Input> = {}) => (
    <Input id={name} name={name} defaultValue={(bank?.[name] as string | null) ?? ""} {...props} />
  )
  return (
    <>
      <FieldRow>
        <Field label="Bank name" htmlFor="bank_name">{text("bank_name", { required: true, placeholder: "e.g. Habib Bank Limited" })}</Field>
        <Field label="Account title" htmlFor="account_title">{text("account_title", { required: true, defaultValue: bank?.account_title ?? "ABC Enterprise" })}</Field>
      </FieldRow>
      <FieldRow>
        <Field label="Account number" htmlFor="account_number">{text("account_number", { required: true })}</Field>
        <Field label="Account type" htmlFor="account_type">
          <NativeSelect id="account_type" name="account_type" defaultValue={bank?.account_type ?? "current"}>
            {BANK_ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </NativeSelect>
        </Field>
      </FieldRow>
      <FieldRow>
        <Field label="IBAN" htmlFor="iban">{text("iban", { className: "font-mono uppercase", placeholder: "PK36SCBL0000001123456702" })}</Field>
        <Field label="SWIFT / BIC" htmlFor="swift_code">{text("swift_code", { className: "font-mono uppercase" })}</Field>
      </FieldRow>
      {!bank && (
        <FieldRow>
          <Field label="Opening balance" htmlFor="opening_balance" hint="Posted against Opening Balance Equity (3900). Negative for an overdraft.">
            <Input id="opening_balance" name="opening_balance" type="number" step="0.01" defaultValue="0" inputMode="decimal" />
          </Field>
          <div className="grid grid-cols-[1fr_5rem] gap-3">
            <Field label="As of" htmlFor="opening_date"><Input id="opening_date" name="opening_date" type="date" defaultValue={todayISO()} required /></Field>
            <Field label="Currency" htmlFor="currency"><Input id="currency" name="currency" defaultValue="PKR" maxLength={3} className="uppercase" required /></Field>
          </div>
        </FieldRow>
      )}

      <Section title="House bank">
        <FieldRow>
          <Field label="House bank ID" htmlFor="house_bank" hint={bank ? "Shared by every account at this bank." : "Leave empty to number it automatically."}>
            {text("house_bank", { maxLength: 5, className: "font-mono uppercase", placeholder: "HB01", required: !!bank })}
          </Field>
          <Field label="Account ID" htmlFor="account_ref">{text("account_ref", { maxLength: 5, className: "font-mono uppercase", placeholder: "ACC01", required: !!bank })}</Field>
        </FieldRow>
        <FieldRow>
          <Field label="Branch" htmlFor="branch">{text("branch")}</Field>
          <Field label="Branch / bank code" htmlFor="bank_key">{text("bank_key")}</Field>
        </FieldRow>
        <FieldRow>
          <Field label="City" htmlFor="city">{text("city")}</Field>
          <Field label="Country" htmlFor="country">{text("country", { defaultValue: bank?.country ?? "PK", maxLength: 2, className: "uppercase", required: true })}</Field>
        </FieldRow>
      </Section>

      <Section title="Limits">
        <FieldRow>
          <Field label="Overdraft limit" htmlFor="overdraft_limit" hint="Added to the balance to show what is available.">
            {text("overdraft_limit", { type: "number", min: 0, step: "0.01", defaultValue: amount(bank?.overdraft_limit) })}
          </Field>
          <Field label="Minimum balance" htmlFor="minimum_balance" hint="You get a warning when the balance drops below this.">
            {text("minimum_balance", { type: "number", min: 0, step: "0.01", defaultValue: amount(bank?.minimum_balance) })}
          </Field>
        </FieldRow>
        <FieldRow>
          <Field label="Limit per payment" htmlFor="payment_limit" hint="Larger payment vouchers are refused. Empty for no limit.">
            {text("payment_limit", { type: "number", min: 0, step: "0.01", defaultValue: amount(bank?.payment_limit) })}
          </Field>
          <Field label="Opened with bank on" htmlFor="opened_on">{text("opened_on", { type: "date" })}</Field>
        </FieldRow>
      </Section>

      <Section title="Bank contact">
        <FieldRow>
          <Field label="Name" htmlFor="contact_name">{text("contact_name")}</Field>
          <Field label="Phone" htmlFor="contact_phone">{text("contact_phone", { type: "tel" })}</Field>
        </FieldRow>
        <Field label="Email" htmlFor="contact_email">{text("contact_email", { type: "email" })}</Field>
        <Field label="Notes" htmlFor="notes"><Textarea id="notes" name="notes" rows={2} maxLength={1000} defaultValue={bank?.notes ?? ""} /></Field>
      </Section>

      {bank && (
        <>
          <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            The opening balance of {formatMoney(bank.opening_balance, { currency: bank.currency })} was posted on {formatDate(bank.opening_date)}. Correct it with a journal voucher.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="is_active" defaultChecked={bank.is_active} className="size-4 accent-primary" />
            Active (nothing can be posted to a blocked account)
          </label>
        </>
      )}
    </>
  )
}
