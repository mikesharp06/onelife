import { useMemo, useRef, type TouchEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useSearchParams } from 'react-router'
import { db } from '../db/schema'
import { AccountsCard, TransactionsCard } from '../components/BankCards'
import { EntryList } from '../components/EntryList'
import { FidelityBalanceHistory } from '../components/FidelityHistory'
import { MoneyTrends } from '../components/MoneyTrends'
import { Workspace, useWorkspaceView } from '../components/Workspace'
import { useQuickAdd } from '../components/QuickAdd'
import { useDay } from '../app/useDay'
import { addMonths, shortDay, toLocalDay } from '../lib/time'
import { formatMoney, loadMoneyHistory, moneyFlow, monthlyMoney, yearlyMoney,
  PAYCHECK_WINDOW_DAYS, selectedMoneyMonth } from '../domain/money'

const views = [
  { id: 'overview', label: 'Overview' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'savings', label: 'Savings log' },
  { id: 'accounts', label: 'Accounts' },
]

function SummaryTotal({ label, amounts, outflow = false }: {
  label: string
  amounts: { currency: string; value: number }[]
  outflow?: boolean
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="money-values num">
        {amounts.length === 0 ? '—' : amounts.map(({ currency, value }) => (
          <span key={currency} data-money-flow={moneyFlow(outflow ? -value : value)}>
            {formatMoney(value, currency)}
          </span>
        ))}
      </dd>
    </div>
  )
}

function MoneySummary({ report }: { report: ReturnType<typeof monthlyMoney> | ReturnType<typeof yearlyMoney> }) {
  return (
    <dl className="money-summary">
      <SummaryTotal label="Income" amounts={report.flows
        .filter(({ currency, income }) => income !== 0 || !report.partialCurrencies.has(currency))
        .map(({ currency, income }) => ({ currency, value: income }))} />
      <SummaryTotal label="Spend" amounts={report.flows
        .filter(({ currency, spend }) => spend !== 0 || !report.partialCurrencies.has(currency))
        .map(({ currency, spend }) => ({ currency, value: spend }))} outflow />
      <SummaryTotal label="Savings" amounts={[{ currency: 'USD', value: report.savingsLogged }]} />
    </dl>
  )
}

export function Money() {
  const today = useDay()
  const { open } = useQuickAdd()
  const [params, setParams] = useSearchParams()
  const view = useWorkspaceView(views)
  const start = selectedMoneyMonth(params.get('month'), today)
  const currentStart = addMonths(today, 0)
  const current = start === currentStart
  const monthName = new Date(start + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  })
  const history = useLiveQuery(() => loadMoneyHistory(db, today), [today])
  const money = useMemo(() => history && monthlyMoney(history, start, today), [history, start, today])
  const year = start.slice(0, 4)
  const annual = useMemo(() => history && yearlyMoney(history, year, today), [history, year, today])
  const worth = history?.worth
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  function viewLink(view: string) {
    const next = new URLSearchParams(params)
    next.set('view', view)
    return { pathname: '/money', search: next.toString() }
  }

  function selectMonth(month: string) {
    if (month > currentStart) return
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (month === currentStart) next.delete('month')
      else next.set('month', month.slice(0, 7))
      return next
    }, { replace: true })
  }

  const goToMonth = (offset: number) => selectMonth(addMonths(start, offset))

  function onTouchStart(event: TouchEvent) {
    const target = event.target instanceof Element ? event.target : null
    const touch = event.touches[0]
    if (!target || !event.currentTarget.contains(target) || event.touches.length !== 1 ||
        target.closest('a, button, input, select, textarea')) {
      touchStart.current = null
      return
    }
    touchStart.current = { x: touch.clientX, y: touch.clientY }
  }

  function onTouchEnd(event: TouchEvent) {
    const origin = touchStart.current
    touchStart.current = null
    if (!origin || event.touches.length) return
    const touch = event.changedTouches[0]
    if (!touch) return
    const dx = touch.clientX - origin.x
    const dy = touch.clientY - origin.y
    if (Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(dy) * 1.5) goToMonth(dx > 0 ? -1 : 1)
  }

  return (
    <Workspace area="money" title="Money" views={views} active={view}>
      {view === 'overview' && (
        <>
          <section className="terminal-balance" aria-labelledby="money-net-worth" aria-busy={!history}>
            <div>
              <h2 id="money-net-worth">Net worth</h2>
              <p className="money-net-worth num">
                {worth?.totals.length ? worth.totals.map(({ currency, value }) => (
                  <span key={currency}>{formatMoney(value, currency)}</span>
                )) : '—'}
              </p>
            </div>
            <div className="balance-status">
              {worth?.asOf && <p>Updated <time dateTime={toLocalDay(worth.asOf)}>{shortDay(toLocalDay(worth.asOf))}</time></p>}
              {!!worth?.missing && <Link className="terminal-link" to={viewLink('accounts')}>{worth.missing} {worth.missing === 1 ? 'account' : 'accounts'} missing a balance</Link>}
              {worth && !worth.totals.length && <p>Add account balances to see your net worth.</p>}
            </div>
          </section>

          <section className="terminal-block year-report" aria-labelledby="money-year-heading">
            <h2 id="money-year-heading">{year} {today.startsWith(year) ? 'year to date' : 'overview'}</h2>
            {annual && (
              <>
                <MoneySummary report={annual} />
                <MoneyTrends months={annual.months} selectedMonth={start} onMonth={selectMonth} />
                {!!annual.partialCurrencies.size && <p className="small soft money-history-note">Partial history. Income and spend reflect available transactions.</p>}
              </>
            )}
          </section>
        </>
      )}

      {view !== 'accounts' && (
        <section className="terminal-block money-month" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
          onTouchCancel={() => { touchStart.current = null }}>
          <nav className="month-console" aria-label="Browse months">
            <h2 aria-live="polite">{monthName}</h2>
            <div className="month-keys">
              <button className="btn small" type="button" onClick={() => goToMonth(-1)} aria-label="Previous month">←</button>
              <button className="btn small" type="button" onClick={() => goToMonth(1)} aria-label="Next month" disabled={current}>→</button>
            </div>
          </nav>
          <div aria-label="Monthly overview" role="region" aria-busy={!money}>
            {money && <MoneySummary report={money} />}
            {!!money?.partialCurrencies.size && <p className="small soft money-history-note">Partial history. Income and spend reflect available transactions.</p>}
          </div>
          {view === 'overview' && (
            <div className="terminal-actions">
              <Link className="terminal-link" to={viewLink('ledger')}>Open ledger <span aria-hidden="true">→</span></Link>
              {current && <button className="btn small" type="button" onClick={() => open('saving')}>Log money saved</button>}
            </div>
          )}
        </section>
      )}

      {view === 'savings' && money && (
        <section className="terminal-block" aria-label="Logged savings">
          <div className="spread">
            <h2>Logged savings</h2>
            {current && <button type="button" className="btn small" onClick={() => open('saving')}>Log money saved</button>}
          </div>
          <EntryList events={money.logged} showDay empty="No savings logged this month." />
        </section>
      )}

      {view === 'ledger' && money && (
        <TransactionsCard txns={money.transactions} accountsById={money.accountsById}>
          {(money.flows.length > 0 || money.reviewCount > 0) && (
            <details className="money-summary-note">
              <summary>How totals are calculated</summary>
              {money.flows.map(({ currency, purchases, refunds }) => (
                <dl className="money-breakdown" key={currency}>
                  <dt>Spending before refunds</dt><dd>{formatMoney(purchases, currency)}</dd>
                  <dt>Refunds</dt><dd>{formatMoney(refunds, currency)}</dd>
                </dl>
              ))}
              <p className="small soft">Income and spend use posted activity and exclude matched account transfers and card payments. Unclassified bank deposits and withdrawals count by direction while marked for review. Paychecks, including likely paychecks identified from recurring deposits, count toward the following month when posted in the last {PAYCHECK_WINDOW_DAYS} days.</p>
            </details>
          )}
          {!!money.reviewCount && <p className="small soft">{money.reviewCount} {money.reviewCount === 1 ? 'transaction needs' : 'transactions need'} review. Tap a transaction to change how it counts.</p>}
        </TransactionsCard>
      )}

      {view === 'accounts' && (
        <div className="account-workspace">
          <AccountsCard />
          <FidelityBalanceHistory />
        </div>
      )}
    </Workspace>
  )
}
