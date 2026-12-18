import { useMemo, useRef, type TouchEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useSearchParams } from 'react-router'
import { db } from '../db/schema'
import { AreaGoals } from '../components/AreaGoals'
import { AccountsCard, TransactionsCard } from '../components/BankCards'
import { EntryList } from '../components/EntryList'
import { FidelityBalanceHistory } from '../components/FidelityHistory'
import { MoneyTrends } from '../components/MoneyTrends'
import { PixelIcon } from '../components/PixelIcon'
import { useQuickAdd } from '../components/QuickAdd'
import { useDay } from '../app/useDay'
import { addDays, addMonths } from '../lib/time'
import { formatMoney, loadMoneyHistory, moneyFlow, monthlyMoney, monthlyMoneyTrends,
  PAYCHECK_WINDOW_DAYS, selectedMoneyMonth } from '../domain/money'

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

export function Money() {
  const today = useDay()
  const { open } = useQuickAdd()
  const [params, setParams] = useSearchParams()
  const start = selectedMoneyMonth(params.get('month'), today)
  const currentStart = addMonths(today, 0)
  const current = start === currentStart
  const through = current ? today : addDays(addMonths(start, 1), -1)
  const monthName = new Date(start + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  })
  const history = useLiveQuery(() => loadMoneyHistory(db, today), [today])
  const money = useMemo(() => history && monthlyMoney(history, start, today), [history, start, today])
  const trends = useMemo(() => history ? monthlyMoneyTrends(history, today) : [], [history, today])
  const completeFlows = money?.flows.filter(({ currency }) => !money.partialCurrencies.has(currency)) ?? []
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const monthNav = useRef<HTMLElement>(null)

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
    <div className="stack money-month" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
      onTouchCancel={() => { touchStart.current = null }}>
      <header className="row money-heading">
        <PixelIcon name="money" size={28} />
        <h1>Money</h1>
      </header>

      <nav className="money-month-nav" aria-label="Browse months" ref={monthNav}>
        <button className="btn small" type="button" onClick={() => goToMonth(-1)} aria-label="Previous month">←</button>
        <h2 aria-live="polite">{monthName}</h2>
        <button className="btn small" type="button" onClick={() => goToMonth(1)} aria-label="Next month" disabled={current}>→</button>
      </nav>

      <section className="card money" aria-label="Monthly overview" aria-busy={!money}>
        {money && (
          <dl className="money-summary">
            <SummaryTotal label="Income" amounts={money.flows.filter(({ currency, income }) => income !== 0 || !money.partialCurrencies.has(currency))
              .map(({ currency, income }) => ({ currency, value: income }))} />
            <SummaryTotal label="Spend" amounts={money.flows.filter(({ currency, spend }) => spend !== 0 || !money.partialCurrencies.has(currency))
              .map(({ currency, spend }) => ({ currency, value: spend }))} outflow />
            <SummaryTotal label="Savings" amounts={completeFlows.map(({ currency, savings }) => ({ currency, value: savings }))} />
          </dl>
        )}
        {!!money?.partialCurrencies.size && <p className="small soft money-history-note">Partial history. Income and spend reflect synced transactions. Savings needs earlier records.</p>}
      </section>

      <AreaGoals area="money" month={{ start, end: through, current }} />

      {current && <AccountsCard worth={money?.worth} />}
      {current && <FidelityBalanceHistory />}

      {history && <MoneyTrends months={trends} firstDay={history.firstPostedDay} lastDay={history.lastPostedDay} today={today}
        onMonth={(month) => {
          selectMonth(month)
          monthNav.current?.scrollIntoView({ block: 'start' })
        }} />}

      {money && (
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
              <p className="small soft">Savings is estimated as income minus spending after refunds. Totals use posted activity and exclude matched account transfers and card payments. Unclassified bank deposits and withdrawals count by direction while marked for review. Paychecks, including likely paychecks identified from recurring deposits, count toward the following month when posted in the last {PAYCHECK_WINDOW_DAYS} days.</p>
            </details>
          )}
          {!!money.reviewCount && <p className="small soft">{money.reviewCount} {money.reviewCount === 1 ? 'transaction needs' : 'transactions need'} review. Tap a transaction to change how it counts.</p>}
        </TransactionsCard>
      )}

      {money && (
        <section className="card" aria-label="Logged savings">
          <div className="spread">
            <h2>Logged savings</h2>
            <strong className="num">{formatMoney(money.savingsLogged)}</strong>
          </div>
          <EntryList events={money.logged} showDay empty="No savings logged this month." />
          {current && <button type="button" className="btn" onClick={() => open('saving')}>Log money saved</button>}
        </section>
      )}

    </div>
  )
}
