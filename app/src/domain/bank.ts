import type { AccountRow, BalanceSnapshotRow, OneLifeDB, TxnRow } from '../db/schema'
import { newId, setMeta } from '../db/schema'
import { getPaycheckSources, paycheckSource, PAYCHECK_SOURCES_META, STATEMENT_SOURCE } from './money'
import { matchesBankStatement, matchStatementRows, type BankStatement } from './bankStatement'
import { isFidelityInvestment, type FidelityBalance } from './fidelityHistory'

/**
 * Bank data writes, shared by every source (Teller sync, file import). Provider adapters turn
 * their responses into these inputs; everything here is idempotent, so a sync can always re-run.
 * Never log amounts, merchants or descriptions from here.
 */

const nowIso = () => new Date().toISOString()
export const accountId = (source: string, sourceRef: string) => `${source}:${sourceRef}`

export type AccountInput = Omit<AccountRow, 'id' | 'status' | 'createdAt'>
export type TxnInput = Omit<TxnRow, 'id' | 'accountId' | 'source' | 'updatedAt' | 'budgetKind' | 'budgetMonth'>

async function planBankStatementImport(db: OneLifeDB, accountId: string, statement: BankStatement) {
  const account = await db.account.get(accountId)
  if (!account || !matchesBankStatement(account, statement)) throw new Error('Choose the linked account for this file.')
  const current = await db.txn.where('accountId').equals(accountId).toArray()
  const provider = current.filter((txn) => txn.source === account.source && txn.status === 'posted')
  const syncedFrom = provider.map((txn) => txn.day).sort()[0]
  const existing = new Set(current.filter((txn) => txn.source === STATEMENT_SOURCE).map((txn) => txn.sourceRef))
  const matches = matchStatementRows(statement.transactions, provider, statement.institution === 'Capital One')
  let repeated = 0
  let synced = 0
  let afterCutoff = 0
  const toAdd = statement.transactions.flatMap((txn) => {
    const sourceRef = `${accountId}:${txn.sourceRef}`
    if (existing.has(sourceRef)) repeated++
    else if (matches.has(txn)) synced++
    else if (!syncedFrom || txn.day < syncedFrom) return [{ ...txn, sourceRef }]
    else afterCutoff++
    return []
  })
  return { toAdd, repeated, synced, afterCutoff }
}

export function previewBankStatementImport(db: OneLifeDB, accountId: string, statement: BankStatement) {
  return db.transaction('r', [db.txn, db.account], () => planBankStatementImport(db, accountId, statement))
}

export function importBankStatement(db: OneLifeDB, accountId: string, statement: BankStatement) {
  return db.transaction('rw', [db.txn, db.account], async () => {
    const { toAdd } = await planBankStatementImport(db, accountId, statement)
    const updatedAt = nowIso()
    await db.txn.bulkAdd(toAdd.map((txn) => ({ ...txn, accountId, id: `${STATEMENT_SOURCE}:${txn.sourceRef}`,
      source: STATEMENT_SOURCE, updatedAt })))
    return toAdd.length
  })
}

async function planFidelityHistory(db: OneLifeDB, balances: FidelityBalance[]) {
  const accounts = await db.account.filter(isFidelityInvestment).toArray()
  const rows = balances.map(({ day, last4, value }): BalanceSnapshotRow => {
    const matching = accounts.filter((account) => account.last4 === last4)
    if (matching.length !== 1) throw new Error(`OneLife couldn’t identify a single linked Fidelity investment account ending in ${last4}.`)
    const account = matching[0]
    return { id: `fidelity-statement:${account.id}:${day}`, accountId: account.id, day,
      observedAt: `${day}T18:00:00.000Z`, currency: account.currency, value, source: 'fidelity-statement' }
  })
  const existing = await db.balanceSnapshot.bulkGet(rows.map((row) => row.id))
  return {
    toSave: rows.filter((row, index) => row.value !== existing[index]?.value),
    months: new Set(rows.map((row) => row.day)).size,
    accounts: new Set(rows.map((row) => row.accountId)).size,
  }
}

export function previewFidelityHistory(db: OneLifeDB, balances: FidelityBalance[]) {
  return db.transaction('r', [db.account, db.balanceSnapshot], () => planFidelityHistory(db, balances))
}

export function importFidelityHistory(db: OneLifeDB, balances: FidelityBalance[]) {
  return db.transaction('rw', [db.account, db.balanceSnapshot], async () => {
    const { toSave } = await planFidelityHistory(db, balances)
    await db.balanceSnapshot.bulkPut(toSave)
    return toSave.length
  })
}

export async function setTransactionReporting(
  db: OneLifeDB,
  id: string,
  kind: TxnRow['budgetKind'],
  month: TxnRow['budgetMonth'],
  rememberPaycheck?: boolean,
) {
  await db.transaction('rw', [db.txn, db.meta], async () => {
    const txn = await db.txn.get(id)
    if (!txn) throw new Error('This transaction is no longer available.')
    await db.txn.update(id, { budgetKind: kind, budgetMonth: month })
    const source = paycheckSource(txn)
    if (rememberPaycheck === undefined || !source) return
    const sources = await getPaycheckSources(db)
    if (rememberPaycheck && kind === 'paycheck') sources.add(source)
    else sources.delete(source)
    await setMeta(db, PAYCHECK_SOURCES_META, [...sources])
  })
}

/** Insert or refresh accounts; keeps each account's id and creation time. */
export async function upsertAccounts(db: OneLifeDB, inputs: AccountInput[]) {
  return db.transaction('rw', db.account, async () => {
    for (const a of inputs) {
      const id = accountId(a.source, a.sourceRef)
      const prev = await db.account.get(id)
      const row: AccountRow = { ...prev, ...a, id, status: 'active', createdAt: prev?.createdAt ?? nowIso() }
      await db.account.put(row)
    }
  })
}

/**
 * Apply one account's transactions as a provider reported them for days >= `windowStart`.
 * - Known transactions (same source + sourceRef) are updated in place.
 * - Pending ones in the window that the provider no longer reports are removed: banks often
 *   give a posted transaction a new id, so the old pending row would otherwise double-count.
 */
export async function applyTransactions(
  db: OneLifeDB,
  account: string,
  source: string,
  incoming: TxnInput[],
  windowStart: string,
) {
  return db.transaction('rw', db.txn, async () => {
    let added = 0
    let updated = 0
    const seen = new Set<string>()
    for (const t of incoming) {
      seen.add(t.sourceRef)
      const prev = await db.txn.where('[source+sourceRef]').equals([source, t.sourceRef]).first()
      const row: TxnRow = {
        ...t,
        amount: Math.round(t.amount * 100) / 100,
        id: prev?.id ?? newId(),
        accountId: account,
        source,
        budgetKind: prev?.budgetKind,
        budgetMonth: prev?.budgetMonth,
        updatedAt: nowIso(),
      }
      await db.txn.put(row)
      if (prev) updated++
      else added++
    }
    const stale = await db.txn
      .where('accountId')
      .equals(account)
      .filter((t) => t.status === 'pending' && t.day >= windowStart && !seen.has(t.sourceRef))
      .primaryKeys()
    await db.txn.bulkDelete(stale)
    return { added, updated, removed: stale.length }
  })
}

/**
 * Apply an incremental change set (Plaid's /transactions/sync): upsert what was added or
 * modified and delete what the provider says was removed (including pending rows it replaced).
 */
export async function applyDelta(
  db: OneLifeDB,
  source: string,
  upserts: (TxnInput & { accountRef: string })[],
  removedRefs: string[],
) {
  return db.transaction('rw', db.txn, async () => {
    let added = 0
    for (const { accountRef, ...t } of upserts) {
      const prev = await db.txn.where('[source+sourceRef]').equals([source, t.sourceRef]).first()
      if (!prev) added++
      await db.txn.put({
        ...t,
        amount: Math.round(t.amount * 100) / 100,
        id: prev?.id ?? newId(),
        accountId: accountId(source, accountRef),
        source,
        budgetKind: prev?.budgetKind,
        budgetMonth: prev?.budgetMonth,
        updatedAt: nowIso(),
      })
    }
    const gone = await db.txn
      .where('[source+sourceRef]')
      .anyOf(removedRefs.map((r) => [source, r]))
      .primaryKeys()
    await db.txn.bulkDelete(gone)
    return { added, changed: upserts.length - added, removed: gone.length }
  })
}

/** After Disconnect: mark the login's accounts disconnected, optionally deleting their data. */
export async function forgetEnrollment(db: OneLifeDB, enrollmentId: string, keepTransactions: boolean, source?: string) {
  return db.transaction('rw', [db.account, db.txn, db.balanceSnapshot], async () => {
    const accounts = await db.account.where('enrollmentId').equals(enrollmentId)
      .filter((account) => !source || account.source === source).toArray()
    for (const a of accounts) {
      if (keepTransactions) await db.account.update(a.id, { status: 'disconnected' })
      else {
        await db.txn.where('accountId').equals(a.id).delete()
        await db.balanceSnapshot.where('accountId').equals(a.id).delete()
        await db.account.delete(a.id)
      }
    }
  })
}
