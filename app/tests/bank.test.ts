import { describe, expect, it } from 'vitest'
import { accountId, applyTransactions, forgetEnrollment, upsertAccounts, type TxnInput } from '../src/domain/bank'
import { freshDb } from './helpers'

const acct = { source: 'teller', sourceRef: 'acc_1', enrollmentId: 'enr_1', institution: 'Test Bank', name: 'Checking', type: 'depository' as const, currency: 'USD', ledger: 1000 }
const tx = (ref: string, day: string, amount: number, status: 'pending' | 'posted' = 'posted'): TxnInput => ({ sourceRef: ref, day, amount, description: `Item ${ref}`, status })
const A = accountId('teller', 'acc_1')

describe('bank data', () => {
  it('upserting accounts keeps ids and refreshes balances', async () => {
    const db = await freshDb()
    await upsertAccounts(db, [acct])
    const first = await db.account.get(A)
    await upsertAccounts(db, [{ ...acct, ledger: 900 }])
    expect(await db.account.count()).toBe(1)
    expect(await db.account.get(A)).toMatchObject({ ledger: 900, createdAt: first!.createdAt, status: 'active' })
  })

  it('re-running a sync adds nothing', async () => {
    const db = await freshDb()
    const batch = [tx('t1', '2026-12-10', -12.5), tx('t2', '2026-12-11', 2000)]
    expect(await applyTransactions(db, A, 'teller', batch, '2026-12-01')).toMatchObject({ added: 2, updated: 0 })
    expect(await applyTransactions(db, A, 'teller', batch, '2026-12-01')).toMatchObject({ added: 0, updated: 2, removed: 0 })
    expect(await db.txn.count()).toBe(2)
  })

  it('a posted transaction replaces its pending version', async () => {
    const db = await freshDb()
    await applyTransactions(db, A, 'teller', [tx('old', '2026-11-01', -5), tx('p1', '2026-12-15', -40, 'pending')], '2026-12-03')
    // Next sync: the bank reports the purchase as posted under a new id.
    const r = await applyTransactions(db, A, 'teller', [tx('t9', '2026-12-16', -40)], '2026-12-03')
    expect(r).toMatchObject({ added: 1, removed: 1 })
    const rows = await db.txn.orderBy('day').toArray()
    expect(rows.map((t) => [t.sourceRef, t.status])).toEqual([['old', 'posted'], ['t9', 'posted']]) // outside-window rows untouched
  })

  it('disconnect keeps or deletes data as chosen', async () => {
    const db = await freshDb()
    await upsertAccounts(db, [acct])
    await applyTransactions(db, A, 'teller', [tx('t1', '2026-12-10', -1)], '2026-12-01')
    await forgetEnrollment(db, 'enr_1', true)
    expect(await db.account.get(A)).toMatchObject({ status: 'disconnected' })
    expect(await db.txn.count()).toBe(1)
    await forgetEnrollment(db, 'enr_1', false)
    expect(await db.account.count()).toBe(0)
    expect(await db.txn.count()).toBe(0)
  })
})
