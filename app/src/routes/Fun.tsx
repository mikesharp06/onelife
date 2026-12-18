import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type EventRow } from '../db/schema'
import { EntryList } from '../components/EntryList'
import { Workspace, useWorkspaceView } from '../components/Workspace'
import { AreaGoals } from '../components/AreaGoals'
import { useQuickAdd } from '../components/QuickAdd'
import { useDay } from '../app/useDay'
import { addDays, diffDays, shortDay } from '../lib/time'

const views = [
  { id: 'journal', label: 'Journal' },
  { id: 'people', label: 'People' },
  { id: 'goals', label: 'Goals' },
]

const filters = [
  { id: 'all', label: 'All entries' },
  { id: 'social', label: 'Social' },
  { id: 'fun', label: 'Fun' },
  { id: 'hobby', label: 'Hobbies' },
] as const

function ago(days: number) {
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  return `${Math.round(days / 7)} weeks ago`
}

export function Fun() {
  const day = useDay()
  const { open } = useQuickAdd()
  const view = useWorkspaceView(views)
  const [allTime, setAllTime] = useState(false)
  const [filter, setFilter] = useState<(typeof filters)[number]['id']>('all')
  const people = useLiveQuery(async () => {
    const interactions = await db.interaction.orderBy('day').reverse().toArray()
    const last = new Map<string, string>()
    for (const interaction of interactions) {
      if (!last.has(interaction.personId)) last.set(interaction.personId, interaction.day)
    }
    const rows = await db.person.bulkGet([...last.keys()])
    return rows.flatMap((person) => person ? [{ ...person, lastDay: last.get(person.id)! }] : []).slice(0, 12)
  }, []) ?? []
  const start = allTime ? '0000-01-01' : addDays(day, -29)
  const entries = useLiveQuery(() => db.event.where('day').between(start, day, true, true)
    .filter(({ type }) => type === 'fun' || type === 'social' || type === 'hobby')
    .reverse().sortBy('startAt'), [start, day]) ?? []
  const byDay = new Map<string, EventRow[]>()
  for (const entry of entries) {
    if (filter !== 'all' && filter !== entry.type) continue
    const group = byDay.get(entry.day) ?? []
    group.push(entry)
    byDay.set(entry.day, group)
  }

  return (
    <Workspace area="fun" title="Fun" views={views} active={view}>
      {view === 'journal' && (
        <section className="terminal-block journal" aria-labelledby="journal-heading">
          <div className="spread terminal-heading">
            <div>
              <h2 id="journal-heading">Activity journal</h2>
              <p className="small soft">{allTime ? 'All time' : 'Last 30 days'}</p>
            </div>
            <button className="btn small" onClick={() => open('fun')}>Log something fun</button>
          </div>
          <button className="journal-range terminal-link" type="button" onClick={() => setAllTime(!allTime)}>
            {allTime ? 'Show last 30 days' : 'Show all entries'}
          </button>
          <div className="journal-filters" role="group" aria-label="Filter journal">
            {filters.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={id === filter} onClick={() => setFilter(id)}>
                <span>{label}</span><span className="journal-count">{id === 'all' ? entries.length : entries.filter((entry) => entry.type === id).length}</span>
              </button>
            ))}
          </div>
          {byDay.size ? [...byDay].map(([date, events]) => (
            <section className="journal-day" key={date} aria-label={shortDay(date)}>
              <h3><time dateTime={date}>{date === day ? 'Today' : shortDay(date)}</time></h3>
              <EntryList events={events} />
            </section>
          )) : <p className="journal-empty soft">No entries match this view.</p>}
        </section>
      )}
      {view === 'people' && (
        <section className="terminal-block">
          <div className="spread terminal-heading">
            <h2>People</h2>
            <button className="btn small" onClick={() => open('social')}>+ Saw someone</button>
          </div>
          {people.length ? (
            <table className="contacts-table">
              <thead><tr><th scope="col">Name</th><th scope="col">Last contact</th></tr></thead>
              <tbody>{people.map((person) => (
                <tr key={person.id}><th scope="row">{person.name}</th><td>{ago(diffDays(person.lastDay, day))}</td></tr>
              ))}</tbody>
            </table>
          ) : <p className="soft">Log time with someone and they’ll show up here.</p>}
        </section>
      )}
      {view === 'goals' && <AreaGoals area="fun" />}
    </Workspace>
  )
}
