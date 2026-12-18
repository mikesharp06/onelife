import {
  getMeta,
  newId,
  setMeta,
  type CheckInRow,
  type EventRow,
  type InteractionKind,
  type InteractionRow,
  type ObservationRow,
  type OneLifeDB,
  type PersonRow,
} from '../db/schema'
import { addDays, toLocalDay } from '../lib/time'

/**
 * Every way of creating, changing or removing an entry. UI, Shortcut links and the sample-data
 * generator all go through here, so day bucketing and dedupe rules live in one place.
 */

const nowIso = () => new Date().toISOString()

interface Common {
  at?: string // UTC ISO; defaults to now
  notes?: string
  sourceRef?: string // from a Shortcut link; makes the call idempotent
}

async function existingByRef(db: OneLifeDB, sourceRef?: string) {
  return sourceRef ? db.event.where('sourceRef').equals(sourceRef).first() : undefined
}

async function addEvent(db: OneLifeDB, e: Omit<EventRow, 'id' | 'day' | 'createdAt' | 'startAt'> & { at?: string }) {
  const existing = await existingByRef(db, e.sourceRef)
  if (existing) return existing
  const startAt = e.at ?? nowIso()
  const { at: _at, ...rest } = e
  const row: EventRow = { ...rest, id: newId(), startAt, day: toLocalDay(startAt), createdAt: nowIso() }
  await db.event.add(row)
  return row
}

// ---------- Check-in ----------
export function saveCheckIn(db: OneLifeDB, day: string, patch: Partial<Omit<CheckInRow, 'day'>>) {
  // A transaction serializes rapid taps so one field can't overwrite another.
  return db.transaction('rw', db.checkIn, async () => {
    const prev = await db.checkIn.get(day)
    const row: CheckInRow = { ...prev, ...patch, day, updatedAt: nowIso() }
    await db.checkIn.put(row)
    return row
  })
}

// ---------- Quick-adds ----------
export async function addWorkout(db: OneLifeDB, w: Common & { type: string; minutes: number; effort?: number }) {
  const row = await addEvent(db, {
    type: 'workout',
    title: w.type,
    subtype: w.type,
    durationMin: w.minutes,
    effort: w.effort,
    notes: w.notes,
    sourceRef: w.sourceRef,
    at: w.at,
  })
  await setMeta(db, 'lastUsed.workout', { type: w.type, minutes: w.minutes, effort: w.effort })
  return row
}

export async function findOrCreatePerson(db: OneLifeDB, name: string): Promise<PersonRow> {
  const clean = name.trim()
  const all = await db.person.toArray()
  const found = all.find((p) => p.name.toLowerCase() === clean.toLowerCase())
  if (found) return found
  const row: PersonRow = { id: newId(), name: clean, createdAt: nowIso() }
  await db.person.add(row)
  return row
}

export async function addSocial(db: OneLifeDB, s: Common & { names: string[]; kind: InteractionKind }) {
  const existing = await existingByRef(db, s.sourceRef)
  if (existing) return existing
  const people = []
  for (const n of s.names.filter((x) => x.trim())) people.push(await findOrCreatePerson(db, n))
  const kindWord = { in_person: 'Saw', call: 'Called', text: 'Texted', other: 'Caught up with' }[s.kind]
  const event = await addEvent(db, {
    type: 'social',
    title: `${kindWord} ${people.map((p) => p.name).join(', ')}`,
    subtype: s.kind,
    personIds: people.map((p) => p.id),
    notes: s.notes,
    sourceRef: s.sourceRef,
    at: s.at,
  })
  const interactions: InteractionRow[] = people.map((p) => ({
    id: newId(),
    personId: p.id,
    eventId: event.id,
    day: event.day,
    kind: s.kind,
    note: s.notes,
  }))
  await db.interaction.bulkAdd(interactions)
  await setMeta(db, 'lastUsed.social', { kind: s.kind })
  return event
}

export async function addFun(db: OneLifeDB, f: Common & { title: string; kind?: string; rating?: number; place?: string }) {
  return addEvent(db, {
    type: 'fun',
    title: f.title.trim() || 'Something fun',
    subtype: f.kind,
    rating: f.rating,
    place: f.place,
    notes: f.notes,
    sourceRef: f.sourceRef,
    at: f.at,
  })
}

export async function addHobby(db: OneLifeDB, h: Common & { name: string; minutes: number }) {
  const row = await addEvent(db, {
    type: 'hobby',
    title: h.name,
    subtype: h.name,
    durationMin: h.minutes,
    notes: h.notes,
    sourceRef: h.sourceRef,
    at: h.at,
  })
  await setMeta(db, 'lastUsed.hobby', { name: h.name, minutes: h.minutes })
  return row
}

export async function addNote(db: OneLifeDB, n: Common & { text: string }) {
  return addEvent(db, { type: 'note', title: n.text.trim(), sourceRef: n.sourceRef, at: n.at })
}

// ---------- Health observations ----------
/**
 * Record a measurement. Re-recording the same (metric, source, sourceRef) replaces the old value,
 * so imports and Shortcut links are idempotent.
 */
export async function recordObservation(
  db: OneLifeDB,
  o: { metricKey: string; value: number; at?: string; source?: string; sourceRef?: string },
) {
  const observedAt = o.at ?? nowIso()
  const source = o.source ?? 'manual'
  const sourceRef = o.sourceRef ?? newId()
  const existing = await db.observation
    .where('[metricKey+source+sourceRef]')
    .equals([o.metricKey, source, sourceRef])
    .first()
  const row: ObservationRow = {
    id: existing?.id ?? newId(),
    metricKey: o.metricKey,
    value: o.value,
    observedAt,
    day: toLocalDay(observedAt),
    source,
    sourceRef,
  }
  await db.observation.put(row)
  return row
}

/** One value per day (sleep quality, weight): keyed by the day so it's replaced, not duplicated. */
export const setDailyValue = (db: OneLifeDB, metricKey: string, day: string, value: number) =>
  recordObservation(db, { metricKey, value, source: 'manual', sourceRef: `day:${day}` })

export async function removeLastObservation(db: OneLifeDB, metricKey: string, day: string) {
  const rows = await db.observation.where('day').equals(day).filter((o) => o.metricKey === metricKey).toArray()
  rows.sort((a, b) => a.observedAt.localeCompare(b.observedAt))
  const last = rows.at(-1)
  if (last) await db.observation.delete(last.id)
  return last
}

// ---------- Delete with undo ----------
export interface Removed {
  events: EventRow[]
  interactions: InteractionRow[]
}

export async function deleteEvent(db: OneLifeDB, id: string): Promise<Removed> {
  const event = await db.event.get(id)
  const interactions = await db.interaction.where('eventId').equals(id).toArray()
  await db.transaction('rw', db.event, db.interaction, async () => {
    await db.event.delete(id)
    await db.interaction.bulkDelete(interactions.map((i) => i.id))
  })
  return { events: event ? [event] : [], interactions }
}

export async function restore(db: OneLifeDB, removed: Removed) {
  await db.transaction('rw', db.event, db.interaction, async () => {
    await db.event.bulkPut(removed.events)
    await db.interaction.bulkPut(removed.interactions)
  })
}

export async function updateEvent(db: OneLifeDB, id: string, patch: Partial<EventRow>) {
  const next = { ...patch }
  if (patch.startAt) next.day = toLocalDay(patch.startAt)
  await db.event.update(id, next)
  if (next.day) {
    const ints = await db.interaction.where('eventId').equals(id).toArray()
    await db.interaction.bulkPut(ints.map((i) => ({ ...i, day: next.day! })))
  }
}

// ---------- Smart defaults ----------
export const DEFAULT_WORKOUTS = ['Walk', 'Run', 'Lift', 'Yoga', 'Bike']
export const FUN_KINDS = ['Experience', 'Outing', 'Trip', 'Rest']

/** Chip suggestions: what you've used most in the last 60 days, then the defaults. */
export async function suggestions(db: OneLifeDB, type: 'workout' | 'hobby', day: string, defaults: string[] = []) {
  const recent = await db.event.where('day').between(addDays(day, -60), day, true, true).filter((e) => e.type === type).toArray()
  const freq = new Map<string, number>()
  for (const e of recent) if (e.subtype) freq.set(e.subtype, (freq.get(e.subtype) ?? 0) + 1)
  const used = [...freq].sort((a, b) => b[1] - a[1]).map(([s]) => s)
  return [...new Set([...used, ...defaults])].slice(0, 8)
}

export async function recentPeople(db: OneLifeDB, limit = 8): Promise<PersonRow[]> {
  const ints = await db.interaction.orderBy('day').reverse().limit(200).toArray()
  const ids = [...new Set(ints.map((i) => i.personId))].slice(0, limit)
  const people = await db.person.bulkGet(ids)
  return people.filter((p): p is PersonRow => !!p)
}

export const lastUsed = <T>(db: OneLifeDB, kind: string, fallback: T) => getMeta<T>(db, `lastUsed.${kind}`, fallback)
