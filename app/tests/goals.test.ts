import { describe, expect, it } from 'vitest'
import { evaluate, goalHistory, goalProgress, periodBounds, dueCelebrations, markCelebrated } from '../src/domain/goals'
import { aggregate, formatValue, getMetric } from '../src/domain/metrics'
import { addWorkout, recordObservation, setDailyValue, addSaving, addSocial } from '../src/domain/entries'
import { newId, setMeta, type GoalRow } from '../src/db/schema'
import { at, freshDb } from './helpers'

const goal = (g: Partial<GoalRow>): GoalRow => ({
  id: newId(), area: 'health', title: 't', metricKey: 'workouts', target: 4, direction: 'at_least',
  period: 'week', startDay: '2026-01-01', status: 'active', createdAt: '', ...g,
})

describe('periods', () => {
  it('Monday weeks', () => {
    // 2026-12-17 is a Thursday
    expect(periodBounds('week', '2026-12-17')).toEqual({ start: '2026-12-14', end: '2026-12-20', length: 7, dayIndex: 4 })
    expect(periodBounds('week', '2026-12-14').dayIndex).toBe(1)
    expect(periodBounds('week', '2026-12-20').dayIndex).toBe(7)
  })
  it('Sunday weeks', () => {
    expect(periodBounds('week', '2026-12-17', 'sunday')).toMatchObject({ start: '2026-12-13', end: '2026-12-19', dayIndex: 5 })
  })
  it('months, including February and year ends', () => {
    expect(periodBounds('month', '2026-02-10')).toEqual({ start: '2026-02-01', end: '2026-02-28', length: 28, dayIndex: 10 })
    expect(periodBounds('month', '2028-02-29')).toMatchObject({ end: '2028-02-29', length: 29 })
    expect(periodBounds('week', '2027-01-01')).toMatchObject({ start: '2026-12-28', end: '2027-01-03' })
  })
})

describe('aggregation', () => {
  const daily = new Map([['2026-12-14', 2], ['2026-12-15', 4], ['2026-12-17', 3]])
  it('sums, averages and takes the last value', () => {
    expect(aggregate('sum', daily, '2026-12-14', '2026-12-20')).toBe(9)
    expect(aggregate('count', daily, '2026-12-14', '2026-12-15')).toBe(6)
    expect(aggregate('avg', daily, '2026-12-14', '2026-12-20')).toBe(3)
    expect(aggregate('last', daily, '2026-12-14', '2026-12-20')).toBe(3)
    expect(aggregate('avg', daily, '2026-12-01', '2026-12-02')).toBeNull()
    expect(aggregate('sum', daily, '2026-12-01', '2026-12-02')).toBe(0)
  })
  it('formats with nouns and units', () => {
    expect(formatValue(getMetric('workouts'), 1)).toBe('1 workout')
    expect(formatValue(getMetric('workouts'), 3)).toBe('3 workouts')
    expect(formatValue(getMetric('hobby_minutes'), 90)).toBe('90 min')
    expect(formatValue(getMetric('sleep_quality'), 3.456)).toBe('3.5/5')
    expect(formatValue(getMetric('money_saved'), 250)).toBe('$250')
  })
})

describe('goal evaluation', () => {
  const thu = periodBounds('week', '2026-12-17')
  it('at least: on pace, behind, met', () => {
    expect(evaluate(goal({}), 2, thu)).toMatchObject({ state: 'on_pace', headline: '2 of 4 workouts', detail: 'day 4 of 7 · on pace' })
    expect(evaluate(goal({}), 1, thu)).toMatchObject({ state: 'behind', detail: 'day 4 of 7 · 3 to go' })
    expect(evaluate(goal({}), 4, thu)).toMatchObject({ state: 'met', fraction: 1 })
  })
  it('at most: within and over, never scolding', () => {
    const g = goal({ metricKey: 'drinks', direction: 'at_most', target: 6 })
    expect(evaluate(g, 3, thu)).toMatchObject({ state: 'within', headline: '3 of max 6 drinks' })
    expect(evaluate(g, 8, thu).detail).toMatch(/no big deal/)
  })
  it('averages and ranges', () => {
    const g = goal({ metricKey: 'sleep_quality', target: 4 })
    expect(evaluate(g, 3.5, thu)).toMatchObject({ state: 'behind', headline: '3.5/5 · target 4/5' })
    expect(evaluate(g, null, thu).state).toBe('no_data')
    const r = goal({ metricKey: 'sleep_quality', direction: 'range', target: 3, targetMax: 4 })
    expect(evaluate(r, 3.5, thu).state).toBe('within')
  })
})

describe('progress from real entries', () => {
  it('counts workouts in the current week by local day', async () => {
    const db = await freshDb()
    await addWorkout(db, { type: 'Run', minutes: 30, at: at('2026-12-14', 7) })
    await addWorkout(db, { type: 'Lift', minutes: 45, at: at('2026-12-16', 18) })
    // 11:30 pm Sunday Chicago = Monday UTC; must count in the PREVIOUS week
    await addWorkout(db, { type: 'Walk', minutes: 20, at: '2026-12-14T05:30:00Z' })
    const p = await goalProgress(db, goal({}), '2026-12-17')
    expect(p.value).toBe(2)
    expect(p.state).toBe('on_pace')
    const mins = await goalProgress(db, goal({ metricKey: 'workout_minutes', target: 150 }), '2026-12-17')
    expect(mins.value).toBe(75)
  })

  it('honors the Sunday week-start setting', async () => {
    const db = await freshDb()
    await setMeta(db, 'settings.weekStart', 'sunday')
    await addWorkout(db, { type: 'Run', minutes: 30, at: at('2026-12-13') }) // Sunday
    expect((await goalProgress(db, goal({}), '2026-12-17')).value).toBe(1)
  })

  it('builds history and finds celebrations once', async () => {
    const db = await freshDb()
    const g = goal({ target: 2, startDay: '2026-11-01' })
    await db.goal.add(g)
    for (const d of ['2026-12-07', '2026-12-09', '2026-12-15', '2026-12-16']) await addWorkout(db, { type: 'Run', minutes: 30, at: at(d) })
    const h = await goalHistory(db, g, '2026-12-17', 3)
    expect(h.map((p) => [p.start, p.value, p.met])).toEqual([
      ['2026-11-30', 0, false], ['2026-12-07', 2, true], ['2026-12-14', 2, true],
    ])
    const due = await dueCelebrations(db, '2026-12-17')
    expect(due.map((d) => d.id)).toEqual([`${g.id}:2026-12-14`])
    await markCelebrated(db, due[0].id)
    expect(await dueCelebrations(db, '2026-12-17')).toEqual([])
  })

  it('limit goals celebrate the previous period only when there was data', async () => {
    const db = await freshDb()
    const g = goal({ metricKey: 'drinks', direction: 'at_most', target: 6, startDay: '2026-11-01' })
    await db.goal.add(g)
    expect(await dueCelebrations(db, '2026-12-17')).toEqual([])
    await recordObservation(db, { metricKey: 'drinks', value: 1, at: at('2026-12-10') })
    expect((await dueCelebrations(db, '2026-12-17')).map((d) => d.id)).toEqual([`${g.id}:2026-12-07`])
  })

  it('money and people metrics read savings and interactions', async () => {
    const db = await freshDb()
    await addSaving(db, { amount: 200, label: 'Trip fund', at: at('2026-12-01') })
    await addSaving(db, { amount: 50.5, at: at('2026-12-16') })
    await addSaving(db, { amount: 999, at: at('2026-11-30') }) // last month
    const saved = await goalProgress(db, goal({ area: 'money', metricKey: 'money_saved', target: 500, period: 'month' }), '2026-12-17')
    expect(saved.value).toBe(250.5)
    await addSocial(db, { names: ['Alex', 'Sam'], kind: 'in_person', at: at('2026-12-15') })
    await addSocial(db, { names: ['alex'], kind: 'call', at: at('2026-12-15', 20) })
    expect((await goalProgress(db, goal({ metricKey: 'people_seen', target: 2 }), '2026-12-17')).value).toBe(2)
    expect(await db.person.count()).toBe(2) // "alex" matched "Alex"
  })

  it('daily values replace instead of duplicating', async () => {
    const db = await freshDb()
    await setDailyValue(db, 'sleep_quality', '2026-12-17', 3)
    await setDailyValue(db, 'sleep_quality', '2026-12-17', 5)
    expect(await db.observation.count()).toBe(1)
    expect((await db.observation.toArray())[0].value).toBe(5)
  })
})
