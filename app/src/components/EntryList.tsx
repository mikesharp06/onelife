import type { EventRow } from '../db/schema'
import { timeLabel, shortDay } from '../lib/time'
import { PixelIcon } from './PixelIcon'
import { QUICK_TYPES, useQuickAdd } from './QuickAdd'

function meta(e: EventRow) {
  const bits: string[] = []
  if (e.amount !== undefined) bits.push(`$${e.amount.toLocaleString('en-US')}`)
  if (e.durationMin) bits.push(`${e.durationMin} min`)
  if (e.effort) bits.push(`effort ${e.effort}/5`)
  if (e.rating) bits.push(`${'★'.repeat(e.rating)}`)
  if (e.type === 'fun' && e.subtype) bits.push(e.subtype.toLowerCase())
  if (e.notes) bits.push(`“${e.notes.length > 40 ? e.notes.slice(0, 40) + '…' : e.notes}”`)
  return bits.join(' · ')
}

/** A list of entries; tapping one opens it for editing. */
export function EntryList({ events, showDay = false, empty }: { events: EventRow[]; showDay?: boolean; empty?: string }) {
  const { edit } = useQuickAdd()
  if (events.length === 0) return <p className="soft small" style={{ margin: 0 }}>{empty ?? 'Nothing yet.'}</p>
  return (
    <ul className="entry-list">
      {events.map((e) => {
        const q = QUICK_TYPES.find((t) => t.type === e.type)!
        return (
          <li key={e.id}>
            <button className="entry" style={{ '--entry-accent': q.accent } as React.CSSProperties} onClick={() => edit(e)} aria-label={`${e.title}, edit`}>
              <PixelIcon name={q.icon} size={18} className="entry-icon" />
              <span>
                <span style={{ display: 'block' }}>{e.title}</span>
                {meta(e) && <span className="entry-meta">{meta(e)}</span>}
              </span>
              <span className="entry-meta num">{showDay ? shortDay(e.day) : timeLabel(e.startAt)}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
