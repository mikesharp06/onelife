import { Link } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Area } from '../db/schema'
import { goalProgress } from '../domain/goals'
import { useDay } from '../app/useDay'
import { ProgressRow } from './ProgressRow'

const EMPTY: Record<Area, string> = {
  health: 'Pick something you’d like more (or less) of, like workouts or sleep. I’ll show how it’s going, kindly.',
  money: 'Set a savings goal and log what you put aside. Bank syncing comes later.',
  fun: 'Time with people, fun things, hobbies: pick one you want more of.',
}

/** The goals for one area, at the top of its page. */
export function AreaGoals({ area }: { area: Area }) {
  const day = useDay()
  const progress = useLiveQuery(async () => {
    const goals = (await db.goal.where('area').equals(area).sortBy('createdAt')).filter((g) => g.status === 'active')
    return Promise.all(goals.map((g) => goalProgress(db, g, day)))
  }, [area, day])
  if (!progress) return null
  return (
    <section className={`card ${area}`} aria-label="Goals">
      <span className="tape" aria-hidden="true" />
      <div className="spread" style={{ marginBottom: 'var(--space-3)' }}>
        <h2 style={{ margin: 0 }}>Goals</h2>
        <Link to={`/goals/new?area=${area}`} className="btn quiet small">+ Add a goal</Link>
      </div>
      {progress.length === 0 ? (
        <p className="soft" style={{ margin: 0 }}>{EMPTY[area]}</p>
      ) : (
        progress.map((p) => <ProgressRow key={p.goal.id} p={p} />)
      )}
    </section>
  )
}
