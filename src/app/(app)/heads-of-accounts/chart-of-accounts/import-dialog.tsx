"use client"

import { useMemo, useState } from "react"
import { Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { readAccountsCsv, type ImportRow } from "@/lib/accounts-csv"
import { detailType } from "@/lib/types"
import { importAccounts } from "./actions"

export function ImportDialog({ existingCodes }: { existingCodes: string[] }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<ImportRow[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const existing = useMemo(() => new Set(existingCodes), [existingCodes])
  const created = rows.filter((r) => !existing.has(r.code)).length

  const reset = () => { setRows([]); setErrors([]) }
  const read = async (file?: File) => {
    reset()
    if (!file) return
    if (file.size > 900_000) return setErrors(["The file is too large. Split it into files under 900 KB."])
    const res = readAccountsCsv(await file.text())
    setRows(res.rows)
    setErrors(res.errors)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (pending) return; setOpen(o); if (o) reset() }}>
      <DialogTrigger render={<Button variant="outline"><Upload /> Import</Button>} />
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import accounts</DialogTitle>
          <DialogDescription>
            Choose a CSV with a Code column, plus Account Name and Type for new accounts. Existing codes are updated and empty cells leave
            the current value alone. Export the list first to get a template.
          </DialogDescription>
        </DialogHeader>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="CSV file"
          onChange={(e) => read(e.target.files?.[0])}
          className="w-full rounded-lg border border-dashed p-4 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm file:font-medium"
        />
        {rows.length > 0 && errors.length === 0 && (
          <>
            <p className="text-sm">{created} new, {rows.length - created} to update</p>
            <div className="max-h-64 overflow-y-auto rounded-lg border">
              <Table>
                <TableHeader><TableRow><TableHead className="pl-3">Code</TableHead><TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead className="pr-3">Result</TableHead></TableRow></TableHeader>
                <TableBody>
                  {rows.slice(0, 100).map((r) => (
                    <TableRow key={r.code}>
                      <TableCell className="pl-3 font-mono text-xs">{r.code}</TableCell>
                      <TableCell className="max-w-56 truncate">{r.name ?? "—"}</TableCell>
                      <TableCell>{r.detail_type ? detailType(r.detail_type).label : "—"}</TableCell>
                      <TableCell className="pr-3 text-muted-foreground">{existing.has(r.code) ? "Update" : "Create"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {rows.length > 100 && <p className="text-xs text-muted-foreground">Showing the first 100 rows.</p>}
          </>
        )}
        {errors.length > 0 && (
          <ul role="alert" className="grid max-h-48 gap-1 overflow-y-auto rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {errors.slice(0, 50).map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        )}
        <DialogFooter>
          <Button
            disabled={pending || rows.length === 0 || errors.length > 0}
            onClick={async () => {
              setPending(true)
              const res = await importAccounts(rows)
              setPending(false)
              if (res.error) return setErrors([res.error, "Nothing was imported. Fix the file and choose it again."])
              toast.success(res.message)
              setOpen(false)
            }}
          >
            {pending ? "Importing…" : `Import ${rows.length || ""} accounts`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
