import { Link } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Area } from '../db/schema'
import { goalProgress } from '../domain/goals'
import { useDay } from '../app/useDay'
import { ProgressRow } from './ProgressRow'

const EMPTY: Record<Area, string> = {
  health: 'Pick something you’d like more (or less) of, like workouts or sleep. I’ll show how it’s going, kindly.',
  money: 'Set a savings target or a spending limit.',
  fun: 'Time with people, fun things, hobbies: pick one you want more of.',
}

/** The goals for one area, at the top of its page. */
export function AreaGoals({ area, month }: { area: Area; month?: { start: string; end: string; current: boolean } }) {
  const today = useDay()
  const day = month?.end ?? today
  const start = month?.start
  const historical = month?.current === false
  const result = useLiveQuery(async () => {
    const goals = (await db.goal.where('area').equals(area).sortBy('createdAt'))
      .filter((g) => historical
        ? g.period === 'month' && g.startDay <= day && (!g.endDay || !start || g.endDay >= start)
        : g.status === 'active' && (!start || g.startDay <= day))
    return { day, progress: await Promise.all(goals.map((g) => goalProgress(db, g, day))) }
  }, [area, day, historical, start])
  const progress = result?.day === day ? result.progress : undefined
  const monthly = start ? progress?.filter((p) => p.goal.period === 'month') : progress
  const other = start ? progress?.filter((p) => p.goal.period !== 'month') : undefined
  return (
    <section className={`card ${area}`} aria-label="Goals" aria-busy={!progress}>
      <span className="tape" aria-hidden="true" />
      <div className="spread" style={{ marginBottom: 'var(--space-3)' }}>
        <h2 style={{ margin: 0 }}>{start ? 'Monthly goals' : 'Goals'}</h2>
        <Link to={`/goals/new?area=${area}${start ? `&month=${start.slice(0, 7)}` : ''}`} className="btn quiet small">+ Add a goal</Link>
      </div>
      {monthly?.length === 0 ? (
        <p className="soft" style={{ margin: 0 }}>{EMPTY[area]}</p>
      ) : (
        monthly?.map((p) => <ProgressRow key={p.goal.id} p={p} />)
      )}
      {!!other?.length && (
        <>
          <h3>Other money goals</h3>
          {other.map((p) => <ProgressRow key={p.goal.id} p={p} />)}
        </>
      )}
    </section>
  )
}
