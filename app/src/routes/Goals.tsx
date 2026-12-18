import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, newId, type Area, type GoalDirection, type GoalPeriod, type GoalRow } from '../db/schema'
import { goalFromTemplate, goalProgress, GOAL_METRICS, GOAL_TEMPLATES } from '../domain/goals'
import { getMetric } from '../domain/metrics'
import { selectedMoneyMonth } from '../domain/money'
import { addMonths } from '../lib/time'
import { ProgressRow } from '../components/ProgressRow'
import { useDay } from '../app/useDay'
import { useToast } from '../components/Toast'

const AREAS: [Area, string][] = [['health', 'Health'], ['money', 'Money'], ['fun', 'Fun']]
const isArea = (a: string | null): a is Area => AREAS.some(([k]) => k === a)

export function Goals() {
  const day = useDay()
  const goals = useLiveQuery(() => db.goal.toArray(), []) ?? []
  const progress = useLiveQuery(() => Promise.all(goals.filter((g) => g.status === 'active').map((g) => goalProgress(db, g, day))), [goals, day]) ?? []
  const paused = goals.filter((g) => g.status === 'paused')
  const done = goals.filter((g) => g.status === 'done')

  return (
    <div className="stack">
      <div className="spread">
        <h1 style={{ margin: 0 }}>Goals</h1>
        <Link className="btn primary" to="/goals/new">New goal</Link>
      </div>
      {progress.length === 0 && <p className="soft">No active goals yet. Start with one; you can always add more.</p>}
      {AREAS.map(([area, label]) => {
        const rows = progress.filter((p) => p.goal.area === area)
        if (!rows.length) return null
        return (
          <section key={area} className={`card ${area}`}>
            <h2>{label}</h2>
            {rows.map((p) => <ProgressRow key={p.goal.id} p={p} />)}
          </section>
        )
      })}
      {(paused.length > 0 || done.length > 0) && (
        <section className="card">
          <h2>Paused & finished</h2>
          <ul className="entry-list">
            {[...paused, ...done].map((g) => (
              <li key={g.id}>
                <Link to={`/goals/${g.id}`} className="entry plain-link" style={{ display: 'grid' }}>
                  <span />
                  <span>{g.title}</span>
                  <span className="entry-meta">{g.status === 'paused' ? 'paused' : 'finished'}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Create (#/goals/new) or edit (#/goals/:id/edit). */
export function GoalForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const day = useDay()
  const [params] = useSearchParams()
  const qArea = params.get('area')
  const requestedMonth = params.get('month')
  const moneyMonth = qArea === 'money' && requestedMonth ? selectedMoneyMonth(requestedMonth, day) : undefined
  const existing = useLiveQuery(async () => (id ? ((await db.goal.get(id)) ?? null) : null), [id])
  if (id && existing === undefined) return null
  return <GoalFormInner key={existing?.id ?? 'new'} initial={existing ?? null} startArea={isArea(qArea) ? qArea : 'health'} moneyMonth={moneyMonth} onSaved={(g, isNew) => {
    toast({ message: isNew ? 'Goal added' : 'Goal updated' })
    const returnMonth = g.area === 'money' && moneyMonth && moneyMonth !== addMonths(day, 0)
      ? `?month=${moneyMonth.slice(0, 7)}` : ''
    const workspace = g.area === 'money' ? returnMonth : '?view=goals'
    navigate(isNew ? `/${g.area}${workspace}` : `/goals/${g.id}`, { replace: true })
  }} day={day} />
}

function GoalFormInner({ initial, startArea, onSaved, day, moneyMonth }: { initial: GoalRow | null; startArea: Area; onSaved: (g: GoalRow, isNew: boolean) => void; day: string; moneyMonth?: string }) {
  const [area, setArea] = useState<Area>(initial?.area ?? startArea)
  const metrics = GOAL_METRICS.filter((m) => m.area === area)
  const templates = GOAL_TEMPLATES.filter((t) => t.area === area && (!moneyMonth || area !== 'money' || t.period === 'month'))
  const [custom, setCustom] = useState(!!initial || templates.length === 0)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [metricKey, setMetricKey] = useState(initial?.metricKey ?? metrics[0]?.key ?? 'workouts')
  const pickArea = (a: Area) => {
    setArea(a)
    setMetricKey(GOAL_METRICS.find((m) => m.area === a)?.key ?? 'workouts')
    setCustom(!GOAL_TEMPLATES.some((t) => t.area === a))
    setPeriod(a === 'money' ? 'month' : 'week')
    setDirection('at_least')
  }
  const [direction, setDirection] = useState<GoalDirection>(initial?.direction ?? 'at_least')
  const [target, setTarget] = useState(String(initial?.target ?? 3))
  const [period, setPeriod] = useState<GoalPeriod>(initial?.period ?? (startArea === 'money' ? 'month' : 'week'))
  const [why, setWhy] = useState(initial?.why ?? '')
  const metric = getMetric(metricKey)
  const t = Number(target)
  const valid = target.trim() !== '' && Number.isFinite(t) && t >= 0
  const startDay = area === 'money' && period === 'month' && moneyMonth ? moneyMonth : day

  const autoTitle = () => {
    const per = { day: 'a day', week: 'a week', month: 'a month' }[period]
    const what = metric.noun ? metric.noun[t === 1 ? 0 : 1] : `${metric.name.toLowerCase()}${metric.unit && !metric.unit.startsWith('/') ? ` (${metric.unit})` : ''}`
    return `${direction === 'at_most' ? 'At most' : 'At least'} ${target} ${what} ${per}`
  }

  const save = async () => {
    const g: GoalRow = {
      ...(initial ?? { id: newId(), startDay, status: 'active' as const, createdAt: new Date().toISOString() }),
      title: title.trim() || autoTitle(),
      area: metric.area,
      metricKey,
      direction,
      target: t,
      period,
      why: why.trim() || undefined,
    }
    await db.goal.put(g)
    onSaved(g, !initial)
  }

  return (
    <div className="stack">
      <h1>{initial ? 'Edit goal' : 'New goal'}</h1>
      {!initial && (
        <div className="seg" role="group" aria-label="Area">
          {AREAS.map(([a, label]) => (
            <button type="button" key={a} aria-pressed={area === a} onClick={() => pickArea(a)}>{label}</button>
          ))}
        </div>
      )}
      {!initial && !custom && (
        <section className={`card ${area}`}>
          <h2>Start from an idea</h2>
          <div className="stack" style={{ marginTop: 0 }}>
            {templates.map((tpl) => (
              <button key={tpl.title} className="tile" style={{ minHeight: 52, width: '100%' }} onClick={async () => {
                const g = goalFromTemplate(tpl, tpl.area === 'money' && moneyMonth ? moneyMonth : day)
                await db.goal.add(g)
                onSaved(g, true)
              }}>
                {tpl.title}
              </button>
            ))}
          </div>
          <button className="btn quiet" style={{ marginTop: 'var(--space-4)' }} onClick={() => setCustom(true)}>Make my own</button>
        </section>
      )}
      {custom && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); if (valid) save() }}>
          <div className="field">
            <label className="pixel-label" htmlFor="g-metric">Track</label>
            <select id="g-metric" className="select" value={metricKey} onChange={(e) => {
              setMetricKey(e.target.value)
              if (e.target.value === 'money_spent') setDirection('at_most')
              if (e.target.value === 'bank_savings' || e.target.value === 'money_saved') setDirection('at_least')
            }} style={{ width: '100%' }}>
              {metrics.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ marginTop: 'var(--space-4)' }}>
            <span className="pixel-label">Aim</span>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <div className="seg" role="group" aria-label="Direction">
                <button type="button" aria-pressed={direction === 'at_least'} onClick={() => setDirection('at_least')}>At least</button>
                <button type="button" aria-pressed={direction === 'at_most'} onClick={() => setDirection('at_most')}>At most</button>
              </div>
              <input className="input" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Target" style={{ width: '6rem' }} />
              <span className="soft">{metric.unit || (metric.noun?.[1] ?? '')}</span>
            </div>
          </div>
          <div className="field" style={{ marginTop: 'var(--space-4)' }}>
            <span className="pixel-label">Every</span>
            <div className="seg" role="group" aria-label="Period">
              {(['day', 'week', 'month'] as GoalPeriod[]).map((p) => (
                <button type="button" key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>{p[0].toUpperCase() + p.slice(1)}</button>
              ))}
            </div>
            {metric.aggregation === 'avg' && <p className="small soft" style={{ marginTop: 6 }}>Uses your average over the {period}.</p>}
          </div>
          <div className="field" style={{ marginTop: 'var(--space-4)' }}>
            <label className="pixel-label" htmlFor="g-title">Name</label>
            <input id="g-title" className="input wide" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={autoTitle()} />
          </div>
          <div className="field" style={{ marginTop: 'var(--space-4)' }}>
            <label className="pixel-label" htmlFor="g-why">Why it matters (optional)</label>
            <textarea id="g-why" className="textarea" value={why} onChange={(e) => setWhy(e.target.value)} />
          </div>
          <button className="btn primary" type="submit" disabled={!valid} style={{ marginTop: 'var(--space-5)', width: '100%' }}>
            {initial ? 'Save changes' : 'Add goal'}
          </button>
        </form>
      )}
    </div>
  )
}
