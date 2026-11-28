"use client"

import { useMemo, useState } from "react"
import { Pencil, Plus, Search, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { FormDialog, ActionButton } from "@/components/app/form-dialog"
import { EmptyState, Money } from "@/components/app/page-header"
import { ACCOUNT_TYPES, type Account, type AccountType } from "@/lib/types"
import { toNumber } from "@/lib/format"
import { cn } from "@/lib/utils"
import { AccountFields } from "./account-form"
import { createAccount, deleteAccount, updateAccount } from "./actions"

type Row = Account & { balance: string; has_activity: boolean }

export function AccountsTable({
  accounts,
  initialType,
  writable,
}: {
  accounts: Row[]
  initialType: AccountType | "all"
  writable: boolean
}) {
  const [type, setType] = useState<AccountType | "all">(initialType)
  const [query, setQuery] = useState("")
  const [showInactive, setShowInactive] = useState(false)

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const depth = (a: Account) => {
    let d = 0
    let p = a.parent_id ? byId.get(a.parent_id) : undefined
    while (p && d < 6) {
      d++
      p = p.parent_id ? byId.get(p.parent_id) : undefined
    }
    return d
  }

  const q = query.trim().toLowerCase()
  const visible = accounts.filter(
    (a) =>
      (type === "all" || a.type === type) &&
      (showInactive || a.is_active) &&
      (!q || a.code.includes(q) || a.name.toLowerCase().includes(q)),
  )
  const totals = ACCOUNT_TYPES.map((t) => ({
    ...t,
    count: accounts.filter((a) => a.type === t.value && a.is_active).length,
    total: accounts.filter((a) => a.type === t.value).reduce((s, a) => s + toNumber(a.balance), 0),
  }))

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {totals.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setType(type === t.value ? "all" : t.value)}
            className={cn(
              "rounded-xl border bg-card p-3 text-left transition-colors hover:bg-accent/50",
              type === t.value && "border-primary ring-1 ring-primary",
            )}
            aria-pressed={type === t.value}
          >
            <div className="text-xs font-medium text-muted-foreground">
              {t.label} · {t.count}
            </div>
            <Money value={t.total} className="mt-1 block text-lg font-semibold" />
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={type} onValueChange={(v) => setType(v as AccountType | "all")}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            {ACCOUNT_TYPES.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search code or name"
              className="w-56 pl-8"
              aria-label="Search accounts"
            />
          </div>
          <label className="flex items-center gap-1.5 text-sm whitespace-nowrap text-muted-foreground">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="accent-primary" />
            Inactive
          </label>
          {writable && (
            <FormDialog
              title="New ledger account"
              description="Add an account to the chart. Its type decides whether debits or credits increase it."
              action={createAccount}
              submitLabel="Create account"
              trigger={
                <Button>
                  <Plus /> New account
                </Button>
              }
            >
              <AccountFields parents={accounts} />
            </FormDialog>
          )}
        </div>
      </div>

      <Card className="overflow-hidden p-0">
        {visible.length === 0 ? (
          <div className="p-6">
            <EmptyState title="No accounts match" description="Try a different type, search, or include inactive accounts." />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24 pl-4">Code</TableHead>
                <TableHead>Account</TableHead>
                <TableHead className="hidden md:table-cell">Type</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                {writable && <TableHead className="w-24 pr-4 text-right">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((a) => (
                <TableRow key={a.id} className={cn(!a.is_active && "opacity-60")}>
                  <TableCell className="pl-4 font-mono text-xs">{a.code}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2" style={{ paddingLeft: depth(a) * 16 }}>
                      <span className={a.is_group ? "font-semibold" : "font-medium"}>{a.name}</span>
                      {a.subtype && (
                        <Badge variant="secondary" className="capitalize">
                          {a.subtype.replaceAll("_", " ")}
                        </Badge>
                      )}
                      {a.is_group && <Badge variant="outline">Group</Badge>}
                      {a.is_system && <Badge variant="outline">System</Badge>}
                      {!a.is_active && <Badge variant="outline">Inactive</Badge>}
                    </div>
                    {a.description && <p className="mt-0.5 text-xs text-muted-foreground" style={{ paddingLeft: depth(a) * 16 }}>{a.description}</p>}
                  </TableCell>
                  <TableCell className="hidden capitalize md:table-cell">{a.type}</TableCell>
                  <TableCell className="text-right">
                    {a.is_group ? <span className="text-muted-foreground">—</span> : <Money value={a.balance} />}
                  </TableCell>
                  {writable && (
                    <TableCell className="pr-4">
                      <div className="flex justify-end gap-1">
                        <FormDialog
                          title={`Edit ${a.code} · ${a.name}`}
                          action={updateAccount.bind(null, a.id)}
                          successMessage="Account updated"
                          trigger={
                            <Button variant="ghost" size="icon-sm" aria-label={`Edit ${a.name}`}>
                              <Pencil />
                            </Button>
                          }
                        >
                          <AccountFields account={a} parents={accounts} />
                        </FormDialog>
                        {!a.is_system && !a.has_activity ? (
                          <ActionButton
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Delete ${a.name}`}
                            confirmText="Delete?"
                            action={() => deleteAccount(a.id)}
                          >
                            <Trash2 />
                          </ActionButton>
                        ) : (
                          // Keep the edit button in the same column on rows that can't be deleted.
                          <span aria-hidden className="size-7 shrink-0" />
                        )}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  )
}
