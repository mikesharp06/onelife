import { Link } from 'react-router'
import type { GoalProgress } from '../domain/goals'
import { getMetric } from '../domain/metrics'

const ACCENT = { health: 'var(--health)', money: 'var(--money)', fun: 'var(--fun)' } as const

/** A goal as a compact ruler: fill shows progress, ticks mark each unit for small targets. */
export function ProgressRow({ p, link = true, large = false }: { p: GoalProgress; link?: boolean; large?: boolean }) {
  const metric = getMetric(p.goal.metricKey)
  const color = ACCENT[p.goal.area]
  const ticks = (metric.aggregation === 'count' || metric.noun) && p.goal.target <= 10 && p.goal.target > 1 ? p.goal.target : 0
  const met = p.state === 'met' || p.state === 'within'
  const body = (
    <div className="progress-row" style={{ '--accent': color } as React.CSSProperties}>
      <div className="spread">
        <span style={{ fontWeight: 600, fontSize: large ? 'var(--step-1)' : undefined }}>{p.goal.title}</span>
        {p.state === 'met' && <span className="stamp">done</span>}
      </div>
      <div className={`ruler${met ? ' met' : ''}`} role="progressbar" aria-label={p.goal.title}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.fraction * 100)} aria-valuetext={`${p.headline}, ${p.detail}`}>
        <div className="ruler-fill" style={{ width: `${p.fraction * 100}%` }} />
        {Array.from({ length: Math.max(0, ticks - 1) }, (_, i) => (
          <span key={i} className="ruler-tick" style={{ left: `${((i + 1) / ticks) * 100}%` }} />
        ))}
      </div>
      <div className="spread small">
        <span className="num">{p.headline}</span>
        <span className="soft">{p.detail}</span>
      </div>
    </div>
  )
  return link ? <Link to={`/goals/${p.goal.id}`} className="plain-link">{body}</Link> : body
}
