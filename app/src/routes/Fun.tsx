import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { EntryList } from '../components/EntryList'
import { PixelIcon } from '../components/PixelIcon'
import { AreaGoals } from '../components/AreaGoals'
import { useQuickAdd } from '../components/QuickAdd'
import { useDay } from '../app/useDay'
import { diffDays } from '../lib/time'

function ago(days: number) {
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  return `${Math.round(days / 7)} weeks ago`
}

export function Fun() {
  const day = useDay()
  const { open } = useQuickAdd()
  const people = useLiveQuery(async () => {
    const ints = await db.interaction.orderBy('day').reverse().toArray()
    const last = new Map<string, string>()
    for (const i of ints) if (!last.has(i.personId)) last.set(i.personId, i.day)
    const rows = await db.person.bulkGet([...last.keys()])
    return rows.filter((p) => !!p).map((p) => ({ ...p!, lastDay: last.get(p!.id)! })).slice(0, 12)
  }, []) ?? []
  const recentOf = (type: 'fun' | 'hobby' | 'social') =>
    db.event.where('type').equals(type).reverse().sortBy('startAt').then((r) => r.slice(0, 6))
  const fun = useLiveQuery(() => recentOf('fun'), []) ?? []
  const hobbies = useLiveQuery(() => recentOf('hobby'), []) ?? []
  const social = useLiveQuery(() => recentOf('social'), []) ?? []

  return (
    <div className="stack">
      <header className="row" style={{ color: 'var(--fun)' }}>
        <PixelIcon name="fun" size={28} />
        <h1 style={{ margin: 0, color: 'var(--ink)' }}>Fun</h1>
      </header>

      <AreaGoals area="fun" />

      <section className="card fun">
        <div className="spread"><h2>People</h2><button className="btn quiet small" onClick={() => open('social')}>+ Saw someone</button></div>
        {people.length === 0 ? (
          <p className="soft small" style={{ margin: 0 }}>Log time with someone and they’ll show up here.</p>
        ) : (
          <ul className="entry-list">
            {people.map((p) => (
              <li key={p.id} className="spread" style={{ minHeight: 44 }}>
                <span>{p.name}</span>
                <span className="entry-meta">{ago(diffDays(p.lastDay, day))}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="margin-note" style={{ marginBottom: 0 }}>“haven’t seen in a while” and birthdays come in Phase 3</p>
      </section>

      <section className="card">
        <div className="spread"><h2>Recent time together</h2></div>
        <EntryList events={social} showDay empty="Nothing yet." />
      </section>

      <section className="card fun" aria-label="Fun things">
        <div className="spread"><h2>Fun things</h2><button className="btn quiet small" onClick={() => open('fun')}>+ Add</button></div>
        <EntryList events={fun} showDay empty="Nothing yet. What was the last thing that made you smile?" />
      </section>

      <section className="card">
        <div className="spread"><h2>Hobbies</h2><button className="btn quiet small" onClick={() => open('hobby')}>+ Session</button></div>
        <EntryList events={hobbies} showDay empty="No sessions yet." />
      </section>
    </div>
  )
}
