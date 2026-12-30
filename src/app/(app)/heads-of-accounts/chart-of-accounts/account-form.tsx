"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldRow, NativeSelect } from "@/components/app/form-fields"
import { ACCOUNT_TYPES, DETAIL_TYPES, VOUCHER_LABELS, detailType, type AccountRow, type DetailType, type VoucherType } from "@/lib/types"

/** Detailed types grouped by base type, for use inside a select. */
export function DetailTypeOptions({ only }: { only?: (d: DetailType) => boolean }) {
  return ACCOUNT_TYPES.map((t) => {
    const options = DETAIL_TYPES.filter((d) => d.type === t.value && (!only || only(d.value)))
    return (
      options.length > 0 && (
        <optgroup key={t.value} label={t.label}>
          {options.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </optgroup>
      )
    )
  })
}

export const isManaged = (a: AccountRow) => a.is_system || a.subtype === "bank"

export function AccountFields({ account, parents }: { account?: AccountRow; parents: AccountRow[] }) {
  const [detail, setDetail] = useState<DetailType>(account?.detail_type ?? "expense")
  const [isGroup, setIsGroup] = useState(account?.is_group ?? false)
  const type = detailType(detail).type
  const locked = Boolean(account && isManaged(account))
  const parentOptions = parents.filter((p) => p.type === type && p.is_group && p.id !== account?.id)
  const fixedReconcile = detail === "asset_receivable" || detail === "liability_payable" ? true : detail === "asset_cash" || detail === "off_balance" ? false : null

  return (
    <>
      <FieldRow>
        <Field label="Code" htmlFor="code" hint="3–8 digits, e.g. 6150">
          <Input id="code" name="code" inputMode="numeric" defaultValue={account?.code} required pattern="[0-9]{3,8}" readOnly={locked} />
        </Field>
        <Field label="Type" htmlFor="detail_type">
          {/* Disabled selects don't post, so mirror the value in a hidden input when locked. */}
          {locked && <input type="hidden" name="detail_type" value={detail} />}
          <NativeSelect
            id="detail_type"
            name={locked ? undefined : "detail_type"}
            value={detail}
            disabled={locked}
            onChange={(e) => setDetail(e.target.value as DetailType)}
          >
            <DetailTypeOptions only={locked ? undefined : (d) => d !== "equity_unaffected"} />
          </NativeSelect>
        </Field>
      </FieldRow>
      <Field label="Account name" htmlFor="name">
        <Input id="name" name="name" defaultValue={account?.name} required minLength={2} maxLength={120} />
      </Field>
      {detail === "asset_cash" && !account && (
        <p className="text-xs text-muted-foreground">This creates a cash account. Add bank accounts under Bank Details so their number and IBAN are recorded.</p>
      )}
      {(detail === "asset_receivable" || detail === "liability_payable") && !account && (
        <p className="text-xs text-muted-foreground">
          Every line on this account must name a {detail === "asset_receivable" ? "customer" : "vendor"}. Party balances and invoices keep using the main control account.
        </p>
      )}
      <label className="flex items-center gap-2 text-sm">
        {locked && isGroup && <input type="hidden" name="is_group" value="on" />}
        <input type="checkbox" name="is_group" checked={isGroup} onChange={(e) => setIsGroup(e.target.checked)} disabled={locked} className="size-4 accent-primary" />
        Account group (a heading for other accounts; can&apos;t receive postings)
      </label>
      <Field label="Parent group" htmlFor="parent_id">
        <NativeSelect id="parent_id" name="parent_id" defaultValue={account?.parent_id ?? ""} key={type}>
          <option value="">{account || isGroup ? "None (top level)" : "Automatic, from the code prefix"}</option>
          {parentOptions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
              {p.code_from ? ` (${p.code_from}–${p.code_to})` : ""}
            </option>
          ))}
        </NativeSelect>
      </Field>

      {isGroup ? (
        <FieldRow>
          <Field label="Code prefix from" htmlFor="code_from" hint="New accounts whose code starts in this range join the group.">
            <Input id="code_from" name="code_from" inputMode="numeric" pattern="[0-9]{1,8}" defaultValue={account?.code_from ?? ""} placeholder="60" />
          </Field>
          <Field label="to" htmlFor="code_to">
            <Input id="code_to" name="code_to" inputMode="numeric" pattern="[0-9]{1,8}" defaultValue={account?.code_to ?? ""} placeholder="64" />
          </Field>
        </FieldRow>
      ) : (
        <>
          <label className="flex items-center gap-2 text-sm">
            {fixedReconcile && <input type="hidden" name="allow_reconcile" value="on" />}
            <input
              key={String(fixedReconcile)}
              type="checkbox"
              name="allow_reconcile"
              defaultChecked={fixedReconcile ?? account?.allow_reconcile ?? false}
              disabled={fixedReconcile !== null}
              className="size-4 accent-primary"
            />
            Allow reconciliation (match debits against credits on this account)
          </label>
          {type === "revenue" && (
            <Field label="Default tax %" htmlFor="default_tax_rate" hint="Filled in on invoice lines that use this account. Leave empty for the company default.">
              <Input id="default_tax_rate" name="default_tax_rate" type="number" min={0} max={100} step="0.01" className="sm:w-40" defaultValue={account?.default_tax_rate ?? ""} />
            </Field>
          )}
          {!account?.is_system && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Allowed journals</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {(Object.keys(VOUCHER_LABELS) as VoucherType[]).map((v) => (
                  <label key={v} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" name="allowed_voucher_types" value={v} defaultChecked={account?.allowed_voucher_types?.includes(v)} className="size-4 accent-primary" />
                    {VOUCHER_LABELS[v]}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Leave all unticked to accept every journal.</p>
            </fieldset>
          )}
        </>
      )}
      <Field label="Tags" htmlFor="tags" hint="Separate with commas.">
        <Input id="tags" name="tags" defaultValue={account?.tags.join(", ")} placeholder="Operating, Karachi" />
      </Field>
      <Field label="Internal notes" htmlFor="description">
        <Textarea id="description" name="description" rows={2} defaultValue={account?.description ?? ""} maxLength={500} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_active" defaultChecked={account?.is_active ?? true} className="size-4 accent-primary" />
        Active (archived accounts can&apos;t receive new postings)
      </label>
      {locked && (
        <p className="text-xs text-muted-foreground">
          {account?.subtype === "bank" ? "Bank-linked account" : "System account"}: its code and type are fixed because other features depend on them.
        </p>
      )}
    </>
  )
}
