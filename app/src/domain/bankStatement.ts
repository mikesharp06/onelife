import type { AccountRow } from '../db/schema'
import { sha256Hex } from '../lib/encoding'
import { addDays } from '../lib/time'
import type { TxnInput } from './bank'

type Institution = 'SoFi' | 'Capital One' | 'Citi'
type StatementTransaction = Omit<TxnInput, 'sourceRef'> & { kind: string }

export interface BankStatement {
  institution: Institution
  subtype?: string
  last4?: string
  transactions: TxnInput[]
  skipped: number
}

export function statementInstitution(account: AccountRow): Institution | undefined {
  if (account.status !== 'active' || account.currency !== 'USD') return
  if (account.type === 'depository' && /\bsofi\b/i.test(account.institution) && /^(?:checking|savings)$/i.test(account.subtype ?? '')) return 'SoFi'
  if (account.type === 'credit' && /\bcapital\s*one\b/i.test(account.institution)) return 'Capital One'
  if (account.type === 'credit' && /\bciti(?:bank)?\b/i.test(account.institution)) return 'Citi'
}

function readCsv(text: string) {
  const records: string[][] = []
  let record: string[] = []
  let field = ''
  let quoted = false
  let closedQuote = false
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    if (quoted) {
      if (character !== '"') field += character
      else if (text[index + 1] === '"') {
        field += '"'
        index++
      } else {
        quoted = false
        closedQuote = true
      }
    } else if (character === ',' || character === '\r' || character === '\n') {
      record.push(field.trim())
      field = ''
      closedQuote = false
      if (character !== ',') {
        if (record.some(Boolean)) records.push(record)
        record = []
        if (character === '\r' && text[index + 1] === '\n') index++
      }
    } else if (character === '"' && !field && !closedQuote) quoted = true
    else if (closedQuote || character === '"') throw new Error('The CSV contains an invalid quoted field.')
    else field += character
  }
  if (quoted) throw new Error('The CSV ends inside a quoted field.')
  record.push(field.trim())
  if (record.some(Boolean)) records.push(record)
  return records
}

function validDate(day: string) {
  const date = new Date(`${day}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === day
}

function validAmount(value: string) {
  return /^[+-]?\d+(?:\.\d{1,2})?$/.test(value) && Number.isSafeInteger(Math.round(Number(value) * 100))
}

export function isCardPaymentReceipt(description: string) {
  return /\b(?:thank\s*you|autopay|payment received|(?:ach|online|mobile|auto(?:matic)?)\s+(?:payment|pmt|pymt|pymnt|pmnt))\b/i.test(description)
}

async function statementTransactions(rows: StatementTransaction[]) {
  const seen = new Map<string, number>()
  const transactions = await Promise.all(rows.map(async ({ kind, ...row }): Promise<TxnInput> => {
    const fingerprint = JSON.stringify([row.day, Math.round(row.amount * 100), kind, row.description.toLowerCase().replace(/\s+/g, ' ')])
    const occurrence = (seen.get(fingerprint) ?? 0) + 1
    seen.set(fingerprint, occurrence)
    return { ...row, sourceRef: `${await sha256Hex(fingerprint)}:${occurrence}` }
  }))
  if (!transactions.length) throw new Error('This file has no posted transactions to import.')
  return transactions.sort((a, b) => a.day.localeCompare(b.day))
}

async function parseSoFi(records: string[][], filename: string): Promise<BankStatement> {
  let skipped = 0
  const posted = records.flatMap(([day, description, type, rawAmount, , status], index): StatementTransaction[] => {
    const amount = Number(rawAmount)
    if (!validDate(day) || !description || !type || !validAmount(rawAmount) || !status) {
      throw new Error(`Check the data on CSV row ${index + 2}.`)
    }
    if (status.toLowerCase() !== 'posted') {
      skipped++
      return []
    }
    const kind = type.toUpperCase()
    const category = kind === 'INTERNAL_TRANSFER' ? (amount >= 0 ? 'transfer in' : 'transfer out')
      : kind === 'INTEREST' || kind === 'BONUS' ? 'income'
      : kind === 'DEBIT_CARD' ? 'general merchandise' : undefined
    const categoryDetail = kind === 'INTERNAL_TRANSFER'
      ? (amount >= 0 ? 'TRANSFER_IN_ACCOUNT_TRANSFER' : 'TRANSFER_OUT_ACCOUNT_TRANSFER') : undefined
    return [{ kind, day, description, amount, category, categoryDetail, status: 'posted' }]
  })
  const match = filename.match(/^sofi[-_ ]+(checking|savings)(?:\s*[•*]+\s*(\d{4}))?(?=$|[.\s-])/i)
  return {
    institution: 'SoFi', transactions: await statementTransactions(posted), skipped,
    subtype: match?.[1].toLowerCase(), last4: match?.[2],
  }
}

async function parseCapitalOne(records: string[][]): Promise<BankStatement> {
  const cards = new Set<string>()
  const rows = records.map(([day, card, description, type, debit, credit], index): StatementTransaction => {
    const value = debit || credit
    if (!validDate(day) || !/^\d{4}$/.test(card) || !description || !type ||
        (!!debit === !!credit) || !validAmount(value) || Number(value) <= 0) {
      throw new Error(`Check the data on CSV row ${index + 2}.`)
    }
    cards.add(card)
    const amount = debit ? -Number(value) : Number(value)
    const kind = type.toLowerCase()
    const payment = amount > 0 && kind === 'payment/credit' &&
      /\b(?:payment|pmt|pymt|pymnt|pmnt|autopay|thank\s*you)\b/i.test(description)
    return { kind, day, description, amount, status: 'posted',
      category: payment ? 'loan payments' : 'general merchandise',
      categoryDetail: payment ? 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' : undefined }
  })
  if (cards.size > 1) throw new Error('Choose an export containing one Capital One card number.')
  return { institution: 'Capital One', last4: cards.values().next().value, transactions: await statementTransactions(rows), skipped: 0 }
}

async function parseCiti(records: string[][]): Promise<BankStatement> {
  let skipped = 0
  const rows = records.flatMap(([status, date, description, debit, credit], index): StatementTransaction[] => {
    if (status && status.toLowerCase() !== 'cleared') {
      skipped++
      return []
    }
    const parts = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
    const day = parts ? `${parts[3]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}` : ''
    const value = debit || credit
    if (!status || !validDate(day) || !description ||
        (!!debit === !!credit) || !validAmount(value) || (debit ? Number(value) <= 0 : Number(value) >= 0)) {
      throw new Error(`Check the data on CSV row ${index + 2}.`)
    }
    const payment = !!credit && isCardPaymentReceipt(description)
    return [{ kind: debit ? 'debit' : 'credit', day, description, amount: -Number(value), status: 'posted',
      category: payment ? 'loan payments' : 'general merchandise',
      categoryDetail: payment ? 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' : undefined }]
  })
  return { institution: 'Citi', transactions: await statementTransactions(rows), skipped }
}

export async function parseBankStatement(text: string, filename: string): Promise<BankStatement> {
  const [header = [], ...records] = readCsv(text.replace(/^\uFEFF/, ''))
  const names = header.map((value) => value.toLowerCase())
  if (new Set(names).size !== header.length) throw new Error('The CSV contains duplicate column names.')
  const columns = (fields: string[]) => fields.map((field) => names.indexOf(field))
  const soFi = columns(['date', 'description', 'type', 'amount', 'current balance', 'status'])
  const capitalOne = columns(['posted date', 'card no.', 'description', 'category', 'debit', 'credit'])
  const citi = columns(['status', 'date', 'description', 'debit', 'credit'])
  const index = records.findIndex((row) => row.length !== header.length)
  if (index !== -1) throw new Error(`Check the columns on CSV row ${index + 2}.`)
  if (!soFi.includes(-1)) return parseSoFi(records.map((row) => soFi.map((column) => row[column])), filename)
  if (names.includes('transaction date') && !capitalOne.includes(-1)) {
    return parseCapitalOne(records.map((row) => capitalOne.map((column) => row[column])))
  }
  if (names.includes('member name') && !citi.includes(-1)) return parseCiti(records.map((row) => citi.map((column) => row[column])))
  throw new Error('Choose a SoFi, Capital One, or Citi CSV export.')
}

export function matchesBankStatement(account: AccountRow, statement: BankStatement) {
  return statementInstitution(account) === statement.institution && (!statement.subtype || account.subtype?.toLowerCase() === statement.subtype) &&
    (!statement.last4 || account.last4 === statement.last4)
}

type PostedAmount = { day: string; amount: number }

export function matchStatementRows<T extends PostedAmount>(rows: T[], synced: PostedAmount[], allowNextDay: boolean) {
  const key = (txn: PostedAmount, day = txn.day) => `${day}:${Math.round(txn.amount * 100)}`
  const counts = new Map<string, number>()
  for (const txn of synced) {
    const id = key(txn)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const matches = new Set<T>()
  const unmatched = new Map<string, T[]>()
  for (const row of rows) {
    const id = key(row)
    const copies = counts.get(id) ?? 0
    if (copies) {
      counts.set(id, copies - 1)
      matches.add(row)
    } else if (allowNextDay) {
      const next = key(row, addDays(row.day, 1))
      const candidates = unmatched.get(next) ?? []
      candidates.push(row)
      unmatched.set(next, candidates)
    }
  }
  for (const [id, rows] of unmatched) {
    if (rows.length === 1 && counts.get(id) === 1) matches.add(rows[0])
  }
  return matches
}
