import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { Marks } from '../components/Marks'
import { Stepper } from '../components/Stepper'
import { StampGrid } from '../components/StampGrid'
import { LineChart } from '../components/LineChart'
import { EntryList } from '../components/EntryList'
import { Workspace, useWorkspaceView } from '../components/Workspace'
import { AreaGoals } from '../components/AreaGoals'
import { useQuickAdd } from '../components/QuickAdd'
import { useToast } from '../components/Toast'
import { useDay } from '../app/useDay'
import { recordObservation, removeLastObservation, setDailyValue } from '../domain/entries'
import { getMetric } from '../domain/metrics'
import { addDays, shortDay } from '../lib/time'

const views = [
  { id: 'today', label: 'Today' },
  { id: 'workouts', label: 'Workouts' },
  { id: 'goals', label: 'Goals' },
]

export function Health() {
  const day = useDay()
  const view = useWorkspaceView(views)
  const { open } = useQuickAdd()
  const toast = useToast()
  const monthStart = `${day.slice(0, 8)}01`

  const sleepQ = useLiveQuery(() => getMetric('sleep_quality').daily(db, day, day), [day])
  const drinks = useLiveQuery(() => getMetric('drinks').daily(db, day, day), [day])
  const lastWeight = useLiveQuery(
    () =>
      db.observation
        .where('metricKey')
        .equals('weight')
        .reverse()
        .sortBy('observedAt')
        .then((r) => r[0]),
    [],
  )
  const monthWorkouts =
    useLiveQuery(
      () =>
        db.event
          .where('day')
          .between(monthStart, day, true, true)
          .filter((e) => e.type === 'workout')
          .toArray(),
      [monthStart, day],
    ) ?? []
  const sleepSeries = useLiveQuery(
    () => getMetric('sleep_quality').daily(db, addDays(day, -13), day),
    [day],
  )
  const recent =
    useLiveQuery(
      () =>
        db.event
          .where('type')
          .equals('workout')
          .reverse()
          .sortBy('startAt')
          .then((r) => r.slice(0, 8)),
      [],
    ) ?? []
  const [weight, setWeight] = useState('')

  const sleepPoints = [...(sleepSeries ?? [])]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, v]) => ({ label: shortDay(d), value: v }))
  const [y, m] = day.split('-').map(Number)
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    timeZone: 'UTC',
  })

  return (
    <Workspace area="health" title="Health" views={views} active={view}>
      {view === 'today' && (
        <>
          <section className="terminal-block" aria-label="Quick logs">
            <div className="spread terminal-heading">
              <h2>Daily check-in</h2>
              <button className="btn small" type="button" onClick={() => open('workout')}>
                Log a workout
              </button>
            </div>
            <div className="health-controls">
              <div>
                <Marks
                  label="Sleep"
                  value={sleepQ?.get(day) ?? null}
                  color="var(--health)"
                  onChange={(v) => setDailyValue(db, 'sleep_quality', day, v)}
                />
                <p className="small soft" style={{ margin: '4px 0 var(--space-4)' }}>
                  How well did you sleep last night?
                </p>
              </div>
              <div className="health-control spread">
                <span className="pixel-label">Drinks</span>
                <Stepper
                  label="Drinks"
                  value={drinks?.get(day) ?? 0}
                  max={30}
                  onChange={async (v) => {
                    const cur = drinks?.get(day) ?? 0
                    if (v > cur) await recordObservation(db, { metricKey: 'drinks', value: 1 })
                    else await removeLastObservation(db, 'drinks', day)
                  }}
                />
              </div>
              <form
                className="health-control spread"
                onSubmit={async (e) => {
                  e.preventDefault()
                  const w = Number(weight)
                  if (!Number.isFinite(w) || w <= 0 || w > 1500) return
                  await setDailyValue(db, 'weight', day, w)
                  setWeight('')
                  toast({ message: `Weight saved: ${w} lb` })
                }}
              >
                <span>
                  <span className="pixel-label">Weight</span>
                  {lastWeight && (
                    <span className="small soft" style={{ display: 'block' }}>
                      last {lastWeight.value} lb · {shortDay(lastWeight.day)}
                    </span>
                  )}
                </span>
                <span className="row" style={{ gap: 6 }}>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={weight}
                    onChange={(e) => setWeight(e.target.value)}
                    placeholder="lb"
                    aria-label="Weight in pounds"
                    style={{ width: '5.5rem' }}
                  />
                  <button className="btn" type="submit" disabled={!weight}>
                    Save
                  </button>
                </span>
              </form>
            </div>
          </section>

          <section className="terminal-block">
            <div className="spread">
              <h2>Sleep quality</h2>
              <span className="pixel-label">last 2 weeks</span>
            </div>
            {sleepPoints.length >= 2 ? (
              <LineChart data={sleepPoints} color="var(--health)" />
            ) : (
              <p className="soft">Rate your sleep for a few days and a chart appears here.</p>
            )}
          </section>
        </>
      )}
      {view === 'workouts' && (
        <section className="terminal-block workout-calendar">
          <div className="spread terminal-heading">
            <h2>{monthName}</h2>
            <span className="pixel-label">
              {monthWorkouts.length} workout{monthWorkouts.length === 1 ? '' : 's'}
            </span>
          </div>
          <StampGrid
            year={y}
            month={m}
            stamped={new Set(monthWorkouts.map((w) => Number(w.day.slice(8))))}
            label={`Workout days in ${monthName}`}
          />
          <button
            className="btn"
            style={{ marginTop: 'var(--space-4)' }}
            onClick={() => open('workout')}
          >
            Log a workout
          </button>
        </section>
      )}
      {view !== 'goals' && (
        <section className="terminal-block" aria-label="Recent workouts">
          <h2>Recent workouts</h2>
          <EntryList events={recent} showDay empty="No workouts yet." />
        </section>
      )}
      {view === 'goals' && <AreaGoals area="health" />}
    </Workspace>
  )
}
