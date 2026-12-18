import type { Area, OneLifeDB } from '../db/schema'
import { moneyGoalDays } from './money'

export type Aggregation = 'sum' | 'avg' | 'count' | 'last'
export type DailyValues = Map<string, number> // local day → value

export interface MetricDef {
  key: string
  name: string
  unit: string // shown after numbers, e.g. 'min'; '' for plain counts
  noun?: [string, string] // singular/plural for counts, e.g. ['workout', 'workouts']
  area: Area
  aggregation: Aggregation
  decimals: number
  /** Not yet fed by any source (Phase 2 data). Hidden from goal templates. */
  future?: boolean
  requiresData?: boolean
  daily: (db: OneLifeDB, from: string, to: string) => Promise<DailyValues>
}

function bump(m: DailyValues, day: string, by: number) {
  m.set(day, (m.get(day) ?? 0) + by)
}

const eventsOfType = (type: string, field?: 'durationMin' | 'amount') =>
  async (db: OneLifeDB, from: string, to: string) => {
    const m: DailyValues = new Map()
    const rows = await db.event.where('day').between(from, to, true, true).filter((e) => e.type === type).toArray()
    for (const e of rows) bump(m, e.day, field ? (e[field] ?? 0) : 1)
    return m
  }

const observations = (metricKey: string, mode: 'sum' | 'last' | 'avg') =>
  async (db: OneLifeDB, from: string, to: string) => {
    const rows = await db.observation
      .where('day')
      .between(from, to, true, true)
      .filter((o) => o.metricKey === metricKey)
      .toArray()
    rows.sort((a, b) => a.observedAt.localeCompare(b.observedAt))
    const m: DailyValues = new Map()
    const counts = new Map<string, number>()
    for (const o of rows) {
      if (mode === 'sum') bump(m, o.day, o.value)
      else if (mode === 'last') m.set(o.day, o.value)
      else {
        const n = (counts.get(o.day) ?? 0) + 1
        counts.set(o.day, n)
        m.set(o.day, ((m.get(o.day) ?? 0) * (n - 1) + o.value) / n)
      }
    }
    return m
  }

async function peopleSeen(db: OneLifeDB, from: string, to: string) {
  const byDay = new Map<string, Set<string>>()
  for (const i of await db.interaction.where('day').between(from, to, true, true).toArray()) {
    if (!byDay.has(i.day)) byDay.set(i.day, new Set())
    byDay.get(i.day)!.add(i.personId)
  }
  return new Map([...byDay].map(([d, s]) => [d, s.size]))
}

const defs: MetricDef[] = [
  { key: 'workouts', name: 'Workouts', unit: '', noun: ['workout', 'workouts'], area: 'health', aggregation: 'count', decimals: 0, daily: eventsOfType('workout') },
  { key: 'workout_minutes', name: 'Workout minutes', unit: 'min', area: 'health', aggregation: 'sum', decimals: 0, daily: eventsOfType('workout', 'durationMin') },
  { key: 'sleep_quality', name: 'Sleep quality', unit: '/5', area: 'health', aggregation: 'avg', decimals: 1, daily: observations('sleep_quality', 'last') },
  { key: 'weight', name: 'Weight', unit: 'lb', area: 'health', aggregation: 'last', decimals: 1, daily: observations('weight', 'last') },
  { key: 'drinks', name: 'Drinks', unit: '', noun: ['drink', 'drinks'], area: 'health', aggregation: 'sum', decimals: 0, daily: observations('drinks', 'sum') },
  { key: 'steps', name: 'Steps', unit: '', noun: ['step', 'steps'], area: 'health', aggregation: 'avg', decimals: 0, future: true, daily: observations('steps', 'sum') },
  { key: 'sleep_hours', name: 'Sleep', unit: 'h', area: 'health', aggregation: 'avg', decimals: 1, future: true, daily: observations('sleep_hours', 'sum') },
  { key: 'money_saved', name: 'Money saved', unit: '$', area: 'money', aggregation: 'sum', decimals: 0, daily: eventsOfType('saving', 'amount') },
  { key: 'money_spent', name: 'Bank spending', unit: '$', area: 'money', aggregation: 'sum', decimals: 2, requiresData: true,
    daily: (db, from, to) => moneyGoalDays(db, from, to, 'spend') },
  { key: 'bank_savings', name: 'Estimated bank savings', unit: '$', area: 'money', aggregation: 'sum', decimals: 2, requiresData: true,
    daily: (db, from, to) => moneyGoalDays(db, from, to, 'savings') },
  { key: 'people_seen', name: 'Times with people', unit: '', noun: ['time with people', 'times with people'], area: 'fun', aggregation: 'sum', decimals: 0, daily: peopleSeen },
  { key: 'social_events', name: 'Social plans', unit: '', noun: ['plan', 'plans'], area: 'fun', aggregation: 'count', decimals: 0, daily: eventsOfType('social') },
  { key: 'fun_events', name: 'Fun things', unit: '', noun: ['fun thing', 'fun things'], area: 'fun', aggregation: 'count', decimals: 0, daily: eventsOfType('fun') },
  { key: 'hobby_minutes', name: 'Hobby time', unit: 'min', area: 'fun', aggregation: 'sum', decimals: 0, daily: eventsOfType('hobby', 'durationMin') },
]

export const METRICS: Record<string, MetricDef> = Object.fromEntries(defs.map((d) => [d.key, d]))
export const METRIC_LIST = defs

export function getMetric(key: string): MetricDef {
  const m = METRICS[key]
  if (!m) throw new Error(`Unknown metric ${key}`)
  return m
}

/** Combine daily values over a period. Returns null when there's no data for avg/last. */
export function aggregate(agg: Aggregation, daily: DailyValues, from: string, to: string): number | null {
  const vals = [...daily].filter(([d]) => d >= from && d <= to).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v)
  if (agg === 'sum' || agg === 'count') return vals.reduce((a, b) => a + b, 0)
  if (vals.length === 0) return null
  if (agg === 'avg') return vals.reduce((a, b) => a + b, 0) / vals.length
  return vals[vals.length - 1]
}

export function formatValue(metric: MetricDef, v: number | null, withUnit = true): string {
  if (v === null) return '—'
  if (metric.unit === '$') return v.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: metric.decimals,
    minimumFractionDigits: Number.isInteger(v) ? 0 : metric.decimals,
  })
  const n = v.toLocaleString('en-US', { maximumFractionDigits: metric.decimals, minimumFractionDigits: 0 })
  if (!withUnit) return n
  if (metric.noun) return `${n} ${v === 1 ? metric.noun[0] : metric.noun[1]}`
  if (metric.unit.startsWith('/')) return `${n}${metric.unit}`
  return metric.unit ? `${n} ${metric.unit}` : n
}
