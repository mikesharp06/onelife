import type { AccountRow, BalanceSnapshotRow } from '../db/schema'
import { addDays, addMonths } from '../lib/time'
import { accountType } from './money'

export function isFidelityInvestment(account: AccountRow) {
  return account.status === 'active' && account.currency === 'USD' && /\bfidelity\b/i.test(account.institution) &&
    accountType(account.type, account.subtype) === 'investment'
}

export interface FidelityBalance {
  day: string
  last4: string
  value: number
}

/** Read the compact history file prepared from Fidelity's portfolio summaries. */
export function parseFidelityBalances(text: string): FidelityBalance[] {
  const [header, ...lines] = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  if (header !== 'Fidelity month end,Account ending,Ending value') throw new Error('Choose the prepared Fidelity balance CSV.')
  if (!lines.length) throw new Error('The file has no month-end balances.')
  const seen = new Set<string>()
  return lines.map((line, index) => {
    const [day, last4, raw, extra] = line.trim().split(',')
    const timestamp = Date.parse(`${day}T00:00:00Z`)
    const value = Number(raw)
    if (extra !== undefined || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(timestamp) ||
        new Date(timestamp).toISOString().slice(0, 10) !== day || day !== addDays(addMonths(day, 1), -1) ||
        !/^\d{4}$/.test(last4) || !/^-?\d+\.\d{2}$/.test(raw) || !Number.isSafeInteger(Math.round(value * 100))) {
      throw new Error(`Check the balance on CSV row ${index + 2}.`)
    }
    const key = `${day}:${last4}`
    if (seen.has(key)) throw new Error(`Duplicate account and date on CSV row ${index + 2}.`)
    seen.add(key)
    return { day, last4, value }
  })
}

export function fidelityStatementMonths(snapshots: BalanceSnapshotRow[]) {
  const months = new Map<string, { day: string; cents: number; accounts: number }>()
  for (const snapshot of snapshots) {
    if (snapshot.source !== 'fidelity-statement') continue
    const month = months.get(snapshot.day) ?? { day: snapshot.day, cents: 0, accounts: 0 }
    month.cents += Math.round(snapshot.value * 100)
    month.accounts++
    months.set(snapshot.day, month)
  }
  return [...months.values()].sort((a, b) => b.day.localeCompare(a.day)).map(({ day, cents, accounts }) => ({
    day, value: cents / 100, accounts,
  }))
}
