import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldRow } from "@/components/app/form-fields"
import { todayISO } from "@/lib/format"
import type { Entity } from "@/lib/types"

export function PartyFields({ type, party, suggestedCode }: { type: "vendor" | "customer"; party?: Entity; suggestedCode?: string }) {
  const isVendor = type === "vendor"
  return (
    <>
      <FieldRow>
        <Field label="Code" htmlFor="code" hint={party ? "Codes can't be changed." : "Suggested next code; change it if you use your own scheme."}>
          <Input id="code" name="code" defaultValue={party?.code ?? suggestedCode} required disabled={Boolean(party)} className="uppercase" />
        </Field>
        <Field label="Credit terms (days)" htmlFor="payment_terms_days">
          <Input id="payment_terms_days" name="payment_terms_days" type="number" min={0} max={365} defaultValue={party?.payment_terms_days ?? 30} required />
        </Field>
      </FieldRow>
      <Field label={isVendor ? "Vendor / supplier name" : "Customer / client name"} htmlFor="name">
        <Input id="name" name="name" defaultValue={party?.name} required />
      </Field>
      <FieldRow>
        <Field label="Contact person" htmlFor="contact_person">
          <Input id="contact_person" name="contact_person" defaultValue={party?.contact_person ?? ""} />
        </Field>
        <Field label="Phone" htmlFor="phone">
          <Input id="phone" name="phone" type="tel" defaultValue={party?.phone ?? ""} />
        </Field>
      </FieldRow>
      <FieldRow>
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" defaultValue={party?.email ?? ""} />
        </Field>
        <Field label="Credit limit" htmlFor="credit_limit" hint="Optional">
          <Input id="credit_limit" name="credit_limit" type="number" min={0} step="0.01" defaultValue={party?.credit_limit ?? ""} />
        </Field>
      </FieldRow>
      <FieldRow>
        <Field label="NTN" htmlFor="ntn">
          <Input id="ntn" name="ntn" defaultValue={party?.ntn ?? ""} />
        </Field>
        <Field label="STRN" htmlFor="strn">
          <Input id="strn" name="strn" defaultValue={party?.strn ?? ""} />
        </Field>
      </FieldRow>
      <Field label="Address" htmlFor="address">
        <Textarea id="address" name="address" rows={2} defaultValue={party?.address ?? ""} />
      </Field>
      {party ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="is_active" defaultChecked={party.is_active} className="size-4 accent-primary" />
          Active
        </label>
      ) : (
        <FieldRow>
          <Field
            label={isVendor ? "Opening payable" : "Opening receivable"}
            htmlFor="opening_balance"
            hint={`Already ${isVendor ? "owed to them" : "owed by them"} on the start date. Posted against Opening Balance Equity.`}
          >
            <Input id="opening_balance" name="opening_balance" type="number" min={0} step="0.01" defaultValue="0" />
          </Field>
          <Field label="As of" htmlFor="opening_date">
            <Input id="opening_date" name="opening_date" type="date" defaultValue={todayISO()} required />
          </Field>
        </FieldRow>
      )}
      <Field label="Notes" htmlFor="notes">
        <Textarea id="notes" name="notes" rows={2} defaultValue={party?.notes ?? ""} />
      </Field>
    </>
  )
}
