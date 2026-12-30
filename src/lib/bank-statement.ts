import { parseCsv } from "./accounts-csv"

export interface StatementLine { date: string; description: string; reference: string; amount: number }
export interface ParsedStatement {
  source: "csv" | "mt940"
  statementNo: string
  account: string
  /** null when the file doesn't say */
  opening: number | null
  closing: number | null
  closingDate: string | null
  lines: StatementLine[]
  errors: string[]
}
export const MAX_LINES = 1000

const cents = (n: number) => Math.round(n * 100)
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

function makeDate(y: number, m: number, d: number) {
  const full = y < 100 ? 2000 + y : y
  const t = new Date(Date.UTC(full, m - 1, d))
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null
}

/** Reads 2026-12-31, 31/12/2026, 31-Dec-26. monthFirst only affects all-number dates. */
export function readDate(raw: string, monthFirst = false): string | null {
  const s = raw.trim().replace(/[ T]\d{1,2}:\d{2}.*$/, "")
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s)
  if (m) return makeDate(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[-/. ]([A-Za-z]{3})[A-Za-z]*[-/., ]+(\d{2}|\d{4})$/.exec(s)
  if (m) return makeDate(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1])
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s)
  if (m) return monthFirst ? makeDate(+m[3], +m[1], +m[2]) : makeDate(+m[3], +m[2], +m[1])
  return null
}

/** "1,234.50", "(500)", "500 DR", "PKR 1,000 CR" → signed number; blank → 0; unreadable → null. */
export function readAmount(raw: string): number | null {
  const s = raw.trim()
  if (s === "" || s === "-") return 0
  const negative = /^\(.*\)$/.test(s) || /\bDR\.?$/i.test(s) || /^-|-$/.test(s.replace(/^[A-Z]{3}\s*/i, ""))
  const digits = s.replace(/\b(CR|DR|PKR|USD|EUR|GBP|AED|SAR|RS)\b\.?/gi, "").replace(/[(),\s+-]/g, "")
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(digits)) return null
  return negative ? -Number(digits) : Number(digits)
}

const COLUMNS = {
  date: /^(transaction |txn |posting |booking |tran |trans )?date$/,
  value: /^value date$/,
  description: /description|particular|narration|details|remarks/,
  reference: /ref|cheque|chq|instrument|check no/,
  debit: /debit|withdraw|paid out|money out|^dr$/,
  credit: /credit|deposit|paid in|money in|^cr$/,
  amount: /^(transaction )?amount/,
  balance: /balance/,
}

export function readBankCsv(text: string): ParsedStatement {
  const out: ParsedStatement = { source: "csv", statementNo: "", account: "", opening: null, closing: null, closingDate: null, lines: [], errors: [] }
  // Banks often put the account title and period above the table; find the row that looks like headings.
  let rows = parseCsv(text)
  const find = (r: string[]) => {
    const h = r.map((c) => c.trim().toLowerCase().replace(/[._]/g, " ").replace(/\s+/g, " "))
    const at = (k: keyof typeof COLUMNS) => h.findIndex((c) => COLUMNS[k].test(c))
    const c = { date: at("date"), value: at("value"), description: at("description"), reference: at("reference"), debit: at("debit"), credit: at("credit"), amount: at("amount"), balance: at("balance") }
    if (c.date < 0) c.date = c.value
    return c.date >= 0 && (c.amount >= 0 || (c.debit >= 0 && c.credit >= 0)) ? c : null
  }
  const head = rows.slice(0, 30).findIndex((r) => find(r))
  if (head < 0) {
    out.errors.push("No heading row found. The file needs a Date column and either Amount, or Debit and Credit.")
    return out
  }
  const c = find(rows[head])!
  rows = rows.slice(head + 1)
  const cell = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "")
  const numeric = rows.map((r) => /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(cell(r, c.date))).filter((m) => m !== null)
  const monthFirst = numeric.some((m) => +m[2] > 12) && !numeric.some((m) => +m[1] > 12)

  const balances: (number | null)[] = []
  rows.forEach((r, i) => {
    const raw = cell(r, c.date)
    const date = readDate(raw, monthFirst)
    const debit = readAmount(cell(r, c.debit)), credit = readAmount(cell(r, c.credit)), single = readAmount(cell(r, c.amount))
    const balance = c.balance >= 0 && cell(r, c.balance) !== "" ? readAmount(cell(r, c.balance)) : null
    const amount = c.debit >= 0 && c.credit >= 0 ? (debit === null || credit === null ? null : Math.abs(credit) - Math.abs(debit)) : single
    // Opening/closing/total rows carry no movement.
    if (/^(opening|closing|total|balance)/i.test(raw) || /^(opening|closing) balance|^balance (b|c)\/?f|brought forward/i.test(cell(r, c.description))) return
    if (!raw && !amount) return
    if (!date) { out.errors.push(`Row ${head + i + 2}: can't read the date "${raw}"`); return }
    if (amount === null) { out.errors.push(`Row ${head + i + 2}: can't read the amount`); return }
    if (amount === 0) return
    out.lines.push({ date, description: cell(r, c.description).slice(0, 500), reference: cell(r, c.reference).slice(0, 100), amount: cents(amount) / 100 })
    balances.push(balance)
  })

  // The running balance gives opening and closing, and tells newest-first files apart from oldest-first.
  const n = out.lines.length
  const follows = (bal: (number | null)[], lines: StatementLine[]) =>
    bal.every((b, i) => b !== null && (i === 0 || cents(bal[i - 1]!) + cents(lines[i].amount) === cents(b)))
  const newestFirst = n > 1 && out.lines[0].date > out.lines[n - 1].date
  const backward = n > 1 && !follows(balances, out.lines) && follows([...balances].reverse(), [...out.lines].reverse())
  if (newestFirst || backward) { out.lines.reverse(); balances.reverse() }
  if (n && follows(balances, out.lines)) {
    out.opening = (cents(balances[0]!) - cents(out.lines[0].amount)) / 100
    out.closing = balances[n - 1]
  } else if (n && c.balance >= 0) out.errors.push("The Balance column doesn't add up line by line. Export the statement again without filters.")
  return finish(out)
}

export function readMt940(text: string): ParsedStatement {
  const out: ParsedStatement = { source: "mt940", statementNo: "", account: "", opening: null, closing: null, closingDate: null, lines: [], errors: [] }
  const tags: [string, string][] = []
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^(?:\{4:)?:(\d{2}[A-Z]?):(.*)$/.exec(line)
    if (m) tags.push([m[1], m[2]])
    else if (tags.length && !/^(-\}?|\{.*)$/.test(line.trim())) tags[tags.length - 1][1] += "\n" + line
  }
  const balance = (v: string) => {
    const m = /^(C|D)(\d{2})(\d{2})(\d{2})[A-Z]{3}(\d+),(\d*)/.exec(v)
    return m ? { amount: (m[1] === "D" ? -1 : 1) * Number(`${m[5]}.${m[6] || 0}`), date: makeDate(+m[2], +m[3], +m[4]) } : null
  }
  if (tags.filter(([t]) => t === "60F").length > 1) out.errors.push("This file has more than one statement. Upload one statement at a time.")
  let last: StatementLine | null = null
  for (const [tag, value] of tags) {
    if (tag === "25") out.account = value.trim()
    else if (tag === "28C" || tag === "28") out.statementNo ||= value.trim().split("/")[0]
    else if (tag === "60F") out.opening = balance(value)?.amount ?? null
    else if (tag === "62F") { const b = balance(value); out.closing = b?.amount ?? null; out.closingDate = b?.date ?? null; last = null }
    else if (tag === "61") {
      const m = /^(\d{2})(\d{2})(\d{2})(\d{4})?(RC|RD|C|D)[A-Z]?(\d+),(\d*)[A-Z][A-Z0-9]{3}([^\n]*)/.exec(value)
      const valueDate = m && makeDate(+m[1], +m[2], +m[3])
      if (!m || !valueDate) { out.errors.push(`Can't read this transaction: ${value.slice(0, 60)}`); last = null; continue }
      let date = valueDate
      if (m[4]) {
        // The booking date has no year; take the one nearest the value date.
        const near = [-1, 0, 1].map((d) => makeDate(2000 + +m[1] + d, +m[4].slice(0, 2), +m[4].slice(2))).filter((d) => d !== null)
        const gap = (d: string) => Math.abs(Date.parse(d) - Date.parse(valueDate))
        date = near.sort((a, b) => gap(a) - gap(b))[0] ?? valueDate
      }
      const sign = m[5] === "C" || m[5] === "RD" ? 1 : -1
      const [own, bank] = m[8].split("//")
      const reference = own.trim() && own.trim() !== "NONREF" ? own.trim() : (bank ?? "").trim()
      last = { date, description: "", reference, amount: sign * Number(`${m[6]}.${m[7] || 0}`) }
      if (last.amount) out.lines.push(last)
    } else if (tag === "86" && last) last.description = value.replace(/\?\d{2}/g, " ").replace(/\s+/g, " ").trim().slice(0, 500)
  }
  if (out.opening === null || out.closing === null) out.errors.push("The opening or closing balance (tags 60F and 62F) is missing.")
  return finish(out)
}

function finish(out: ParsedStatement) {
  if (!out.lines.length && !out.errors.length) out.errors.push("No transactions found in the file.")
  if (out.lines.length > MAX_LINES) out.errors.push(`The file has ${out.lines.length} transactions; the limit is ${MAX_LINES} per statement.`)
  return out
}

export const readStatement = (text: string) => (/^(\{1:.*|\{4:)?\s*:20:/m.test(text) ? readMt940(text) : readBankCsv(text))

/** ISO 13616 mod-97 check. */
export function ibanValid(iban: string) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban)) return false
  let r = 0
  for (const ch of iban.slice(4) + iban.slice(0, 4)) for (const d of String(parseInt(ch, 36))) r = (r * 10 + +d) % 97
  return r === 1
}
