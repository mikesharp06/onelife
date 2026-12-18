import { describe, expect, it } from 'vitest'
import { generate, seed } from '../src/dev/seed'
import { goalHistory } from '../src/domain/goals'
import { addDays } from '../src/lib/time'
import { freshDb } from './helpers'

describe('sample data', () => {
  it('is deterministic (ids aside)', () => {
    const strip = (d: ReturnType<typeof generate>) =>
      d.events.map((e) => [e.type, e.title, e.day, e.durationMin, e.rating, e.amount]).concat(d.observations.map((o) => [o.metricKey, o.day, o.value]))
    expect(strip(generate('2026-12-17'))).toEqual(strip(generate('2026-12-17')))
    expect(strip(generate('2026-12-17', 120, 1))).not.toEqual(strip(generate('2026-12-17', 120, 2)))
  })

  it('covers 120 days ending today with plausible rhythms', () => {
    const d = generate('2026-12-17')
    const days = [...new Set(d.observations.filter((o) => o.metricKey === 'sleep_quality').map((o) => o.day))].sort()
    expect(days[0] >= addDays('2026-12-17', -119)).toBe(true)
    expect(days.length).toBeGreaterThan(90) // most nights rated
    expect(days.length).toBeLessThan(120) // but not every night
    const workoutsPerWeek = d.events.filter((e) => e.type === 'workout').length / (120 / 7)
    expect(workoutsPerWeek).toBeGreaterThan(2)
    expect(workoutsPerWeek).toBeLessThan(5)
    const weekend = d.events.filter((e) => e.type === 'social' && ['Fri', 'Sat', 'Sun'].includes(new Date(`${e.day}T12:00:00Z`).toUTCString().slice(0, 3))).length
    expect(weekend / d.events.filter((e) => e.type === 'social').length).toBeGreaterThan(0.5)
    for (const o of d.observations.filter((x) => x.metricKey === 'sleep_quality')) expect(o.value >= 1 && o.value <= 5).toBe(true)
    const savings = d.events.filter((e) => e.type === 'saving')
    expect(savings.filter((e) => ['01', '15'].includes(e.day.slice(8))).length).toBeGreaterThanOrEqual(7) // paydays
    for (const e of savings) expect(e.amount! > 0).toBe(true)
  })

  it('loads into a database and drives goal history', async () => {
    const db = await freshDb()
    const res = await seed(db, '2026-12-17')
    expect(res.goals).toBe(4)
    const g = (await db.goal.toArray()).find((x) => x.metricKey === 'workouts')!
    const h = await goalHistory(db, g, '2026-12-17', 12)
    expect(h).toHaveLength(12)
    expect(h.some((p) => p.met)).toBe(true)
    expect(h.some((p) => !p.met)).toBe(true)
  })
})
