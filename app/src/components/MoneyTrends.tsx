import { useState } from 'react'
import { formatMoney, type monthlyMoneyTrends } from '../domain/money'
import { addMonths } from '../lib/time'

type TrendMonth = ReturnType<typeof monthlyMoneyTrends>[number]

function dateLabel(day: string) {
  return new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  })
}

export function MoneyTrends({ months, firstDay, lastDay, today, onMonth }: {
  months: TrendMonth[]
  firstDay?: string
  lastDay?: string
  today: string
  onMonth: (month: string) => void
}) {
  const [selectedCurrency, setCurrency] = useState('USD')
  const currencies = [...new Set(months.flatMap((month) => month.flows.map((flow) => flow.currency)))]
  const currency = currencies.includes(selectedCurrency) ? selectedCurrency : currencies[0]
  const values = months.flatMap((month) => {
    const flow = month.flows.find((item) => item.currency === currency)
    return flow ? [{ month: month.month, spend: flow.spend, savings: flow.savings }] : []
  })
  const maximum = values.reduce((max, row) => Math.max(max, Math.abs(row.spend), Math.abs(row.savings)), 1)
  const current = addMonths(today, 0)
  const firstMonth = firstDay ? addMonths(firstDay, 0) : undefined

  return (
    <section className="card money" aria-label="Money trends">
      <div className="spread">
        <h2>Money trends</h2>
        {currencies.length > 1 && (
          <select className="select" aria-label="Trend currency" value={currency}
            onChange={(event) => setCurrency(event.target.value)}>
            {currencies.map((code) => <option key={code}>{code}</option>)}
          </select>
        )}
      </div>
      {firstDay && lastDay && <p className="small soft">Synced transactions from {dateLabel(firstDay)} to {dateLabel(lastDay)}.</p>}
      {values.length === 0 ? (
        <p className="soft">Spending and savings trends appear when there are posted transactions to count.</p>
      ) : (
        <>
          <p className="small soft">Spending and estimated savings by month</p>
          <ul className="entry-list money-trends-list">
            {values.map((row) => {
              const monthLabel = new Date(row.month + 'T12:00:00Z').toLocaleDateString('en-US', {
                month: 'short', year: 'numeric', timeZone: 'UTC',
              })
              return (
                <li key={row.month}>
                  <button type="button" className="money-trend-month" onClick={() => onMonth(row.month)}>
                    <span className="spread">
                      <strong>{monthLabel}</strong>
                      {row.month === current && <span className="entry-meta">Month to date</span>}
                      {row.month === firstMonth && row.month !== current && firstDay !== firstMonth &&
                        <span className="entry-meta">History begins {dateLabel(firstDay!)}</span>}
                    </span>
                    <span className="money-trend-series">
                      {(['spend', 'savings'] as const).map((metric) => (
                        <span className="money-trend-value" key={metric}
                          data-money-flow={metric === 'spend' ? (row.spend < 0 ? 'in' : 'out') : (row.savings < 0 ? 'out' : 'in')}>
                          <span className="spread">
                            <span>{metric === 'spend' ? 'Spend' : 'Savings'}</span>
                            <span className="num">{formatMoney(row[metric], currency)}</span>
                          </span>
                          <span className="money-trend-track" aria-hidden="true">
                            <span style={{ width: `${(Math.abs(row[metric]) / maximum) * 100}%` }} />
                          </span>
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
