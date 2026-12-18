import { getMeta, setMeta, type InteractionKind, type OneLifeDB } from '../db/schema'
import { addFun, addHobby, addSaving, addSocial, addWorkout, recordObservation } from './entries'
import { METRICS } from './metrics'

/**
 * Shortcut links: #/log/<kind>?params. Used both when a link opens the app directly and when a
 * Shortcut hands a link over through the clipboard ("Save from Shortcut").
 */

export type LogCommand =
  | { kind: 'workout'; type: string; minutes: number; effort?: number; notes?: string }
  | { kind: 'saw'; names: string[]; how: InteractionKind; notes?: string }
  | { kind: 'fun'; title: string; rating?: number; funKind?: string; notes?: string }
  | { kind: 'hobby'; name: string; minutes: number; notes?: string }
  | { kind: 'saved'; amount: number; label?: string; notes?: string }
  | { kind: 'obs'; metricKey: string; value: number }

export type ParseResult = { ok: true; command: LogCommand; ref?: string } | { ok: false; error: string }

const int = (v: string | null, min: number, max: number) => {
  if (v === null || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : NaN
}
const text = (v: string | null, max = 500) => (v ?? '').trim().slice(0, max) || undefined
const HOW: Record<string, InteractionKind> = { in_person: 'in_person', person: 'in_person', saw: 'in_person', call: 'call', text: 'text', other: 'other' }

export function parseLog(kind: string, p: URLSearchParams): ParseResult {
  const ref = text(p.get('ref'), 100)
  const bad = (error: string): ParseResult => ({ ok: false, error })
  switch (kind) {
    case 'workout': {
      const minutes = int(p.get('min'), 1, 600)
      const effort = int(p.get('effort'), 1, 5)
      if (minutes === undefined || Number.isNaN(minutes)) return bad('A workout needs minutes between 1 and 600.')
      if (Number.isNaN(effort)) return bad('Effort must be 1 to 5.')
      return { ok: true, ref, command: { kind, type: text(p.get('type'), 40) ?? 'Workout', minutes, effort, notes: text(p.get('note')) } }
    }
    case 'saw': {
      const names = (p.get('name') ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10)
      if (names.length === 0) return bad('Who did you see? Add name=…')
      const how = HOW[(p.get('kind') ?? 'in_person').toLowerCase()]
      if (!how) return bad('kind must be in_person, call, text or other.')
      return { ok: true, ref, command: { kind, names, how, notes: text(p.get('note')) } }
    }
    case 'fun': {
      const rating = int(p.get('rating'), 1, 5)
      if (Number.isNaN(rating)) return bad('Rating must be 1 to 5.')
      return { ok: true, ref, command: { kind, title: text(p.get('title'), 120) ?? 'Something fun', rating, funKind: text(p.get('kind'), 30), notes: text(p.get('note')) } }
    }
    case 'hobby': {
      const minutes = int(p.get('min'), 1, 1440)
      const name = text(p.get('name'), 60)
      if (!name) return bad('Which hobby? Add name=…')
      if (minutes === undefined || Number.isNaN(minutes)) return bad('A hobby session needs minutes.')
      return { ok: true, ref, command: { kind, name, minutes, notes: text(p.get('note')) } }
    }
    case 'saved': {
      const amount = Number(p.get('amount'))
      if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return bad('Add an amount, like amount=50.')
      return { ok: true, ref, command: { kind, amount, label: text(p.get('label'), 60), notes: text(p.get('note')) } }
    }
    case 'obs': {
      const metricKey = p.get('metric') ?? ''
      const value = Number(p.get('value'))
      if (!METRICS[metricKey] || ['workouts', 'workout_minutes', 'money_saved', 'people_seen', 'social_events', 'fun_events', 'hobby_minutes'].includes(metricKey))
        return bad('Unknown measurement.')
      if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return bad('The value must be a number.')
      return { ok: true, ref, command: { kind, metricKey, value } }
    }
    default:
      return bad(`Unknown log type "${kind}".`)
  }
}

/** Accept a full URL, a hash, or "log/…" text (from the clipboard). */
export function parseLogText(raw: string): ParseResult {
  const s = raw.trim()
  const m = s.match(/(?:#\/)?log\/([a-z]+)(?:\?(.*))?$/i)
  if (!m) return { ok: false, error: "That isn't a OneLife log link." }
  return parseLog(m[1].toLowerCase(), new URLSearchParams(m[2] ?? ''))
}

const SEEN = 'links.seenRefs'

export interface ApplyResult {
  duplicate: boolean
  summary: string
  eventId?: string
}

export async function applyLog(db: OneLifeDB, r: Extract<ParseResult, { ok: true }>): Promise<ApplyResult> {
  if (r.ref) {
    const seen = await getMeta<string[]>(db, SEEN, [])
    if (seen.includes(r.ref)) return { duplicate: true, summary: 'Already logged.' }
    await setMeta(db, SEEN, [...seen, r.ref].slice(-500))
  }
  const sourceRef = r.ref ? `link:${r.ref}` : undefined
  const c = r.command
  switch (c.kind) {
    case 'workout': {
      const e = await addWorkout(db, { type: c.type, minutes: c.minutes, effort: c.effort, notes: c.notes, sourceRef })
      return { duplicate: false, summary: `Logged ${c.type.toLowerCase()}, ${c.minutes} min`, eventId: e.id }
    }
    case 'saw': {
      const e = await addSocial(db, { names: c.names, kind: c.how, notes: c.notes, sourceRef })
      return { duplicate: false, summary: e.title, eventId: e.id }
    }
    case 'fun': {
      const e = await addFun(db, { title: c.title, rating: c.rating, kind: c.funKind, notes: c.notes, sourceRef })
      return { duplicate: false, summary: `Logged “${c.title}”`, eventId: e.id }
    }
    case 'hobby': {
      const e = await addHobby(db, { name: c.name, minutes: c.minutes, notes: c.notes, sourceRef })
      return { duplicate: false, summary: `Logged ${c.name}, ${c.minutes} min`, eventId: e.id }
    }
    case 'saved': {
      const e = await addSaving(db, { amount: c.amount, label: c.label, notes: c.notes, sourceRef })
      return { duplicate: false, summary: `Saved $${c.amount.toLocaleString('en-US')}`, eventId: e.id }
    }
    case 'obs': {
      await recordObservation(db, { metricKey: c.metricKey, value: c.value, source: 'shortcut', sourceRef: r.ref })
      return { duplicate: false, summary: `Logged ${METRICS[c.metricKey].name.toLowerCase()}` }
    }
  }
}
