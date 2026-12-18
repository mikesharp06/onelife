import Dexie, { type EntityTable } from 'dexie'
import { accountSnapshot } from '../domain/money'

/**
 * On-device database (IndexedDB via Dexie). This is the ONLY place user data lives.
 * Schema changes: add a new db.version(n) block below; never edit an old one.
 * Bump EXPORT_FORMAT in backup.ts and add a migration there when the export shape changes.
 */

export interface MetaRow {
  key: string
  value: unknown
}

export interface LockRow {
  id: 'primary'
  credentialId: string // base64url
  publicKey: string // base64url SPKI
  alg: number // COSE algorithm, -7 = ES256
  createdAt: string
  lastUsedAt?: string
}

export type IntegrationStatus = 'disconnected' | 'connected' | 'error' | 'needs_reauth'

export interface IntegrationRow {
  provider: string // 'teller' | 'google_health' | 'github' | ... (provider-agnostic)
  status: IntegrationStatus
  label?: string
  lastSyncAt?: string
  cursor?: string // provider sync position
  tokenCipher?: string // AES-GCM ciphertext (base64url); never exported
  errorLog?: { at: string; message: string }[]
}

export interface SnapshotRow {
  id: string // 'pre-import'
  createdAt: string
  payload: string // JSON export taken right before an import, for undo
}

export type Area = 'health' | 'money' | 'fun'

export type EventType = 'workout' | 'social' | 'fun' | 'hobby' | 'saving' | 'note' // 'note': legacy, no longer created

export interface EventRow {
  id: string
  type: EventType
  title: string
  subtype?: string // workout type, fun kind, hobby name
  startAt: string // UTC ISO
  day: string // local day of startAt
  durationMin?: number
  amount?: number // dollars, for 'saving'
  effort?: number // 1–5
  rating?: number // 1–5
  place?: string
  notes?: string
  personIds?: string[]
  sourceRef?: string // set when created from a Shortcut link, for dedupe
  createdAt: string
}

export interface ObservationRow {
  id: string
  metricKey: string
  value: number
  observedAt: string // UTC ISO
  day: string
  source: string // 'manual' | 'shortcut' | 'apple_health' | ...
  sourceRef: string // unique per (metricKey, source)
}

export interface PersonRow {
  id: string
  name: string
  relationship?: string
  createdAt: string
}

export type InteractionKind = 'in_person' | 'call' | 'text' | 'other'

export interface InteractionRow {
  id: string
  personId: string
  eventId?: string
  day: string
  kind: InteractionKind
  note?: string
}

export type GoalDirection = 'at_least' | 'at_most' | 'range'
export type GoalPeriod = 'day' | 'week' | 'month'

export interface GoalRow {
  id: string
  area: Area
  title: string
  why?: string
  metricKey: string
  target: number
  targetMax?: number // for 'range'
  direction: GoalDirection
  period: GoalPeriod
  startDay: string
  endDay?: string
  status: 'active' | 'paused' | 'done'
  createdAt: string
}

export interface CelebrationRow {
  id: string // `${goalId}:${periodStart}`
  at: string
}

/** A bank or card account, from a sync provider or a file import (Phase 2). */
export interface AccountRow {
  id: string // `${source}:${sourceRef}`
  source: string // 'teller' | 'file'
  sourceRef: string // the provider's account id
  enrollmentId?: string // groups accounts from one bank login
  institution: string
  name: string
  type: 'depository' | 'credit' | 'loan' | 'investment' | 'other'
  subtype?: string // checking, savings, credit_card…
  last4?: string
  currency: string
  available?: number
  ledger?: number // current balance; for cards, what you owe
  balanceAt?: string // UTC ISO of the last balance read
  status: 'active' | 'disconnected'
  createdAt: string
}

export interface BalanceSnapshotRow {
  id: string
  accountId: string
  day: string
  observedAt: string
  currency: string
  value: number
  source?: 'fidelity-statement'
}

/** A bank transaction. `amount` is negative when money leaves you (purchases, payments out). */
export type MoneyTransactionKind = 'paycheck' | 'income' | 'spend' | 'refund' | 'transfer'

export interface TxnRow {
  id: string
  accountId: string
  source: string
  sourceRef: string // the provider's transaction id; unique per source
  day: string // the bank's own date (YYYY-MM-DD), already a local day
  amount: number
  description: string
  merchant?: string
  category?: string
  categoryDetail?: string
  budgetKind?: MoneyTransactionKind
  budgetMonth?: 'posted' | 'next'
  status: 'pending' | 'posted'
  updatedAt: string
}

export class OneLifeDB extends Dexie {
  meta!: EntityTable<MetaRow, 'key'>
  lock!: EntityTable<LockRow, 'id'>
  integration!: EntityTable<IntegrationRow, 'provider'>
  snapshot!: EntityTable<SnapshotRow, 'id'>
  event!: EntityTable<EventRow, 'id'>
  observation!: EntityTable<ObservationRow, 'id'>
  person!: EntityTable<PersonRow, 'id'>
  interaction!: EntityTable<InteractionRow, 'id'>
  goal!: EntityTable<GoalRow, 'id'>
  celebration!: EntityTable<CelebrationRow, 'id'>
  account!: EntityTable<AccountRow, 'id'>
  txn!: EntityTable<TxnRow, 'id'>
  balanceSnapshot!: EntityTable<BalanceSnapshotRow, 'id'>

  constructor(name = 'onelife') {
    super(name)
    this.version(1).stores({
      meta: 'key',
      lock: 'id',
      integration: 'provider',
      snapshot: 'id',
    })
    // Phase 1: capture & goals.
    this.version(2).stores({
      checkIn: 'day',
      event: 'id, type, day, startAt, sourceRef',
      observation: 'id, metricKey, day, &[metricKey+source+sourceRef]',
      person: 'id, name',
      interaction: 'id, personId, day, eventId',
      goal: 'id, status, area',
      celebration: 'id',
    })
    // Check-ins removed at the owner's request (decision 014).
    this.version(3).stores({ checkIn: null })
    // Phase 2: bank accounts and transactions (decision 015).
    this.version(4).stores({
      account: 'id, source, enrollmentId',
      txn: 'id, accountId, day, status, &[source+sourceRef]',
    })
    this.version(5).stores({}).upgrade(async (tx) => {
      const integration = tx.table<IntegrationRow, string>('integration')
      await integration.toCollection().filter((row) => row.provider.startsWith('plaid:')).modify((row) => {
        delete row.tokenCipher
        row.status = 'disconnected'
      })
      const accounts = tx.table<AccountRow, string>('account')
      await accounts.where('source').equals('plaid').modify({ status: 'disconnected' })
      await tx.table('meta').bulkDelete(['bank.proxyUrl', 'bank.keyCipher'])
    })
    this.version(6).stores({ balanceSnapshot: 'id, accountId, day' }).upgrade(async (tx) => {
      const accounts = await tx.table<AccountRow, string>('account').toArray()
      await tx.table('balanceSnapshot').bulkPut(accounts.flatMap((account) => {
        const snapshot = account.status === 'active' ? accountSnapshot(account) : undefined
        return snapshot ? [snapshot] : []
      }))
    })
  }
}

/** Sample-data mode uses a separate database so real data is never touched. */
export const DEMO_FLAG = 'onelife.demo'
export const isDemo = () => typeof localStorage !== 'undefined' && localStorage.getItem(DEMO_FLAG) === '1'

export const db = new OneLifeDB(isDemo() ? 'onelife-demo' : 'onelife')

/** Stores included in a backup file. `lock` and `snapshot` are device-specific and stay out. */
export const EXPORTED_STORES = [
  'meta',
  'integration',
  'event',
  'observation',
  'person',
  'interaction',
  'goal',
  'celebration',
  'account',
  'txn',
  'balanceSnapshot',
] as const
export type ExportedStore = (typeof EXPORTED_STORES)[number]

export async function getMeta<T>(database: OneLifeDB, key: string, fallback: T): Promise<T> {
  const row = await database.meta.get(key)
  return row === undefined ? fallback : (row.value as T)
}

export function setMeta(database: OneLifeDB, key: string, value: unknown) {
  return database.meta.put({ key, value })
}

export const newId = () => crypto.randomUUID()
