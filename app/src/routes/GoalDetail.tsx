import { Link, useNavigate, useParams } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { goalHistory, goalProgress } from '../domain/goals'
import { getMetric, formatValue } from '../domain/metrics'
import { ProgressRow } from '../components/ProgressRow'
import { LineChart } from '../components/LineChart'
import { useDay } from '../app/useDay'
import { useToast } from '../components/Toast'

const ACCENT = { health: 'var(--health)', money: 'var(--money)', fun: 'var(--fun)' } as const

export function GoalDetail() {
  const { id = '' } = useParams()
  const day = useDay()
  const navigate = useNavigate()
  const toast = useToast()
  const goal = useLiveQuery(() => db.goal.get(id).then((g) => g ?? null), [id])
  const data = useLiveQuery(async () => {
    if (!goal) return null
    const [progress, history] = await Promise.all([goalProgress(db, goal, day), goalHistory(db, goal, day, 12)])
    return { progress, history }
  }, [goal, day])

  if (goal === null) return <p>That goal doesn’t exist anymore. <Link to="/goals">Back to goals</Link></p>
  if (!goal || !data) return null
  const metric = getMetric(goal.metricKey)
  const points = data.history.filter((h) => h.value !== null).map((h) => ({ label: h.label, value: Math.round(h.value! * 10) / 10 }))
  const metCount = data.history.filter((h) => h.met).length
  const periodWord = { day: 'days', week: 'weeks', month: 'months' }[goal.period]

  const setStatus = async (status: 'active' | 'paused' | 'done') => {
    await db.goal.update(goal.id, { status })
    toast({ message: status === 'active' ? 'Goal resumed' : status === 'paused' ? 'Goal paused' : 'Goal finished. Well done.' })
    if (status === 'done') navigate('/goals')
  }

  return (
    <div className="stack">
      <Link to="/goals" className="small soft">← Goals</Link>
      <section className={`card ${goal.area}`}>
        <ProgressRow p={data.progress} link={false} large />
        {goal.why && <p className="margin-note" style={{ marginTop: 'var(--space-4)', marginBottom: 0 }}>{goal.why}</p>}
      </section>

      <section className="card">
        <div className="spread"><h2>Last {data.history.length} {periodWord}</h2><span className="pixel-label">{metCount} met</span></div>
        {points.length >= 2 ? (
          <LineChart data={points} unit={metric.unit.startsWith('/') ? '' : metric.unit ? ` ${metric.unit}` : ''} color={ACCENT[goal.area]} />
        ) : (
          <p className="soft">The chart fills in as you log.</p>
        )}
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 'var(--space-3)' }} aria-label="Periods met">
          {data.history.map((h) => (
            <span key={h.start} title={`${h.label}: ${formatValue(metric, h.value)}`} className="num small"
              style={{
                padding: '2px 6px', borderRadius: 3, transform: h.met ? 'rotate(-4deg)' : undefined,
                border: h.met ? `1.5px solid ${ACCENT[goal.area]}` : '1px dashed var(--rule-strong)',
                color: h.met ? ACCENT[goal.area] : 'var(--ink-soft)',
              }}>
              {h.label}
            </span>
          ))}
        </div>
      </section>

      <div className="btn-row">
        <Link className="btn" to={`/goals/${goal.id}/edit`}>Edit</Link>
        {goal.status === 'active' ? (
          <button className="btn quiet" onClick={() => setStatus('paused')}>Pause</button>
        ) : (
          <button className="btn quiet" onClick={() => setStatus('active')}>Resume</button>
        )}
        {goal.status !== 'done' && <button className="btn quiet" onClick={() => setStatus('done')}>Finish</button>}
        <button className="btn danger" onClick={async () => {
          const g = goal
          await db.goal.delete(g.id)
          toast({ message: 'Goal deleted', action: { label: 'Undo', run: async () => void (await db.goal.put(g)) } })
          navigate('/goals')
        }}>Delete</button>
      </div>
    </div>
  )
}
