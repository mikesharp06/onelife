import type { AccountRow, BalanceSnapshotRow, OneLifeDB, TxnRow } from '../db/schema'
import { addDays, addMonths, toLocalDay } from '../lib/time'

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

function netWorth(accounts: AccountRow[], snapshots: BalanceSnapshotRow[], from: string, through: string, current: boolean) {
  const latest = new Map<string, BalanceSnapshotRow>()
  if (!current) {
    for (const snapshot of snapshots) {
      const previous = latest.get(snapshot.accountId)
      if (Number.isFinite(snapshot.value) && (!previous || previous.observedAt < snapshot.observedAt)) {
        latest.set(snapshot.accountId, snapshot)
      }
    }
  }

  for (const account of accounts) {
    if (account.status !== 'active') continue
    if (current) {
      const value = accountValue(account)
      if (value !== undefined && Number.isFinite(value)) latest.set(account.id, {
        id: account.id, accountId: account.id, day: through, observedAt: account.balanceAt ?? '',
        currency: currencyCode(account.currency), value,
      })
    } else {
      // Older backup files have the latest account balance but no daily snapshot store.
      const snapshot = accountSnapshot(account)
      if (snapshot && snapshot.day >= from && snapshot.day <= through &&
          (!latest.has(account.id) || latest.get(account.id)!.observedAt < snapshot.observedAt)) {
        latest.set(account.id, snapshot)
      }
    }
  }

  const byCurrency = new Map<string, number>()
  let asOf = ''
  for (const row of latest.values()) {
    const currency = currencyCode(row.currency)
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + cents(row.value))
    if (row.observedAt > asOf && Number.isFinite(Date.parse(row.observedAt))) asOf = row.observedAt
  }
  const totals: CurrencyTotal[] = [...byCurrency].sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, value]) => ({ currency, value: value / 100 }))
  return { totals, asOf }
}

function transactionKind(txn: TxnRow, account?: AccountRow) {
  const category = (txn.category ?? '').toLowerCase().replace(/_/g, ' ')
  if (category === 'transfer in' || category === 'transfer out' || category === 'transfer') return 'transfer'
  if (txn.categoryDetail?.toUpperCase() === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') return 'transfer'

  // Older Plaid rows only contain the primary category. Recognize common explicit card-payment memos.
  const description = txn.description ?? ''
  if (/\b(?:credit\s+(?:card|crd)\b.*\b(?:payment|autopay|pmt)|(?:payment|autopay|pmt)\b.*\bcredit\s+(?:card|crd))\b/i.test(description) ||
      (account?.type === 'credit' && /\b(?:thank you|autopay|payment received)\b/i.test(description)
        && /\b(?:payment|autopay|pmt)\b/i.test(description))) return 'transfer'

  if (category === 'income') return 'income'
  // A credit with a spending category is a refund. Apply it to the posted-spend total.
  return category || txn.amount < 0 ? 'spend' : 'income'
}

function includeTransaction(txn: TxnRow, account?: AccountRow) {
  if (txn.status !== 'posted' || !Number.isFinite(txn.amount)) return
  const kind = transactionKind(txn, account)
  if (kind === 'transfer') return
  return {
    currency: currencyCode(account?.currency),
    spend: kind === 'spend' ? -cents(txn.amount) : 0,
    income: kind === 'income' ? cents(txn.amount) : 0,
  }
}

function accountMap(accounts: AccountRow[]) {
  return new Map(accounts.map((account) => [account.id, account]))
}

export async function monthlyMoney(db: OneLifeDB, start: string, today: string) {
  const current = start === addMonths(today, 0)
  const through = current ? today : addDays(addMonths(start, 1), -1)
  return db.transaction('r', [db.account, db.txn, db.event, db.balanceSnapshot], async () => {
    const [accounts, transactions, logged, snapshots] = await Promise.all([
      db.account.toArray(),
      db.txn.where('day').between(start, through, true, true).reverse().toArray(),
      db.event.where('day').between(start, through, true, true)
        .filter((row) => row.type === 'saving').reverse().toArray(),
      current ? [] : db.balanceSnapshot.where('day').between(start, through, true, true).toArray(),
    ])
    const byAccount = accountMap(accounts)
    const flows = new Map<string, { spend: number; income: number }>()
    for (const txn of transactions) {
      const row = includeTransaction(txn, byAccount.get(txn.accountId))
      if (!row) continue
      const existing = flows.get(row.currency) ?? { income: 0, spend: 0 }
      flows.set(row.currency, { income: existing.income + row.income, spend: existing.spend + row.spend })
    }

    return {
      transactions,
      accountsById: byAccount,
      logged,
      savingsLogged: logged.reduce((sum, row) => sum + cents(row.amount ?? 0), 0) / 100,
      worth: netWorth(accounts, snapshots, start, through, current),
      flows: [...flows].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amounts]) => ({
        currency, spend: amounts.spend / 100, savings: (amounts.income - amounts.spend) / 100,
      })),
    }
  })
}

/** Goals with dollar targets use USD transactions. Unknown currencies stay out of dollar totals. */
export async function moneyGoalDays(db: OneLifeDB, from: string, to: string, metric: 'spend' | 'savings') {
  const days = new Map<string, number>()
  const [accounts, transactions] = await Promise.all([
    db.account.toArray(),
    db.txn.where('day').between(from, to, true, true).toArray(),
  ])
  const byAccount = accountMap(accounts)
  for (const txn of transactions) {
    const row = includeTransaction(txn, byAccount.get(txn.accountId))
    if (row?.currency !== 'USD') continue
    const amount = metric === 'spend' ? row.spend : row.income - row.spend
    days.set(txn.day, (days.get(txn.day) ?? 0) + amount)
  }
  for (const [day, amount] of days) days.set(day, amount / 100)
  return days
}
