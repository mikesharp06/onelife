import type { AccountRow, BalanceSnapshotRow, EventRow, MoneyTransactionKind, OneLifeDB, TxnRow } from '../db/schema'
import { addDays, addMonths, diffDays, toLocalDay } from '../lib/time'
import { isCardPaymentReceipt, matchStatementRows, statementInstitution } from './bankStatement'

const cents = (amount: number) => Math.round(amount * 100)
const currencyCode = (value?: string) => value && /^[A-Z]{3}$/.test(value) ? value : 'XXX'

// Older OneLife installs kept the subtype but stored investment and loan accounts as "other".
const legacySubtype = new Map<string, AccountRow['type']>([
  ['brokerage', 'investment'], ['investment', 'investment'], ['non-taxable brokerage account', 'investment'],
  ['401k', 'investment'], ['ira', 'investment'], ['roth', 'investment'], ['retirement', 'investment'],
  ['mutual fund', 'investment'], ['mortgage', 'loan'], ['student', 'loan'],
  ['auto', 'loan'], ['home equity loan', 'loan'], ['credit card', 'credit'],
])

export function accountType(type: string, subtype?: string): AccountRow['type'] {
  if (type === 'depository' || type === 'credit' || type === 'loan' || type === 'investment') return type
  if (type === 'brokerage') return 'investment'
  return legacySubtype.get(subtype?.toLowerCase() ?? '') ?? 'other'
}

export function moneyFlow(amount: number) {
  return amount > 0 ? 'in' : amount < 0 ? 'out' : undefined
}

export function formatMoney(value: number, currency = 'USD', showPlus = false) {
  currency = currencyCode(currency)
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency,
    currencyDisplay: currency === 'USD' ? 'symbol' : 'code',
    signDisplay: showPlus ? 'exceptZero' : 'auto',
  })
}

/** A URL month is optional and must be a past or current year/month. */
export function selectedMoneyMonth(value: string | null, today: string) {
  const current = addMonths(today, 0)
  if (value && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value) && value + '-01' <= current) {
    return value + '-01'
  }
  return current
}

function accountValue(account: AccountRow) {
  const type = accountType(account.type, account.subtype)
  if (type === 'credit' || type === 'loan') return account.ledger === undefined ? undefined : -account.ledger
  if (type === 'investment') return account.ledger
  if (type === 'depository') return account.ledger ?? account.available
}

export function accountSnapshot(account: AccountRow): BalanceSnapshotRow | undefined {
  const value = accountValue(account)
  if (value === undefined || !Number.isFinite(value) || !account.balanceAt ||
      !Number.isFinite(Date.parse(account.balanceAt))) return
  const day = toLocalDay(account.balanceAt)
  return { id: `${account.id}:${day}`, accountId: account.id, day, observedAt: account.balanceAt,
    currency: currencyCode(account.currency), value }
}

type CurrencyTotal = { currency: string; value: number }

export function currentNetWorth(accounts: AccountRow[]) {
  const byCurrency = new Map<string, number>()
  let asOf = ''
  let missing = 0
  for (const account of accounts) {
    if (account.status !== 'active') continue
    const value = accountValue(account)
    if (value === undefined || !Number.isFinite(value)) {
      missing++
      continue
    }
    const currency = currencyCode(account.currency)
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + cents(value))
    if (account.balanceAt && account.balanceAt > asOf && Number.isFinite(Date.parse(account.balanceAt))) asOf = account.balanceAt
  }
  const totals: CurrencyTotal[] = [...byCurrency].sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, value]) => ({ currency, value: value / 100 }))
  return { totals, asOf, missing }
}

export const PAYCHECK_WINDOW_DAYS = 7
export const PAYCHECK_SOURCES_META = 'money.paycheckSources'
export const STATEMENT_SOURCE = 'bank-statement'
const TRANSFER_WINDOW_DAYS = 3
const MAX_PAYCHECK_INTERVAL = 21
const paymentMemo = /\b(?:payment|pmt|pymt|pymnt|pmnt|autopay|ach)\b/i
type ReportingKind = MoneyTransactionKind | 'review' | 'pending'

export const REPORTING_LABELS: Record<ReportingKind, string> = {
  paycheck: 'Paycheck',
  income: 'Income',
  spend: 'Spending',
  refund: 'Refund',
  transfer: 'Transfer or card payment',
  review: 'Needs review',
  pending: 'Pending',
}

interface BankEntry {
  txn: TxnRow
  day: string
  kind: ReportingKind
  currency: string
  accountType?: AccountRow['type']
  rememberedPaycheck: boolean
  inferredPaycheck: boolean
}

export function paycheckSource(txn: TxnRow) {
  if (txn.status !== 'posted' || txn.amount <= 0) return
  // Require a payer beyond a generic bank memo before applying a rule to other deposits.
  const source = (txn.merchant ?? txn.description).toLowerCase()
    .replace(/\b(?:direct|dir)[\s.:-]*dep(?:osit)?\b/g, ' ')
    .replace(/\b(?:ach|deposit|credit|payroll|pay\s*check|wages|salary|des|uncategorized|unknown|misc(?:ellaneous)?|electronic|transaction|online)\b/g, ' ')
    .replace(/[^a-z]+/g, ' ').trim().replace(/\s+/g, ' ')
  if (source.length >= 3) return JSON.stringify([txn.accountId, source])
}

export async function getPaycheckSources(db: OneLifeDB) {
  const value = (await db.meta.get(PAYCHECK_SOURCES_META))?.value
  return new Set<string>(Array.isArray(value) ? value.filter((source): source is string => typeof source === 'string') : [])
}

const spendingCategories = new Set([
  'bank fees', 'entertainment', 'food and drink', 'general merchandise', 'general services',
  'government and non profit', 'government and nonprofit', 'home improvement', 'medical',
  'personal care', 'rent and utilities', 'transportation', 'travel',
])

function autoKind(txn: TxnRow, account?: AccountRow): ReportingKind {
  if (txn.status !== 'posted') return 'pending'
  const category = (txn.category ?? '').toLowerCase().replace(/_/g, ' ')
  const detail = txn.categoryDetail?.toUpperCase() ?? ''
  const description = txn.description ?? ''
  const type = account && accountType(account.type, account.subtype)
  const creditMemo = /\b(?:credit\s+(?:card|crd)\b.*\b(?:payment|autopay|pmt)|(?:payment|autopay|pmt)\b.*\bcredit\s+(?:card|crd))\b/i
  if (detail === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' || creditMemo.test(description) ||
      (type === 'credit' && txn.amount > 0 && isCardPaymentReceipt(description))) return 'transfer'
  const directDeposit = /\b(?:direct|dir)[\s.:-]*dep(?:osit)?\b/i.test(description)
  const nonPayrollDeposit = /\b(?:loan|tax refund|benefits?|social security|pension|reimbursement|cashback)\b/i.test(description) ||
    detail === 'TRANSFER_IN_CASH_ADVANCES_AND_LOANS' ||
    (detail.startsWith('INCOME_') && !/^INCOME_(?:WAGES|OTHER_INCOME)$/.test(detail))
  const bankPayrollMemo = (type === 'depository' || category === 'income') && directDeposit && !nonPayrollDeposit
  if (txn.amount > 0 && (detail.startsWith('INCOME_WAGES') || bankPayrollMemo ||
      /\b(?:payroll|pay\s*check|salary|wages)\b/i.test(description))) {
    return 'paycheck'
  }

  if (category === 'income') return 'income'
  if (/^TRANSFER_(?:IN|OUT)_(?:ACCOUNT_TRANSFER|INVESTMENT_AND_RETIREMENT_FUNDS|SAVINGS|CASH_ADVANCES_AND_LOANS)/.test(detail) ||
      category === 'loan disbursements') return 'transfer'
  if (txn.amount > 0 && (/\b(?:refund|purchase return|merchandise return)\b/i.test(description) ||
      spendingCategories.has(category))) return 'refund'
  if (category === 'transfer' || category === 'transfer in' || category === 'transfer out') return 'review'
  if (txn.amount < 0) return 'spend'
  return 'review'
}

function reportingDay(txn: TxnRow, kind: ReportingKind) {
  const nextMonth = addMonths(txn.day, 1)
  if (txn.budgetMonth === 'next') return nextMonth
  const earlyPaycheck = kind === 'paycheck' && txn.amount > 0 && diffDays(txn.day, nextMonth) <= PAYCHECK_WINDOW_DAYS
  return txn.budgetMonth !== 'posted' && earlyPaycheck ? nextMonth : txn.day
}

function accountMap(accounts: AccountRow[]) {
  return new Map(accounts.map((account) => [account.id, account]))
}

function accountIdentity(account?: AccountRow) {
  if (!account?.last4) return
  const institution = account.institution.trim().toLowerCase()
  if (!institution || institution === 'bank') return
  return [institution, account.last4, account.name.trim().toLowerCase(),
    accountType(account.type, account.subtype), account.currency].join('\0')
}

function duplicateKey(txn: TxnRow, account?: AccountRow) {
  const identity = accountIdentity(account)
  if (!identity || txn.status !== 'posted' || !Number.isFinite(txn.amount)) return
  const description = (txn.merchant ?? txn.description).trim().toLowerCase().replace(/\s+/g, ' ')
  if (description) return JSON.stringify([identity, txn.day, cents(txn.amount), description])
}

function withoutArchivedDuplicates(txns: TxnRow[], accounts: ReadonlyMap<string, AccountRow>) {
  // A reconnect can leave downloaded transactions under an archived account ID.
  const liveCounts = new Map<string, number>()
  for (const txn of txns) {
    const account = accounts.get(txn.accountId)
    if (account?.status !== 'active') continue
    const key = duplicateKey(txn, account)
    if (key) liveCounts.set(key, (liveCounts.get(key) ?? 0) + 1)
  }
  return txns.filter((txn) => {
    const account = accounts.get(txn.accountId)
    if (account?.status !== 'disconnected') return true
    const key = duplicateKey(txn, account)
    const copies = key ? liveCounts.get(key) : undefined
    if (!key || !copies) return true
    liveCounts.set(key, copies - 1)
    return false
  })
}

function withoutStatementDuplicates(txns: TxnRow[], accounts: ReadonlyMap<string, AccountRow>) {
  const byAccount = new Map<string, { imported: TxnRow[]; synced: TxnRow[] }>()
  for (const txn of txns) {
    if (txn.source !== STATEMENT_SOURCE) continue
    const group = byAccount.get(txn.accountId) ?? { imported: [], synced: [] }
    group.imported.push(txn)
    byAccount.set(txn.accountId, group)
  }
  if (!byAccount.size) return txns
  for (const txn of txns) {
    if (txn.status === 'posted' && txn.source === accounts.get(txn.accountId)?.source) byAccount.get(txn.accountId)?.synced.push(txn)
  }
  const duplicates = new Set<TxnRow>()
  for (const [id, { imported, synced }] of byAccount) {
    const account = accounts.get(id)
    if (!account) continue
    const matched = matchStatementRows(imported, synced, statementInstitution(account) === 'Capital One')
    for (const txn of matched) duplicates.add(txn)
  }
  return txns.filter((txn) => !duplicates.has(txn))
}

function mentionsAccount(txn: TxnRow, account: AccountRow) {
  const memo = ` ${txn.description.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  return [account.name, account.subtype].some((value) => {
    const name = value?.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    return !!name && name !== 'account' && memo.includes(` ${name} `)
  })
}

function inferPaychecks(entries: BankEntry[]) {
  const byPayer = new Map<string, BankEntry[]>()
  for (const entry of entries) {
    const { txn } = entry
    if (entry.accountType !== 'depository' || !['review', 'paycheck'].includes(entry.kind)) continue
    if (entry.kind === 'review' && (txn.merchant || txn.categoryDetail || (txn.category && txn.category !== 'other') ||
        /\b(?:transfer|xfer|wire|checking|savings|brokerage|payment|refund|reversal|rebate|reimbursement|interest|dividend)\b/i.test(txn.description))) continue
    const payer = paycheckSource(txn)
    if (!payer) continue
    const deposits = byPayer.get(payer)
    if (deposits) deposits.push(entry)
    else byPayer.set(payer, [entry])
  }
  for (const deposits of byPayer.values()) {
    deposits.sort((a, b) => a.txn.day.localeCompare(b.txn.day))
    for (let i = 1; i < deposits.length; i++) {
      const earlier = deposits[i - 1]
      const later = deposits[i]
      const gap = diffDays(earlier.txn.day, later.txn.day)
      const endOfMonth = (entry: BankEntry) => diffDays(entry.txn.day, addMonths(entry.txn.day, 1)) <= PAYCHECK_WINDOW_DAYS
      const midMonth = (entry: BankEntry) => Number(entry.txn.day.slice(-2)) >= 9 && Number(entry.txn.day.slice(-2)) <= 19
      const fitsSchedule = (endOfMonth(earlier) && midMonth(later)) || (midMonth(earlier) && endOfMonth(later))
      const comparable = Math.min(earlier.txn.amount, later.txn.amount) >= Math.max(earlier.txn.amount, later.txn.amount) * 0.75
      if (gap < 10 || gap > MAX_PAYCHECK_INTERVAL || !fitsSchedule || !comparable) continue
      for (const entry of [earlier, later]) {
        if (entry.kind !== 'review') continue
        entry.kind = 'paycheck'
        entry.inferredPaycheck = true
      }
    }
  }
}

function reportTransactions(txns: TxnRow[], accounts: ReadonlyMap<string, AccountRow>, paycheckSources: ReadonlySet<string>) {
  const entries = withoutStatementDuplicates(withoutArchivedDuplicates(txns, accounts), accounts).map((txn): BankEntry => {
    const account = accounts.get(txn.accountId)
    const type = account ? accountType(account.type, account.subtype) : undefined
    const source = type === 'depository' ? paycheckSource(txn) : undefined
    const rememberedPaycheck = !!source && paycheckSources.has(source)
    return {
      txn,
      day: txn.day,
      kind: txn.status === 'posted' ? txn.budgetKind ?? (rememberedPaycheck ? 'paycheck' : autoKind(txn, account)) : 'pending',
      currency: currencyCode(account?.currency),
      accountType: type,
      rememberedPaycheck,
      inferredPaycheck: false,
    }
  })
  // Pair obvious movements across linked accounts. An ambiguous match stays in review.
  const candidates = new Map<string, typeof entries>()
  for (const entry of entries) {
    const { txn, currency, kind } = entry
    const eligible = kind === 'transfer' || kind === 'review' || (kind === 'spend' &&
      (!txn.category || ['other', 'loan payments'].includes(txn.category) || paymentMemo.test(txn.description)))
    if (!eligible || (txn.budgetKind && txn.budgetKind !== 'transfer') ||
        !Number.isFinite(txn.amount) || txn.amount === 0 || currency === 'XXX' ||
        !accounts.has(txn.accountId)) continue
    const key = `${currency}:${cents(txn.amount)}`
    const group = candidates.get(key)
    if (group) group.push(entry)
    else candidates.set(key, [entry])
  }
  const hasTransferHint = (entry: BankEntry) =>
    entry.kind === 'transfer' || /^transfer(?:[ _]|$)/i.test(entry.txn.category ?? '')
  const hasMatchingAccountMemos = (a: BankEntry, b: BankEntry) =>
    a.accountType === 'depository' && b.accountType === 'depository' &&
    mentionsAccount(a.txn, accounts.get(b.txn.accountId)!) && mentionsAccount(b.txn, accounts.get(a.txn.accountId)!)
  const nearOpposites = (entry: BankEntry) => (candidates.get(`${entry.currency}:${-cents(entry.txn.amount)}`) ?? [])
    .filter((other) => other.txn.accountId !== entry.txn.accountId &&
      Math.abs(diffDays(entry.txn.day, other.txn.day)) <= TRANSFER_WINDOW_DAYS &&
      (hasTransferHint(entry) || hasTransferHint(other) || hasMatchingAccountMemos(entry, other)))
  const pairs = new Set<string>()
  for (const group of candidates.values()) {
    for (const entry of group) {
      const matches = nearOpposites(entry)
      if (matches.length === 1 && nearOpposites(matches[0]).length === 1) pairs.add(entry.txn.id)
    }
  }
  for (const entry of entries) {
    if (pairs.has(entry.txn.id)) entry.kind = 'transfer'
  }
  inferPaychecks(entries)
  return entries.map((entry) => ({ ...entry, day: reportingDay(entry.txn, entry.kind) }))
}

function contribution(entry: BankEntry) {
  const { txn, kind, accountType } = entry
  if (kind === 'pending' || kind === 'transfer' || !Number.isFinite(txn.amount)) return
  const amount = cents(txn.amount)
  // Ambiguous posted checking/savings movements still affect cash flow. Card credits
  // reduce card spending. Keep labels marked for review and let local overrides win.
  if (kind === 'review') {
    if (accountType !== 'depository' && accountType !== 'credit') return
    return {
      income: accountType === 'depository' ? Math.max(0, amount) : 0,
      spent: Math.max(0, -amount),
      refunds: accountType === 'credit' ? Math.max(0, amount) : 0,
    }
  }
  return kind === 'income' || kind === 'paycheck' ? { income: amount, spent: 0, refunds: 0 }
    : kind === 'refund' ? { income: 0, spent: 0, refunds: Math.abs(amount) }
    : { income: 0, spent: -amount, refunds: 0 }
}

function monthlyFlows(entries: BankEntry[]) {
  const flows = new Map<string, { income: number; spent: number; refunds: number }>()
  for (const entry of entries) {
    const row = contribution(entry)
    if (!row) continue
    const total = flows.get(entry.currency) ?? { income: 0, spent: 0, refunds: 0 }
    total.income += row.income
    total.spent += row.spent
    total.refunds += row.refunds
    flows.set(entry.currency, total)
  }
  return [...flows].sort(([a], [b]) => a.localeCompare(b)).map(([currency, { income, spent, refunds }]) => ({
    currency, income: income / 100, purchases: spent / 100, refunds: refunds / 100,
    spend: (spent - refunds) / 100, savings: (income - spent + refunds) / 100,
  }))
}

function cashFlowHistoryStarts(accounts: ReadonlyMap<string, AccountRow>, posted: TxnRow[]) {
  const starts = new Map<string, { currency: string; day: string }>()
  for (const txn of posted) {
    if (starts.has(txn.accountId)) continue
    const account = accounts.get(txn.accountId)
    if (account?.status !== 'active') continue
    const type = accountType(account.type, account.subtype)
    if (type === 'depository' || type === 'credit') {
      starts.set(txn.accountId, { currency: currencyCode(account.currency), day: txn.day })
    }
  }
  return [...starts.values()]
}

export async function loadMoneyHistory(db: OneLifeDB, today: string) {
  return db.transaction('r', [db.account, db.txn, db.event, db.meta], async () => {
    const [accounts, transactions, logged, paycheckSources] = await Promise.all([
      db.account.toArray(),
      db.txn.where('day').belowOrEqual(today).toArray(),
      db.event.where('day').belowOrEqual(today).filter((row) => row.type === 'saving').reverse().toArray(),
      getPaycheckSources(db),
    ])
    const accountsById = accountMap(accounts)
    const posted = transactions.filter((txn) => txn.status === 'posted')
    return {
      accountsById,
      entries: reportTransactions(transactions, accountsById, paycheckSources),
      logged,
      worth: currentNetWorth(accounts),
      firstPostedDay: posted[0]?.day,
      lastPostedDay: posted.at(-1)?.day,
      cashFlowHistoryStarts: cashFlowHistoryStarts(accountsById, posted),
    }
  })
}

type MoneyHistory = Awaited<ReturnType<typeof loadMoneyHistory>>

function currenciesWithPartialHistory(history: MoneyHistory, start: string) {
  // The first posted transaction is the earliest history we can verify for an account.
  return new Set(history.cashFlowHistoryStarts.filter(({ day }) => day > start).map(({ currency }) => currency))
}

export function monthlyMoney(history: MoneyHistory, start: string, today: string) {
  const current = start === addMonths(today, 0)
  const through = current ? today : addDays(addMonths(start, 1), -1)
  const inMonth = (day: string) => day >= start && day <= through
  const entries = history.entries.filter((entry) => inMonth(entry.day))
  // An early paycheck stays visible on its posting date until its reporting month opens.
  const transactions = history.entries.flatMap((entry) => {
    if (inMonth(entry.day)) return [{ ...entry, displayDay: entry.day }]
    if (entry.day > today && inMonth(entry.txn.day)) return [{ ...entry, displayDay: entry.txn.day }]
    return []
  }).sort((a, b) => b.displayDay.localeCompare(a.displayDay) || b.txn.day.localeCompare(a.txn.day))
  const logged = history.logged.filter((row: EventRow) => inMonth(row.day))
  return {
    accountsById: history.accountsById,
    transactions,
    logged,
    savingsLogged: logged.reduce((sum, row) => sum + cents(row.amount ?? 0), 0) / 100,
    worth: current ? history.worth : undefined,
    flows: monthlyFlows(entries),
    partialCurrencies: currenciesWithPartialHistory(history, start),
    reviewCount: entries.filter((entry) => entry.kind === 'review').length,
  }
}

export function monthlyMoneyTrends(history: MoneyHistory, today: string) {
  const byMonth = new Map<string, BankEntry[]>()
  for (const entry of history.entries) {
    if (entry.day > today || entry.kind === 'pending') continue
    const month = addMonths(entry.day, 0)
    const entries = byMonth.get(month)
    if (entries) entries.push(entry)
    else byMonth.set(month, [entry])
  }
  return [...byMonth].sort(([a], [b]) => b.localeCompare(a)).map(([month, entries]) => ({
    month,
    flows: monthlyFlows(entries),
    partialCurrencies: currenciesWithPartialHistory(history, month),
  }))
}

export function yearlyMoney(history: MoneyHistory, year: string, today: string) {
  const start = `${year}-01-01`
  const through = today.startsWith(year) ? today : `${year}-12-31`
  const inYear = (day: string) => day >= start && day <= through
  const entries = history.entries.filter((entry) => inYear(entry.day))
  const savingsByMonth = new Map<string, number>()
  for (const row of history.logged) {
    if (!inYear(row.day)) continue
    const month = addMonths(row.day, 0)
    savingsByMonth.set(month, (savingsByMonth.get(month) ?? 0) + cents(row.amount ?? 0))
  }
  const trends = new Map(monthlyMoneyTrends(history, today).map((row) => [row.month, row.flows]))
  const months = Array.from({ length: Number(through.slice(5, 7)) }, (_, i) => {
    const month = addMonths(start, i)
    return { month, flows: trends.get(month) ?? [], savings: (savingsByMonth.get(month) ?? 0) / 100 }
  })
  return {
    flows: monthlyFlows(entries),
    savingsLogged: [...savingsByMonth.values()].reduce((sum, amount) => sum + amount, 0) / 100,
    partialCurrencies: currenciesWithPartialHistory(history, start),
    months,
  }
}

/** Goals use the same reporting dates and categories as Money and only count USD. */
export async function moneyGoalDays(db: OneLifeDB, from: string, to: string, metric: 'spend' | 'savings') {
  const days = new Map<string, number>()
  const [accounts, transactions, paycheckSources] = await Promise.all([
    db.account.toArray(),
    db.txn.where('day').between(addDays(addMonths(from, -1), -MAX_PAYCHECK_INTERVAL - TRANSFER_WINDOW_DAYS),
      addDays(to, MAX_PAYCHECK_INTERVAL + TRANSFER_WINDOW_DAYS), true, true).toArray(),
    getPaycheckSources(db),
  ])
  for (const entry of reportTransactions(transactions, accountMap(accounts), paycheckSources)) {
    if (entry.currency !== 'USD' || entry.day < from || entry.day > to) continue
    const row = contribution(entry)
    if (!row) continue
    const spend = row.spent - row.refunds
    days.set(entry.day, (days.get(entry.day) ?? 0) + (metric === 'spend' ? spend : row.income - spend))
  }
  for (const [day, amount] of days) days.set(day, amount / 100)
  return days
}
