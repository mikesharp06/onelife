import type { AccountRow } from '../db/schema'
import { sha256Hex } from '../lib/encoding'
import type { TxnInput } from './bank'

type SoFiAccountType = 'checking' | 'savings'
export type SoFiStatement = Awaited<ReturnType<typeof parseSoFiStatement>>

export function isSoFiDepositAccount(account: AccountRow) {
  return account.status === 'active' && account.type === 'depository' && /\bsofi\b/i.test(account.institution) &&
    /^(?:checking|savings)$/i.test(account.subtype ?? '') && account.currency === 'USD'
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

export async function parseSoFiStatement(text: string, filename: string) {
  const [header, ...records] = readCsv(text.replace(/^\uFEFF/, ''))
  const columns = ['date', 'description', 'type', 'amount', 'current balance', 'status']
    .map((name) => header?.findIndex((value) => value.toLowerCase() === name) ?? -1)
  if (columns.includes(-1) || new Set(header.map((value) => value.toLowerCase())).size !== header.length) {
    throw new Error('Choose a SoFi checking or savings CSV export.')
  }

  const seen = new Map<string, number>()
  let skipped = 0
  const transactions = await Promise.all(records.flatMap((record, index) => {
    const [day, description, type, rawAmount, , status] = columns.map((column) => record[column])
    const date = new Date(`${day}T00:00:00Z`)
    const amount = Number(rawAmount)
    if (record.length !== header.length || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== day || !description || !type ||
        !/^[+-]?\d+(?:\.\d{1,2})?$/.test(rawAmount) || !Number.isSafeInteger(Math.round(amount * 100)) || !status) {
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
    const fingerprint = JSON.stringify([day, Math.round(amount * 100), kind, description.toLowerCase().replace(/\s+/g, ' ')])
    const occurrence = (seen.get(fingerprint) ?? 0) + 1
    seen.set(fingerprint, occurrence)
    return [sha256Hex(fingerprint).then((key): TxnInput => ({
      sourceRef: `${key}:${occurrence}`, day, description, amount, category, categoryDetail, status: 'posted',
    }))]
  }))
  if (!transactions.length) throw new Error('This file has no posted transactions to import.')

  const match = filename.match(/^sofi[-_ ]+(checking|savings)(?:\s*[•*]+\s*(\d{4}))?(?=$|[.\s-])/i)
  return {
    transactions: transactions.sort((a, b) => a.day.localeCompare(b.day)), skipped,
    subtype: match?.[1].toLowerCase() as SoFiAccountType | undefined, last4: match?.[2],
  }
}

export function matchesSoFiStatement(account: AccountRow, statement: SoFiStatement) {
  return isSoFiDepositAccount(account) && (!statement.subtype || account.subtype?.toLowerCase() === statement.subtype) &&
    (!statement.last4 || account.last4 === statement.last4)
}
