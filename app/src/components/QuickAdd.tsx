import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type EventRow, type EventType, type InteractionKind } from '../db/schema'
import {
  addFun, addHobby, addSaving, addSocial, addWorkout, deleteEvent, DEFAULT_SAVINGS, DEFAULT_WORKOUTS, FUN_KINDS,
  lastUsed, recentPeople, restore, suggestions, updateEvent,
} from '../domain/entries'
import { fromLocalInput, toLocalInput, today } from '../lib/time'
import { Sheet } from './Sheet'
import { Chips, MultiChips } from './Chips'
import { Marks } from './Marks'
import { PixelIcon } from './PixelIcon'
import { useToast } from './Toast'
import type { IconName } from '../pixel/icons'

export const QUICK_TYPES: { type: EventType; label: string; icon: IconName; accent: string; legacy?: boolean }[] = [
  { type: 'workout', label: 'Workout', icon: 'health', accent: 'var(--health)' },
  { type: 'saving', label: 'Saved money', icon: 'money', accent: 'var(--money)' },
  { type: 'social', label: 'Saw someone', icon: 'fun', accent: 'var(--fun)' },
  { type: 'fun', label: 'Did something fun', icon: 'sparkle', accent: 'var(--punk)' },
  { type: 'hobby', label: 'Hobby session', icon: 'today', accent: 'var(--fun)' },
  // Old notes can still be opened and edited, but there's no way to add new ones (decision 014).
  { type: 'note', label: 'Note', icon: 'review', accent: 'var(--ink-soft)', legacy: true },
]

type Open = { mode: 'pick' } | { mode: 'new'; type: EventType; returnFocusTo?: HTMLElement } | { mode: 'edit'; event: EventRow }

const Ctx = createContext<{ open: (type?: EventType, returnFocusTo?: HTMLElement) => void; edit: (e: EventRow) => void }>({ open: () => {}, edit: () => {} })
export const useQuickAdd = () => useContext(Ctx)

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Open | null>(null)
  const close = useCallback(() => setState(null), [])
  const open = useCallback((type?: EventType, returnFocusTo?: HTMLElement) => setState(type ? { mode: 'new', type, returnFocusTo } : { mode: 'pick' }), [])
  const edit = useCallback((event: EventRow) => setState({ mode: 'edit', event }), [])

  let sheet: ReactNode = null
  if (state?.mode === 'pick') {
    sheet = (
      <Sheet title="Add" onClose={close}>
        <div className="tile-grid">
          {QUICK_TYPES.filter((q) => !q.legacy).map((q) => (
            <button key={q.type} className="tile" style={{ '--tile-accent': q.accent } as React.CSSProperties} onClick={() => setState({ mode: 'new', type: q.type })}>
              <PixelIcon name={q.icon} size={22} className="tile-icon" />
              {q.label}
            </button>
          ))}
        </div>
      </Sheet>
    )
  } else if (state) {
    const type = state.mode === 'new' ? state.type : state.event.type
    const initial = state.mode === 'edit' ? state.event : undefined
    const label = QUICK_TYPES.find((q) => q.type === type)!.label
    sheet = (
      <Sheet title={initial ? `Edit ${label.toLowerCase()}` : label} onClose={close}
        returnFocusTo={state.mode === 'new' ? state.returnFocusTo : undefined}>
        <EntryForm type={type} initial={initial} onDone={close} />
      </Sheet>
    )
  }

  return (
    <Ctx.Provider value={{ open, edit }}>
      {children}
      {sheet}
    </Ctx.Provider>
  )
}

const KINDS: [InteractionKind, string][] = [['in_person', 'In person'], ['call', 'Call'], ['text', 'Text']]
const MINUTES = [15, 30, 45, 60, 90]

function EntryForm({ type, initial, onDone }: { type: EventType; initial?: EventRow; onDone: () => void }) {
  const toast = useToast()
  const day = today()
  const [title, setTitle] = useState(initial?.type === 'fun' || initial?.type === 'note' ? initial.title : '')
  const [subtype, setSubtype] = useState<string | null>(initial?.subtype ?? null)
  const [minutes, setMinutes] = useState<number>(initial?.durationMin ?? 30)
  const [amount, setAmount] = useState(initial?.amount !== undefined ? String(initial.amount) : '')
  const [effort, setEffort] = useState<number | null>(initial?.effort ?? null)
  const [rating, setRating] = useState<number | null>(initial?.rating ?? null)
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [names, setNames] = useState<string[]>([])
  const [kind, setKind] = useState<InteractionKind>((initial?.subtype as InteractionKind) ?? 'in_person')
  const [when, setWhen] = useState<string | null>(initial ? toLocalInput(initial.startAt) : null)
  const [showMore, setShowMore] = useState(!!initial?.notes)

  const workoutChips = useLiveQuery(() => suggestions(db, 'workout', day, DEFAULT_WORKOUTS), [day]) ?? DEFAULT_WORKOUTS
  const hobbyChips = useLiveQuery(() => suggestions(db, 'hobby', day), [day]) ?? []
  const savingChips = useLiveQuery(() => suggestions(db, 'saving', day, DEFAULT_SAVINGS), [day]) ?? DEFAULT_SAVINGS
  const people = useLiveQuery(() => recentPeople(db), []) ?? []

  // Smart defaults: last values used for this type.
  useEffect(() => {
    if (initial) return
    if (type === 'workout')
      lastUsed(db, 'workout', { type: 'Walk', minutes: 30, effort: 3 } as { type: string; minutes: number; effort?: number }).then((l) => {
        setSubtype(l.type)
        setMinutes(l.minutes)
        setEffort(l.effort ?? 3)
      })
    if (type === 'hobby')
      lastUsed<{ name?: string; minutes?: number }>(db, 'hobby', {}).then((l) => {
        if (l.name) setSubtype(l.name)
        if (l.minutes) setMinutes(l.minutes)
      })
    if (type === 'saving')
      lastUsed<{ label?: string }>(db, 'saving', {}).then((l) => setSubtype(l.label || 'Savings'))
    if (type === 'social') lastUsed(db, 'social', { kind: 'in_person' as InteractionKind }).then((l) => setKind(l.kind))
  }, [type, initial])

  const canSave =
    type === 'workout' ? !!subtype && minutes > 0
    : type === 'hobby' ? !!subtype && minutes > 0
    : type === 'social' ? !!initial || names.length > 0
    : type === 'note' ? title.trim().length > 0
    : type === 'saving' ? Number(amount) > 0 && Number.isFinite(Number(amount))
    : true

  const at = when ? fromLocalInput(when) : undefined

  const save = async () => {
    const n = notes.trim() || undefined
    if (initial) {
      const patch: Partial<EventRow> = { notes: n, ...(at ? { startAt: at } : {}) }
      if (type === 'workout') Object.assign(patch, { title: subtype!, subtype: subtype!, durationMin: minutes, effort: effort ?? undefined })
      if (type === 'hobby') Object.assign(patch, { title: subtype!, subtype: subtype!, durationMin: minutes })
      if (type === 'fun') Object.assign(patch, { title: title.trim() || 'Something fun', subtype: subtype ?? undefined, rating: rating ?? undefined })
      if (type === 'note') Object.assign(patch, { title: title.trim() })
      if (type === 'saving') Object.assign(patch, { title: subtype || 'Saved', subtype: subtype ?? undefined, amount: Math.round(Number(amount) * 100) / 100 })
      if (type === 'social') Object.assign(patch, { subtype: kind })
      await updateEvent(db, initial.id, patch)
      toast({ message: 'Updated' })
      return onDone()
    }
    let e: EventRow
    let message: string
    if (type === 'workout') {
      e = await addWorkout(db, { type: subtype!, minutes, effort: effort ?? undefined, notes: n, at })
      message = `Logged ${subtype!.toLowerCase()}, ${minutes} min`
    } else if (type === 'hobby') {
      e = await addHobby(db, { name: subtype!, minutes, notes: n, at })
      message = `Logged ${subtype}, ${minutes} min`
    } else if (type === 'social') {
      e = await addSocial(db, { names, kind, notes: n, at })
      message = e.title
    } else if (type === 'fun') {
      e = await addFun(db, { title, kind: subtype ?? undefined, rating: rating ?? undefined, notes: n, at })
      message = `Logged “${e.title}”`
    } else if (type === 'saving') {
      e = await addSaving(db, { amount: Number(amount), label: subtype ?? undefined, notes: n, at })
      message = `Saved $${Number(amount).toLocaleString('en-US')}`
    } else {
      return onDone() // notes can only be edited
    }
    toast({ message, action: { label: 'Undo', run: async () => void (await deleteEvent(db, e.id)) } })
    onDone()
  }

  const remove = async () => {
    if (!initial) return
    const removed = await deleteEvent(db, initial.id)
    toast({ message: 'Deleted', action: { label: 'Undo', run: () => restore(db, removed) } })
    onDone()
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (canSave) save() }}>
      {type === 'workout' && (
        <>
          <div className="field"><span className="pixel-label">Type</span>
            <Chips label="Workout type" options={workoutChips} value={subtype} onChange={setSubtype} allowNew /></div>
          <div className="field"><span className="pixel-label">Minutes</span>
            <Chips label="Minutes" options={[...new Set([...MINUTES, minutes])].sort((a, b) => a - b).map(String)} value={String(minutes)} onChange={(v) => setMinutes(Number(v))} allowNew newLabel="+ Other" /></div>
          <div className="field"><Marks label="Effort" value={effort} onChange={setEffort} color="var(--health)" /></div>
        </>
      )}

      {type === 'saving' && (
        <>
          <div className="field"><label className="pixel-label" htmlFor="qa-amount">Amount</label>
            <div className="row">
              <span className="big-num" aria-hidden="true">$</span>
              <input id="qa-amount" className="input" inputMode="decimal" autoFocus={!initial} value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="50" style={{ width: '8rem' }} />
            </div></div>
          <div className="field"><span className="pixel-label">For</span>
            <Chips label="Saved for" options={savingChips} value={subtype} onChange={setSubtype} allowNew /></div>
          <p className="small soft" style={{ margin: 0 }}>Money you set aside on purpose.</p>
        </>
      )}

      {type === 'hobby' && (
        <>
          <div className="field"><span className="pixel-label">Hobby</span>
            <Chips label="Hobby" options={hobbyChips} value={subtype} onChange={setSubtype} allowNew newLabel={hobbyChips.length ? '+ New' : '+ Name your hobby'} /></div>
          <div className="field"><span className="pixel-label">Minutes</span>
            <Chips label="Minutes" options={[...new Set([...MINUTES, minutes])].sort((a, b) => a - b).map(String)} value={String(minutes)} onChange={(v) => setMinutes(Number(v))} allowNew newLabel="+ Other" /></div>
        </>
      )}

      {type === 'social' && (
        <>
          {initial ? (
            <p style={{ fontWeight: 600 }}>{initial.title}</p>
          ) : (
            <div className="field"><span className="pixel-label">Who</span>
              <MultiChips label="People" options={people.map((p) => p.name)} values={names} onChange={setNames} /></div>
          )}
          <div className="field"><span className="pixel-label">How</span>
            <Chips label="How" options={KINDS.map(([, l]) => l)} value={KINDS.find(([k]) => k === kind)![1]} onChange={(l) => setKind(KINDS.find(([, x]) => x === l)![0])} /></div>
        </>
      )}

      {type === 'fun' && (
        <>
          <div className="field"><span className="pixel-label">What</span>
            <input className="input wide" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Trivia night, a new trail…" aria-label="What did you do" /></div>
          <div className="field"><span className="pixel-label">Kind</span>
            <Chips label="Kind" options={FUN_KINDS} value={subtype} onChange={setSubtype} /></div>
          <div className="field"><Marks label="Rating" value={rating} onChange={setRating} color="var(--fun)" /></div>
        </>
      )}

      {type === 'note' && (
        <div className="field">
          <textarea className="textarea" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Anything worth remembering" aria-label="Note" rows={4} />
        </div>
      )}

      {type !== 'note' && (showMore ? (
        <div className="field"><span className="pixel-label">Note</span>
          <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Note" /></div>
      ) : null)}

      {when !== null && (
        <div className="field"><span className="pixel-label">When</span>
          <input type="datetime-local" className="input wide" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="When" /></div>
      )}

      <div className="row" style={{ gap: 'var(--space-3)', marginTop: 'var(--space-3)' }}>
        {type !== 'note' && !showMore && <button type="button" className="btn quiet small" onClick={() => setShowMore(true)}>+ Note</button>}
        {when === null && <button type="button" className="btn quiet small" onClick={() => setWhen(toLocalInput(new Date().toISOString()))}>Earlier?</button>}
      </div>

      <div className="btn-row" style={{ marginTop: 'var(--space-5)' }}>
        <button type="submit" className="btn primary" disabled={!canSave} style={{ flex: 1 }}>{initial ? 'Save changes' : 'Save'}</button>
        {initial && <button type="button" className="btn danger" onClick={remove}>Delete</button>}
      </div>
    </form>
  )
}
