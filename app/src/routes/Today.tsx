import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { Avatar } from '../components/Avatar'
import { Marks } from '../components/Marks'
import { ProgressRow } from '../components/ProgressRow'
import { EntryList } from '../components/EntryList'
import { Milestone } from '../components/Milestone'
import { REMIND_AFTER_DAYS, useBackupAge } from '../app/backupReminder'
import { useDay, useNow } from '../app/useDay'
import { saveCheckIn } from '../domain/entries'
import { dueCelebrations, goalProgress, markCelebrated, type GoalProgress } from '../domain/goals'
import { HOME_TZ } from '../lib/time'
import { HandoffButton } from './Log'

function greeting(hour: number) {
  if (hour < 5) return 'Up late'
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

function bubbleLine(opts: { checkedIn: boolean; logged: number; met: GoalProgress[]; hour: number }) {
  if (opts.met.length) return `You hit “${opts.met[0].goal.title.toLowerCase()}”. Nice work.`
  if (!opts.checkedIn) return opts.hour < 12 ? 'Morning! How are you feeling? One tap each below.' : 'How’s today feeling? One tap each below.'
  if (opts.logged === 0) return 'Tap + whenever something happens. I’ll keep track.'
  if (opts.logged === 1) return 'One thing logged today. Every bit counts.'
  return `${opts.logged} things logged today. Look at you go.`
}

export function Today() {
  const day = useDay()
  const now = useNow()
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: HOME_TZ }).format(now))
  const date = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: HOME_TZ }).format(now)
  const backup = useBackupAge()

  const checkIn = useLiveQuery(() => db.checkIn.get(day), [day])
  const events = useLiveQuery(() => db.event.where('day').equals(day).sortBy('startAt'), [day]) ?? []
  const progress = useLiveQuery(async () => {
    const goals = await db.goal.where('status').equals('active').sortBy('createdAt')
    return Promise.all(goals.map((g) => goalProgress(db, g, day)))
    // re-run when entries change
  }, [day, events.length, checkIn?.updatedAt]) ?? []

  const [cheer, setCheer] = useState<{ id: string; title: string } | null>(null)
  useEffect(() => {
    let cancelled = false
    dueCelebrations(db, day).then(async (due) => {
      if (cancelled || due.length === 0) return
      await markCelebrated(db, due[0].id)
      setCheer({ id: due[0].id, title: due[0].goal.title })
    })
    return () => { cancelled = true }
  }, [day, events.length, progress.length])

  const set = (field: 'mood' | 'energy' | 'stress') => (v: number) => saveCheckIn(db, day, { [field]: v })
  const met = progress.filter((p) => p.state === 'met')
  const checkedIn = !!checkIn && [checkIn.mood, checkIn.energy, checkIn.stress].some((v) => v !== undefined)

  return (
    <div className="stack">
      <header>
        <div className="pixel-label">{date}</div>
        <h1>{greeting(hour)}.</h1>
      </header>

      <div className="row" style={{ gap: 'var(--space-4)' }}>
        <Avatar size={80} mood={met.length ? 'happy' : 'idle'} />
        <div className="bubble">{bubbleLine({ checkedIn, logged: events.length, met, hour })}</div>
      </div>

      <HandoffButton />

      <section className="card ruled" aria-label="Daily check-in">
        <span className="tape" aria-hidden="true" />
        <div className="spread"><h2>Check-in</h2>{checkedIn && <span className="stamp" style={{ '--accent': 'var(--health)' } as React.CSSProperties}>saved</span>}</div>
        <Marks label="Mood" value={checkIn?.mood ?? null} onChange={set('mood')} color="var(--fun)" />
        <Marks label="Energy" value={checkIn?.energy ?? null} onChange={set('energy')} color="var(--health)" />
        <Marks label="Stress" value={checkIn?.stress ?? null} onChange={set('stress')} color="var(--money)" />
      </section>

      <section className="card" aria-label="Goals">
        <div className="spread" style={{ marginBottom: 'var(--space-3)' }}>
          <h2 style={{ margin: 0 }}>Goals</h2>
          <Link to="/goals" className="small soft">All goals →</Link>
        </div>
        {progress.length === 0 ? (
          <div>
            <p className="soft">Pick something you’d like more (or less) of. I’ll show how it’s going, kindly.</p>
            <Link className="btn" to="/goals/new">Set a goal</Link>
          </div>
        ) : (
          progress.map((p) => <ProgressRow key={p.goal.id} p={p} />)
        )}
      </section>

      <section className="card" aria-label="Today's log">
        <h2>Today</h2>
        <EntryList events={events} empty="Nothing logged yet. Tap + to add something." />
      </section>

      {backup && backup.days >= REMIND_AFTER_DAYS && (
        <div className="card">
          <p style={{ marginBottom: 'var(--space-3)' }}>
            It's been {backup.days} days since your last backup. Your data lives only on this phone,
            so a fresh copy in Files keeps it safe.
          </p>
          <Link className="btn" to="/settings">Back up now</Link>
        </div>
      )}

      {cheer && <Milestone message={`You did it: ${cheer.title.toLowerCase()}!`} onDone={() => setCheer(null)} />}
    </div>
  )
}
