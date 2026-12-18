import { expect, it } from 'vitest'
import { applyTransactions, forgetEnrollment, upsertAccounts, type AccountInput, type TxnInput } from '../src/domain/bank'
import { moneyGoalDays, monthlyMoney, selectedMoneyMonth } from '../src/domain/money'
import { applyImport, buildEncryptedExport, parseImport } from '../src/db/backup'
import { freshDb } from './helpers'

const checking: AccountInput = {
  source: 'fixture', sourceRef: 'checking', enrollmentId: 'fixture-login',
  institution: 'Example Bank', name: 'Checking', currency: 'USD', type: 'depository',
  ledger: 1200, available: 1100, balanceAt: '2026-11-29T20:00:00Z',
}
const card: AccountInput = {
  ...checking, sourceRef: 'card', name: 'Credit Card', type: 'credit', ledger: 210.5,
}

function txn(id: string, amount: number, options: Partial<TxnInput> = {}): TxnInput {
  return { sourceRef: id, day: '2026-12-10', amount, description: 'Example transaction', status: 'posted', ...options }
}

it('totals posted spend after refunds and estimates savings without counting transfers or card payments', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card, { ...checking, sourceRef: 'canada', currency: 'CAD' }])
  await applyTransactions(db, 'fixture:checking', 'fixture', [
    txn('salary', 500, { category: 'income' }),
    txn('purchase', -135, { category: 'general merchandise' }),
    txn('refund', 20, { category: 'general merchandise' }),
    txn('transfer', -50, { category: 'transfer out' }),
    txn('card-debit', -200, { category: 'loan payments', categoryDetail: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' }),
    txn('old-card-payment', -40, { category: 'loan payments', description: 'Credit card payment' }),
    txn('pending', -600, { status: 'pending' }),
    txn('older', -22, { day: '2026-11-30' }),
    txn('future', -12, { day: '2026-12-30' }),
  ], '2026-11-01')
  await applyTransactions(db, 'fixture:card', 'fixture', [
    txn('card-credit', 200, { description: 'Payment thank you' }),
  ], '2026-12-01')
  await applyTransactions(db, 'fixture:canada', 'fixture', [txn('cad', -10)], '2026-12-01')

  const month = await monthlyMoney(db, '2026-12-01', '2026-12-17')
  expect(month.flows).toEqual([
    { currency: 'CAD', spend: 10, savings: -10 },
    { currency: 'USD', spend: 115, savings: 385 },
  ])
  expect(month.transactions.map((row) => row.sourceRef)).toContain('pending')
  expect(month.transactions.map((row) => row.sourceRef)).not.toContain('older')
  expect(month.transactions.map((row) => row.sourceRef)).not.toContain('future')
  expect(await moneyGoalDays(db, '2026-12-01', '2026-12-17', 'spend')).toEqual(new Map([['2026-12-10', 115]]))
})

it('uses recorded historical balances and current ledger amounts, and removes snapshots with deleted accounts', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card])
  await upsertAccounts(db, [{ ...checking, ledger: 1500, balanceAt: '2026-11-30T20:00:00Z' }])
  await upsertAccounts(db, [
    { ...checking, ledger: 2000, balanceAt: '2026-12-17T18:00:00Z' },
    { ...card, ledger: 220, balanceAt: '2026-12-17T18:00:00Z' },
  ])
  const now = '2026-12-17'
  expect((await monthlyMoney(db, '2026-11-01', now)).worth.totals).toEqual([{ currency: 'USD', value: 1289.5 }])
  expect((await monthlyMoney(db, '2026-12-01', now)).worth.totals).toEqual([{ currency: 'USD', value: 1780 }])
  expect((await monthlyMoney(db, '2026-10-01', now)).worth.totals).toEqual([])
  await forgetEnrollment(db, 'fixture-login', false, 'fixture')
  expect(await db.balanceSnapshot.count()).toBe(0)
})

it('keeps month navigation within the present and rejects invalid month values', () => {
  expect(selectedMoneyMonth('2026-11', '2026-12-17')).toBe('2026-11-01')
  expect(selectedMoneyMonth('2027-01', '2026-12-17')).toBe('2026-12-01')
  expect(selectedMoneyMonth('2026-13', '2026-12-17')).toBe('2026-12-01')
})

it('round-trips recorded balances through an encrypted backup', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card])
  const passphrase = 'Example phrase for a backup'
  const { file } = await buildEncryptedExport(db, passphrase, 'test')
  const destination = await freshDb()
  await applyImport(destination, await parseImport(JSON.stringify(file), passphrase))
  expect(await destination.balanceSnapshot.count()).toBe(2)
  expect((await monthlyMoney(destination, '2026-11-01', '2026-12-17')).worth.totals)
    .toEqual([{ currency: 'USD', value: 989.5 }])
})
