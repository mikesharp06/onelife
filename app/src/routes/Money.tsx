import { useRef, type ReactNode, type TouchEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useSearchParams } from 'react-router'
import { db } from '../db/schema'
import { AreaGoals } from '../components/AreaGoals'
import { AccountsCard, TransactionsCard } from '../components/BankCards'
import { EntryList } from '../components/EntryList'
import { PixelIcon } from '../components/PixelIcon'
import { useQuickAdd } from '../components/QuickAdd'
import { useDay } from '../app/useDay'
import { addDays, addMonths, shortDay, toLocalDay } from '../lib/time'
import { formatMoney, moneyFlow, monthlyMoney, selectedMoneyMonth } from '../domain/money'

function SummaryTotal({ label, amounts, note, flow }: {
  label: string
  amounts: { currency: string; value: number }[]
  note: ReactNode
  flow?: 'spend' | 'savings'
}) {
  return (
    <div className="money-total">
      <dt>{label}</dt>
      <dd className="money-values num">
        {amounts.length === 0 ? '—' : amounts.map(({ currency, value }) => (
          <span key={currency} data-money-flow={flow ? moneyFlow(flow === 'spend' ? -value : value) : undefined}>
            {formatMoney(value, currency)}
          </span>
        ))}
      </dd>
      <dd className="small soft">{note}</dd>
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
  const result = useLiveQuery(async () => ({ start, data: await monthlyMoney(db, start, today) }), [start, today])
  const money = result?.start === start ? result.data : undefined
  const touchStart = useRef<{ x: number; y: number } | null>(null)

  function goToMonth(offset: number) {
    const month = addMonths(start, offset)
    if (month > currentStart) return
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (month === currentStart) next.delete('month')
      else next.set('month', month.slice(0, 7))
      return next
    }, { replace: true })
  }

  function onTouchStart(event: TouchEvent) {
    const target = event.target instanceof Element ? event.target : null
    const touch = event.touches[0]
    if (event.touches.length !== 1 || target?.closest('a, button, input, select, textarea')) {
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

  const netWorthNote = money?.worth.asOf
    ? `${current ? 'Latest tracked balances' : 'Recorded balances'} through ${shortDay(toLocalDay(money.worth.asOf))}`
    : current ? 'Sync accounts to see balances here.' : 'No balances were recorded this month.'

  return (
    <div className="stack money-month" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
      onTouchCancel={() => { touchStart.current = null }}>
      <header className="row money-heading">
        <PixelIcon name="money" size={28} />
        <h1>Money</h1>
      </header>

      <nav className="money-month-nav" aria-label="Browse months">
        <button className="btn small" type="button" onClick={() => goToMonth(-1)} aria-label="Previous month">←</button>
        <h2 aria-live="polite">{monthName}</h2>
        <button className="btn small" type="button" onClick={() => goToMonth(1)} aria-label="Next month" disabled={current}>→</button>
      </nav>

      <section className="card money" aria-label="Monthly overview" aria-busy={!money}>
        {money && (
          <dl className="money-summary">
            <SummaryTotal label="Net worth" amounts={money.worth.totals} note={netWorthNote} />
            <SummaryTotal label="Monthly spend" amounts={money.flows.map(({ currency, spend }) => ({ currency, value: spend }))}
              note="Posted purchases and bills, after refunds" flow="spend" />
            <SummaryTotal label="Monthly savings" amounts={money.flows.map(({ currency, savings }) => ({ currency, value: savings }))}
              note="Estimated · money in minus spending" flow="savings" />
          </dl>
        )}
        {money && money.flows.length > 0 && (
          <p className="small soft money-summary-note">Totals exclude known transfers and credit-card payments.</p>
        )}
      </section>

      <AreaGoals area="money" month={{ start, end: through, current }} />

      {current && <AccountsCard />}

      {money && <TransactionsCard txns={money.transactions} accountsById={money.accountsById} />}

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
