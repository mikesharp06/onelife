import { expect, it } from 'vitest'
import { applyDelta, applyTransactions, forgetEnrollment, importBankStatement, importFidelityHistory, previewBankStatementImport, previewFidelityHistory, setTransactionReporting, upsertAccounts, type AccountInput, type TxnInput } from '../src/domain/bank'
import { accountSnapshot, loadMoneyHistory, moneyGoalDays, monthlyMoney, monthlyMoneyTrends, selectedMoneyMonth } from '../src/domain/money'
import { applyImport, buildEncryptedExport, parseImport } from '../src/db/backup'
import { parseBankStatement } from '../src/domain/bankStatement'
import { fidelityStatementMonths, parseFidelityBalances } from '../src/domain/fidelityHistory'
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

it('merges SoFi history with a live account without changing its balances or double-counting a later backfill', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [{ ...checking, institution: 'SoFi', subtype: 'checking', last4: '1111' },
    { ...checking, sourceRef: 'savings', institution: 'SoFi', subtype: 'savings', last4: '2222' }])
  await applyDelta(db, 'fixture', [{ ...txn('live', -75), accountRef: 'checking' }], [])
  const csv = [
    'Date,Description,Type,Amount,Current balance,Status',
    '2026-11-15,"Example, ""Market""",DEBIT_CARD,-10.00,990,Posted',
    '2026-11-15,"Example, ""Market""",DEBIT_CARD,-10.00,980,Posted',
    '2026-11-20,Savings transfer,INTERNAL_TRANSFER,-250,730,Posted',
    '2026-11-30,Interest,INTEREST,5.25,735.25,Posted',
    '2026-12-10,Posted by Plaid,ACH,-75.00,660.25,Posted',
    '2026-12-11,Unmatched in sync range,ACH,-10.00,650.25,Posted',
    '2026-12-12,Pending,DEBIT_CARD,-10.00,640.25,Pending',
  ].join('\r\n')
  const statement = await parseBankStatement('\uFEFF' + csv, 'SoFi-Checking•1111-2026-12-18.csv')
  expect(statement.skipped).toBe(1)
  expect(statement.transactions[0].description).toBe('Example, "Market"')
  await expect(previewBankStatementImport(db, 'fixture:savings', statement)).rejects.toThrow('Choose the linked account')
  const preview = await previewBankStatementImport(db, 'fixture:checking', statement)
  expect(preview).toMatchObject({ synced: 1, afterCutoff: 1, repeated: 0 })
  expect(preview.toAdd).toHaveLength(4)
  expect(await importBankStatement(db, 'fixture:checking', statement)).toBe(4)
  expect(await importBankStatement(db, 'fixture:checking', statement)).toBe(0)
  expect(await db.txn.count()).toBe(5)
  expect(await db.account.get('fixture:checking')).toMatchObject({ ledger: 1200, available: 1100 })

  await applyDelta(db, 'fixture', [{ ...txn('backfill', -10, { day: '2026-11-15' }), accountRef: 'checking' }], [])
  const today = '2026-12-18'
  const november = monthlyMoney(await loadMoneyHistory(db, today), '2026-11-01', today)
  expect(november.flows[0]).toMatchObject({ income: 5.25, spend: 20, savings: -14.75 })
  expect(await moneyGoalDays(db, '2026-11-01', '2026-11-30', 'spend')).toEqual(new Map([['2026-11-15', 20], ['2026-11-30', 0]]))
})

it('imports Capital One posted dates, skips matching live rows, and distinguishes payments from refunds', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [{ ...card, institution: 'Capital One', last4: '1111' },
    { ...card, sourceRef: 'other-card', institution: 'Capital One', last4: '2222' }])
  await applyDelta(db, 'fixture', [{ ...txn('live', -20, { day: '2026-11-01' }), accountRef: 'card' }], [])
  const csv = [
    'Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit',
    '2025-12-30,2026-01-01,1111,Example market,Merchandise,10.00,',
    '2026-01-01,2026-01-02,1111,Example market refund,Merchandise,,6.00',
    '2026-01-01,2026-01-03,1111,Example PYMT,Payment/Credit,,100.00',
    '2026-10-29,2026-10-31,1111,Matches next day,Dining,20.00,',
    '2026-11-01,2026-11-02,1111,Unmatched after start,Dining,4.00,',
  ].join('\n')
  const statement = await parseBankStatement(csv, 'transaction_download.csv')
  expect(statement.transactions[0]).toMatchObject({ day: '2026-01-01', amount: -10 })
  await expect(previewBankStatementImport(db, 'fixture:other-card', statement)).rejects.toThrow('Choose the linked account')
  const preview = await previewBankStatementImport(db, 'fixture:card', statement)
  expect(preview).toMatchObject({ synced: 1, afterCutoff: 1 })
  expect(preview.toAdd).toHaveLength(3)
  expect(await importBankStatement(db, 'fixture:card', statement)).toBe(3)
  expect(await importBankStatement(db, 'fixture:card', statement)).toBe(0)

  await applyDelta(db, 'fixture', [{ ...txn('backfill', -10, { day: '2026-01-02' }), accountRef: 'card' }], [])
  const history = await loadMoneyHistory(db, '2026-12-18')
  const january = monthlyMoney(history, '2026-01-01', '2026-12-18')
  expect(january.flows[0]).toMatchObject({ income: 0, purchases: 10, refunds: 6, spend: 4 })
  expect(january.transactions.find(({ txn }) => txn.description === 'Example PYMT')?.kind).toBe('transfer')
})

it('imports only cleared Citi transactions and ignores the member name', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [{ ...card, institution: 'Citibank' }, { ...card, sourceRef: 'other-card' }])
  await applyDelta(db, 'fixture', [{ ...txn('live', -25, { day: '2026-11-20' }), accountRef: 'card' }], [])
  const csv = [
    'Status,Date,Description,Debit,Credit,Member Name',
    'Cleared,11/01/2026,Example grocery,30.00,,Example Member',
    'Cleared,11/02/2026,ONLINE PAYMENT THANK YOU,,-100.00,Example Member',
    'Cleared,11/03/2026,Example grocery credit,,-4.00,Example Member',
    'Pending,11/4/2026,Example pending charge,5.00,,Example Member',
    'Cleared,11/20/2026,Example live purchase,25.00,,Example Member',
  ].join('\r\n')
  const statement = await parseBankStatement(csv, 'Date range.CSV')
  expect(statement).toMatchObject({ institution: 'Citi', skipped: 1 })
  expect(statement.transactions[0]).toMatchObject({ day: '2026-11-01', amount: -30 })
  expect(JSON.stringify(statement)).not.toContain('Example Member')
  await expect(previewBankStatementImport(db, 'fixture:other-card', statement)).rejects.toThrow('Choose the linked account')
  expect(await previewBankStatementImport(db, 'fixture:card', statement)).toMatchObject({ synced: 1, afterCutoff: 0 })
  expect(await importBankStatement(db, 'fixture:card', statement)).toBe(3)
  expect(await importBankStatement(db, 'fixture:card', statement)).toBe(0)
  const today = '2026-12-18'
  const november = monthlyMoney(await loadMoneyHistory(db, today), '2026-11-01', today)
  expect(november.flows[0]).toMatchObject({ income: 0, purchases: 55, refunds: 4, spend: 51 })
})

it('imports Fidelity month-end values without changing live balances or cash-flow totals', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [
    { ...checking, sourceRef: 'brokerage', institution: 'Fidelity', type: 'other', subtype: 'brokerage', last4: '1111', ledger: 1800 },
    { ...checking, sourceRef: 'roth', institution: 'Fidelity', type: 'investment', subtype: 'roth', last4: '2222', ledger: 900 },
  ])
  const file = 'Fidelity month end,Account ending,Ending value\n2026-01-31,1111,1500.00\n2026-02-28,1111,1700.10\n2026-02-28,2222,825.15'
  const balances = parseFidelityBalances(file)
  expect(() => parseFidelityBalances(`${file}\n2026-02-28,2222,700.00`)).toThrow('Duplicate account and date')
  expect(() => parseFidelityBalances(file.replace('2026-02-28', '2026-02-27'))).toThrow('Check the balance')
  await expect(previewFidelityHistory(db, parseFidelityBalances(file.replace('1111', '3333')))).rejects.toThrow('ending in 3333')
  expect(await previewFidelityHistory(db, balances)).toMatchObject({ months: 2, accounts: 2 })
  expect(await importFidelityHistory(db, balances)).toBe(3)
  expect(await importFidelityHistory(db, balances)).toBe(0)
  expect(fidelityStatementMonths(await db.balanceSnapshot.toArray())).toEqual([
    { day: '2026-02-28', value: 2525.25, accounts: 2 }, { day: '2026-01-31', value: 1500, accounts: 1 },
  ])
  const today = '2026-12-18'
  const history = await loadMoneyHistory(db, today)
  expect(monthlyMoney(history, '2026-12-01', today).worth?.totals).toEqual([{ currency: 'USD', value: 2700 }])
  expect(monthlyMoney(history, '2026-02-01', today).flows).toEqual([])
})

it('totals posted spend after refunds and estimates savings without counting transfers or card payments', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card, { ...checking, sourceRef: 'canada', currency: 'CAD' }])
  await applyTransactions(db, 'fixture:checking', 'fixture', [
    txn('salary', 500, { category: 'income' }),
    txn('purchase', -135, { category: 'general merchandise' }),
    txn('refund', 20, { category: 'general merchandise' }),
    txn('transfer', -50, { category: 'transfer out', categoryDetail: 'TRANSFER_OUT_ACCOUNT_TRANSFER' }),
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

  const month = monthlyMoney(await loadMoneyHistory(db, '2026-12-17'), '2026-12-01', '2026-12-17')
  expect(month.flows).toMatchObject([
    { currency: 'CAD', spend: 10, savings: -10, income: 0, refunds: 0 },
    { currency: 'USD', spend: 115, savings: 385, income: 500, refunds: 20 },
  ])
  expect(month.transactions.map(({ txn: row }) => row.sourceRef)).toContain('pending')
  expect(month.transactions.map(({ txn: row }) => row.sourceRef)).not.toContain('older')
  expect(month.transactions.map(({ txn: row }) => row.sourceRef)).not.toContain('future')
  expect(await moneyGoalDays(db, '2026-12-01', '2026-12-17', 'spend')).toEqual(new Map([['2026-12-10', 115]]))
})

it('shows only current ledger amounts and still removes older snapshots with deleted accounts', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card])
  const oldAccount = await db.account.get('fixture:checking')
  await db.balanceSnapshot.put(accountSnapshot(oldAccount!)!)
  await upsertAccounts(db, [{ ...checking, ledger: 1500, balanceAt: '2026-11-30T20:00:00Z' }])
  await upsertAccounts(db, [
    { ...checking, ledger: 2000, balanceAt: '2026-12-17T18:00:00Z' },
    { ...card, ledger: 220, balanceAt: '2026-12-17T18:00:00Z' },
  ])
  const now = '2026-12-17'
  const history = await loadMoneyHistory(db, now)
  expect(monthlyMoney(history, '2026-11-01', now).worth).toBeUndefined()
  expect(monthlyMoney(history, '2026-12-01', now).worth?.totals).toEqual([{ currency: 'USD', value: 1780 }])
  expect(await db.balanceSnapshot.count()).toBe(1)
  await forgetEnrollment(db, 'fixture-login', false, 'fixture')
  expect(await db.balanceSnapshot.count()).toBe(0)
})

it('keeps month navigation within the present and rejects invalid month values', () => {
  expect(selectedMoneyMonth('2026-11', '2026-12-17')).toBe('2026-11-01')
  expect(selectedMoneyMonth('2027-01', '2026-12-17')).toBe('2026-12-01')
  expect(selectedMoneyMonth('2026-13', '2026-12-17')).toBe('2026-12-01')
})

it('flags partial history even when one card has records for the whole month', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card, { ...card, sourceRef: 'canada', currency: 'CAD' },
    { ...checking, sourceRef: 'investment', type: 'investment' }])
  await applyTransactions(db, 'fixture:card', 'fixture', [
    txn('first-card-purchase', -30, { day: '2026-10-01' }),
    txn('card-purchase', -60, { day: '2026-11-08' }),
  ], '2026-10-01')
  await applyTransactions(db, 'fixture:checking', 'fixture', [
    txn('early-payroll', 700, { day: '2026-11-26', description: 'Example payroll' }),
    txn('other-income', 10, { day: '2026-11-30', category: 'income' }),
  ], '2026-10-01')
  await applyTransactions(db, 'fixture:canada', 'fixture', [
    txn('canada-purchase', -50, { day: '2026-10-01' }),
  ], '2026-10-01')

  const today = '2026-12-17'
  const history = await loadMoneyHistory(db, today)
  const october = monthlyMoney(history, '2026-10-01', today)
  expect(october.partialCurrencies).toEqual(new Set(['USD']))
  expect(october.flows).toMatchObject([{ currency: 'CAD', spend: 50 }, { currency: 'USD', spend: 30 }])
  const november = monthlyMoney(history, '2026-11-01', today)
  expect(november.partialCurrencies).toEqual(new Set(['USD']))
  expect(november.flows[0]).toMatchObject({ income: 10, spend: 60 })
  const december = monthlyMoney(history, '2026-12-01', today)
  expect(december.partialCurrencies.size).toBe(0)
  expect(december.flows[0]).toMatchObject({ income: 700, savings: 700 })
  expect(monthlyMoneyTrends(history, today).map(({ partialCurrencies }) => [...partialCurrencies]))
    .toEqual([[], ['USD'], ['USD']])
})

it('round-trips recorded balances through an encrypted backup', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card])
  const accounts = await db.account.toArray()
  await db.balanceSnapshot.bulkPut(accounts.map((account) => accountSnapshot(account)!))
  const passphrase = 'Example phrase for a backup'
  const { file } = await buildEncryptedExport(db, passphrase, 'test')
  const destination = await freshDb()
  await applyImport(destination, await parseImport(JSON.stringify(file), passphrase))
  expect(await destination.balanceSnapshot.count()).toBe(2)
  expect(monthlyMoney(await loadMoneyHistory(destination, '2026-12-17'), '2026-12-01', '2026-12-17').worth?.totals)
    .toEqual([{ currency: 'USD', value: 989.5 }])
})

it('counts early payroll in the following month consistently in summaries, goals, and trends', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking])
  await applyTransactions(db, 'fixture:checking', 'fixture', [
    txn('earliest', -10, { day: '2026-08-15' }),
    txn('midmonth-paycheck', 1000, { day: '2026-11-15', category: 'income', categoryDetail: 'INCOME_WAGES' }),
    txn('early-paycheck', 1000, {
      day: '2026-11-28', description: 'Example Industries DES: DIR DEP',
      category: 'transfer in', categoryDetail: 'TRANSFER_IN_ACCOUNT_TRANSFER',
    }),
    txn('ordinary-income', 22, { day: '2026-11-30', category: 'income' }),
    txn('current-bill', -150, { day: '2026-12-01', category: 'transfer out', description: 'Example utility ACH' }),
    txn('unmatched-credit', 50, { day: '2026-12-01', category: 'transfer in', description: 'Electronic credit' }),
  ], '2026-08-01')
  const nov = await loadMoneyHistory(db, '2026-11-28')
  const before = monthlyMoney(nov, '2026-11-01', '2026-11-28')
  expect(before.transactions.find(({ txn: row }) => row.sourceRef === 'early-paycheck'))
    .toMatchObject({ day: '2026-12-01', displayDay: '2026-11-28' })
  expect(before.flows[0].income).toBe(1000)

  const today = '2026-12-01'
  const history = await loadMoneyHistory(db, today)
  const current = monthlyMoney(history, '2026-12-01', today)
  expect(history.firstPostedDay).toBe('2026-08-15')
  expect(current.transactions.find(({ txn: row }) => row.sourceRef === 'early-paycheck'))
    .toMatchObject({ day: '2026-12-01', displayDay: '2026-12-01' })
  expect(current.flows[0]).toMatchObject({ income: 1050, spend: 150, savings: 900 })
  expect(current.reviewCount).toBe(2)
  expect(monthlyMoney(history, '2026-11-01', today).flows[0].income).toBe(1022)
  expect(await moneyGoalDays(db, '2026-12-01', today, 'savings')).toEqual(new Map([['2026-12-01', 900]]))
  const trends = monthlyMoneyTrends(history, today)
  expect(trends.map((row) => row.month)).toEqual(['2026-12-01', '2026-11-01', '2026-08-01'])
  expect(trends[0].flows).toEqual(current.flows)
})

it('deduplicates an inter-account card payment and keeps a reporting correction across provider updates', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card])
  const out = txn('card-out', -250, { category: 'general services', description: 'Example card ACH payment' })
  await applyDelta(db, 'fixture', [
    { ...out, accountRef: 'checking' },
    { ...txn('card-in', 250, { description: 'Online payment' }), accountRef: 'card' },
    { ...txn('unclear', 42), accountRef: 'checking' },
  ], [])
  const today = '2026-12-17'
  let history = await loadMoneyHistory(db, today)
  expect(history.entries.find(({ txn: row }) => row.sourceRef === 'card-out')?.kind).toBe('transfer')
  expect(monthlyMoney(history, '2026-12-01', today).flows[0]).toMatchObject({ income: 42, spend: 0, savings: 42 })
  const row = history.entries.find(({ txn: entry }) => entry.sourceRef === 'unclear')!.txn
  await setTransactionReporting(db, row.id, 'income', 'posted')
  await applyDelta(db, 'fixture', [{ ...txn('unclear', 45, { category: 'transfer in' }), accountRef: 'checking' }], [])
  history = await loadMoneyHistory(db, today)
  expect(monthlyMoney(history, '2026-12-01', today).flows[0]).toMatchObject({ income: 45, spend: 0, savings: 45 })
})

it('reconciles card payments and account transfers when the bank sends only broad categories', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, card, { ...checking, sourceRef: 'cash', name: 'Cash Reserve', subtype: 'cash management' }])
  await applyTransactions(db, 'fixture:checking', 'fixture', [
    txn('card-debit', -320, { day: '2026-12-10', category: 'loan payments', description: 'Example Card Online' }),
    txn('cash-out', -250, { day: '2026-12-12', category: 'other', description: 'To Cash Reserve' }),
    txn('bill', -95, { day: '2026-12-12', category: 'other', description: 'Example utility' }),
    txn('installment', -25, { category: 'loan payments', description: 'Example financing' }),
  ], '2026-12-01')
  await applyTransactions(db, 'fixture:card', 'fixture', [
    txn('card-credit', 320, { day: '2026-12-11', category: 'other', description: 'Example Mobile Pymt' }),
    txn('card-credit-no-counterpart', 700, { category: 'transfer out', description: 'Payment THANKYOU' }),
    txn('purchase', -100, { category: 'general merchandise' }),
    txn('refund', 10, { category: 'general merchandise' }),
  ], '2026-12-01')
  await applyTransactions(db, 'fixture:cash', 'fixture', [
    txn('cash-in', 250, { day: '2026-12-12', category: 'other', description: 'From Checking' }),
    txn('unrelated-deposit', 95, { day: '2026-12-12', category: 'other', description: 'Example deposit' }),
  ], '2026-12-01')

  const today = '2026-12-17'
  const month = monthlyMoney(await loadMoneyHistory(db, today), '2026-12-01', today)
  expect(month.transactions.filter((entry) => entry.kind === 'transfer').map(({ txn }) => txn.sourceRef).sort())
    .toEqual(['card-credit', 'card-credit-no-counterpart', 'card-debit', 'cash-in', 'cash-out'])
  expect(month.flows[0]).toMatchObject({ income: 95, purchases: 220, refunds: 10, spend: 210, savings: -115 })
})

it('infers likely payroll from same-account deposits with a twice-monthly cadence', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, { ...checking, sourceRef: 'savings', name: 'Savings' }])
  const deposit = { category: 'other', description: 'Example Industries' }
  await applyDelta(db, 'fixture', [
    { ...txn('early', 1100, { ...deposit, day: '2026-11-25' }), accountRef: 'checking' },
    { ...txn('midmonth', 1200, { ...deposit, day: '2026-12-11' }), accountRef: 'checking' },
    { ...txn('other-account', 1100, { ...deposit, day: '2026-11-26' }), accountRef: 'savings' },
    { ...txn('small-bonus', 100, { ...deposit, day: '2026-12-26' }), accountRef: 'checking' },
    { ...txn('early-transfer', 250, { ...deposit, day: '2026-11-26', description: 'Example Brokerage Transfer' }), accountRef: 'checking' },
    { ...txn('late-transfer', 250, { ...deposit, day: '2026-12-11', description: 'Example Brokerage Transfer' }), accountRef: 'checking' },
  ], [])
  const today = '2026-12-29'
  const history = await loadMoneyHistory(db, today)
  const month = monthlyMoney(history, '2026-12-01', today)
  expect(month.transactions.filter((entry) => entry.inferredPaycheck).map(({ txn, day }) => [txn.sourceRef, day]))
    .toEqual([['midmonth', '2026-12-11'], ['early', '2026-12-01']])
  expect(month.flows[0]).toMatchObject({ income: 2650, spend: 0, savings: 2650 })
  expect(monthlyMoneyTrends(history, today)[0].flows).toEqual(month.flows)
  expect(await moneyGoalDays(db, '2026-12-01', today, 'savings'))
    .toEqual(new Map([['2026-12-01', 1100], ['2026-12-11', 1450], ['2026-12-26', 100]]))

  const row = history.entries.find(({ txn }) => txn.sourceRef === 'early')!.txn
  await setTransactionReporting(db, row.id, 'paycheck', 'posted')
  const corrected = monthlyMoney(await loadMoneyHistory(db, today), '2026-11-01', today)
  expect(corrected.transactions.find(({ txn }) => txn.sourceRef === 'early'))
    .toMatchObject({ day: '2026-11-25', kind: 'paycheck', inferredPaycheck: false })
})

it('remembers a paycheck payer for posted deposits in the same account only', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [checking, { ...checking, sourceRef: 'savings' }])
  const transfer = { category: 'transfer in', categoryDetail: 'TRANSFER_IN_ACCOUNT_TRANSFER' }
  await applyDelta(db, 'fixture', [
    { ...txn('early', 1000, { ...transfer, day: '2026-11-28', description: 'Orbit Industries ACH credit' }), accountRef: 'checking' },
    { ...txn('same-payer', 1200, { ...transfer, description: 'Orbit Industries Deposit' }), accountRef: 'checking' },
    { ...txn('different-payer', 400, { ...transfer, description: 'Different Industries ACH credit' }), accountRef: 'checking' },
    { ...txn('different-account', 500, { ...transfer, description: 'Orbit Industries Deposit' }), accountRef: 'savings' },
  ], [])
  const today = '2026-12-17'
  let history = await loadMoneyHistory(db, today)
  expect(monthlyMoney(history, '2026-12-01', today).flows).toEqual([])
  const row = history.entries.find(({ txn: entry }) => entry.sourceRef === 'early')!.txn
  await setTransactionReporting(db, row.id, 'paycheck', undefined, true)
  history = await loadMoneyHistory(db, today)
  expect(monthlyMoney(history, '2026-12-01', today).flows[0].income).toBe(2200)
  expect(history.entries.find(({ txn: entry }) => entry.sourceRef === 'early')?.day).toBe('2026-12-01')
  await setTransactionReporting(db, row.id, 'paycheck', undefined, false)
  history = await loadMoneyHistory(db, today)
  expect(monthlyMoney(history, '2026-12-01', today).flows[0].income).toBe(1000)
})

it('counts overlapping archived transactions only once while keeping older and repeated purchases', async () => {
  const db = await freshDb()
  await upsertAccounts(db, [
    { ...checking, name: 'Everyday Checking', last4: '1234' },
    { ...checking, sourceRef: 'archived', name: 'Everyday Checking', last4: '1234' },
  ])
  await db.account.update('fixture:archived', { status: 'disconnected' })
  await applyTransactions(db, 'fixture:checking', 'fixture', [
    txn('fresh', -18, { description: 'Example Shop' }),
  ], '2026-11-01')
  await applyTransactions(db, 'fixture:archived', 'fixture', [
    txn('duplicate', -18, { description: 'Example Shop' }),
    txn('repeat', -18, { description: 'Example Shop' }),
    txn('old-date', -18, { description: 'Example Shop', day: '2026-11-12' }),
  ], '2026-11-01')
  const today = '2026-12-17'
  const history = await loadMoneyHistory(db, today)
  expect(monthlyMoney(history, '2026-12-01', today).flows[0].spend).toBe(36)
  expect(monthlyMoney(history, '2026-11-01', today).flows[0].spend).toBe(18)
  expect(await moneyGoalDays(db, '2026-12-01', today, 'spend')).toEqual(new Map([['2026-12-10', 36]]))
})
