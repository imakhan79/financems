"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldRow, NativeSelect } from "@/components/app/form-fields"
import { ACCOUNT_TYPES, USER_SUBTYPES, type Account, type AccountType } from "@/lib/types"

export function AccountFields({ account, parents }: { account?: Account; parents: Account[] }) {
  const [type, setType] = useState<AccountType>(account?.type ?? "asset")
  const systemSubtype = Boolean(account?.subtype && account.subtype !== "cash")
  const locked = Boolean(account?.is_system) || systemSubtype
  const parentOptions = parents.filter((p) => p.type === type && p.is_group && p.id !== account?.id)
  const subtypes = USER_SUBTYPES.filter((s) => s.type === type)

  return (
    <>
      <FieldRow>
        <Field label="Account code" htmlFor="code" hint="3–8 digits, e.g. 6150">
          <Input id="code" name="code" inputMode="numeric" defaultValue={account?.code} required pattern="[0-9]{3,8}"
            readOnly={Boolean(account?.is_system)} />
        </Field>
        <Field label="Type" htmlFor="type">
          {/* Disabled selects don't post, so mirror the value in a hidden input when locked. */}
          {locked && <input type="hidden" name="type" value={type} />}
          <NativeSelect
            id="type"
            name={locked ? undefined : "type"}
            value={type}
            disabled={locked}
            onChange={(e) => setType(e.target.value as AccountType)}
          >
            {ACCOUNT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label} (normal {t.normal})
              </option>
            ))}
          </NativeSelect>
        </Field>
      </FieldRow>
      <Field label="Account name" htmlFor="name">
        <Input id="name" name="name" defaultValue={account?.name} required maxLength={120} />
      </Field>
      <FieldRow>
        <Field label="Parent account" htmlFor="parent_id" hint="Optional. A group account of the same type.">
          <NativeSelect id="parent_id" name="parent_id" defaultValue={account?.parent_id ?? ""} key={type}>
            <option value="">None (top level)</option>
            {parentOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Control subtype" htmlFor="subtype" hint="Mark extra cash accounts so they count as cash on hand.">
          {locked ? (
            <Input id="subtype" value={account?.subtype?.replaceAll("_", " ") ?? "None"} disabled className="capitalize" />
          ) : (
            <NativeSelect id="subtype" name="subtype" defaultValue={account?.subtype ?? ""} key={type}>
              <option value="">None</option>
              {subtypes.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </FieldRow>
      <Field label="Description" htmlFor="description">
        <Textarea id="description" name="description" rows={2} defaultValue={account?.description ?? ""} maxLength={500} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_active" defaultChecked={account?.is_active ?? true} className="size-4 accent-primary" />
        Active (inactive accounts can&apos;t receive new postings)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_group" defaultChecked={account?.is_group ?? false} disabled={Boolean(account?.is_system)}
          className="size-4 accent-primary" />
        Group account (a heading for sub-accounts; can&apos;t receive postings)
      </label>
      {locked && (
        <p className="text-xs text-muted-foreground">
          {systemSubtype && !account?.is_system ? "Bank-linked account" : "System account"}: its type and subtype are
          fixed because other features depend on them.
        </p>
      )}
    </>
  )
}
