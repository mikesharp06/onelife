import { useState } from 'react'
import { formatMoney, type yearlyMoney } from '../domain/money'

const series = [
  ['income', 'Income'],
  ['spend', 'Spend'],
  ['savings', 'Savings'],
] as const

export function MoneyTrends({ months, selectedMonth, onMonth }: {
  months: ReturnType<typeof yearlyMoney>['months']
  selectedMonth: string
  onMonth: (month: string) => void
}) {
  const [selectedCurrency, setCurrency] = useState('USD')
  const [inspecting, setInspecting] = useState<string>()
  const currencies = [...new Set(months.flatMap(({ flows }) => flows.map(({ currency }) => currency)))]
  if (!currencies.includes('USD')) currencies.unshift('USD')
  const currency = currencies.includes(selectedCurrency) ? selectedCurrency : 'USD'
  const rows = months.map(({ month, flows, savings }) => {
    const flow = flows.find((item) => item.currency === currency)
    return {
      month, income: flow?.income, spend: flow?.spend,
      savings: currency === 'USD' && savings !== 0 ? savings : undefined,
    }
  })
  const maximum = Math.max(1, ...rows.flatMap((row) => series.map(([metric]) => Math.abs(row[metric] ?? 0))))
  const active = rows.find(({ month }) => month === (inspecting ?? selectedMonth))
  const legend = series.filter(([metric]) => metric !== 'savings' || currency === 'USD')

  return (
    <div className="money-trends">
      <div className="spread">
        <ul className="money-legend" aria-label="Chart legend">
          {legend.map(([metric, label]) => <li key={metric} data-series={metric}>{label}</li>)}
        </ul>
        {currencies.length > 1 && (
          <select className="select" aria-label="Trend currency" value={currency}
            onChange={(event) => setCurrency(event.target.value)}>
            {currencies.map((code) => <option key={code}>{code}</option>)}
          </select>
        )}
      </div>
      {rows.some((row) => row.income !== undefined || row.spend !== undefined || row.savings !== undefined) ? (
        <div className="money-chart" role="group" aria-label="Monthly trends">
          {rows.map((row) => {
            const date = new Date(row.month + 'T12:00:00Z')
            const month = date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
            const monthLabel = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
            const values = legend.flatMap(([metric, label]) => {
              const value = row[metric]
              return value === undefined ? [] : [`${label} ${formatMoney(value, currency)}`]
            })
            const description = [monthLabel, ...values].join(', ')
            return (
              <button className="money-chart-month" type="button" key={row.month}
                aria-label={description} title={description} aria-pressed={row.month === selectedMonth}
                onClick={() => onMonth(row.month)}
                onMouseEnter={() => setInspecting(row.month)} onMouseLeave={() => setInspecting(undefined)}
                onFocus={() => setInspecting(row.month)} onBlur={() => setInspecting(undefined)}>
                <span className="money-chart-bars" aria-hidden="true">
                  {legend.map(([metric]) => {
                    const amount = row[metric] ?? 0
                    return <span key={metric} data-series={metric} data-negative={amount < 0 || undefined}
                      style={{ height: `${Math.abs(amount) / maximum * 100}%` }} />
                  })}
                </span>
                <span className="money-chart-label" aria-hidden="true">{month}</span>
              </button>
            )
          })}
        </div>
      ) : <p className="small soft">Monthly trends appear as transactions and savings are added.</p>}
      {active && legend.some(([metric]) => active[metric] !== undefined) && (
        <div className="chart-readout">
          <time dateTime={active.month}>{active.month.slice(0, 7)}</time>
          {legend.map(([metric, label]) => active[metric] === undefined ? null : (
            <span key={metric}><span className="sr-only">{label} </span>
              <span data-series={metric}>{formatMoney(active[metric], currency)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
