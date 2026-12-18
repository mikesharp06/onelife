import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { AreaGoals } from '../components/AreaGoals'
import { EntryList } from '../components/EntryList'
import { Jar } from '../components/Jar'
import { PixelIcon } from '../components/PixelIcon'
import { useQuickAdd } from '../components/QuickAdd'
import { useDay } from '../app/useDay'

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

export function Money() {
  const day = useDay()
  const { open } = useQuickAdd()
  const monthStart = `${day.slice(0, 8)}01`
  const yearStart = `${day.slice(0, 4)}-01-01`

  const year = useLiveQuery(() => db.event.where('day').between(yearStart, day, true, true).filter((e) => e.type === 'saving').toArray(), [yearStart, day]) ?? []
  const recent = useLiveQuery(() => db.event.where('type').equals('saving').reverse().sortBy('startAt').then((r) => r.slice(0, 8)), []) ?? []
  const monthlyGoal = useLiveQuery(
    () => db.goal.where('area').equals('money').filter((g) => g.status === 'active' && g.metricKey === 'money_saved' && g.period === 'month' && g.direction === 'at_least').first(),
    [],
  )
  const sum = (rows: typeof year) => rows.reduce((a, e) => a + (e.amount ?? 0), 0)
  const month = sum(year.filter((e) => e.day >= monthStart))
  const [y, m] = day.split('-').map(Number)
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })

  return (
    <div className="stack">
      <header className="row" style={{ color: 'var(--money)' }}>
        <PixelIcon name="money" size={28} />
        <h1 style={{ margin: 0, color: 'var(--ink)' }}>Money</h1>
      </header>

      <AreaGoals area="money" />

      <section className="card money" aria-label="Saved this month">
        <div className="spread"><h2>{monthName}</h2><span className="pixel-label">{usd(sum(year))} this year</span></div>
        {monthlyGoal ? (
          <Jar saved={month} target={monthlyGoal.target} label={monthlyGoal.title} />
        ) : (
          <p style={{ margin: 0 }}><span className="big-num num">{usd(month)}</span> <span className="soft">saved so far</span></p>
        )}
        <button className="btn" style={{ marginTop: 'var(--space-4)' }} onClick={() => open('saving')}>Log money saved</button>
      </section>

      <section className="card" aria-label="Recent savings">
        <h2>Recent savings</h2>
        <EntryList events={recent} showDay empty="Nothing yet. Log it whenever you move money to savings." />
      </section>

      <section className="card">
        <span className="sticker">Phase 2</span>
        <p className="soft" style={{ margin: 0 }}>
          Next up: SoFi and Discover through a free sync (or a file import), then budgets with a gentle
          pace line and net worth over time.
        </p>
      </section>
    </div>
  )
}
