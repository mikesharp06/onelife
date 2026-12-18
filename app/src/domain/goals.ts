import { getMeta, newId, type GoalPeriod, type GoalRow, type OneLifeDB } from '../db/schema'
import { addDays, daysInMonth, diffDays, shortDay, weekdayMon0 } from '../lib/time'
import { aggregate, formatValue, getMetric, METRIC_LIST, type DailyValues, type MetricDef } from './metrics'

export type WeekStart = 'monday' | 'sunday'
export const WEEK_START_META = 'settings.weekStart'

export const getWeekStart = (db: OneLifeDB) => getMeta<WeekStart>(db, WEEK_START_META, 'monday')

export interface PeriodBounds {
  start: string // inclusive local day
  end: string // inclusive local day
  length: number // days
  dayIndex: number // 1-based position of `day` in the period
}

export function periodBounds(period: GoalPeriod, day: string, weekStart: WeekStart = 'monday'): PeriodBounds {
  if (period === 'day') return { start: day, end: day, length: 1, dayIndex: 1 }
  if (period === 'week') {
    const offset = weekStart === 'monday' ? weekdayMon0(day) : (weekdayMon0(day) + 1) % 7
    const start = addDays(day, -offset)
    return { start, end: addDays(start, 6), length: 7, dayIndex: offset + 1 }
  }
  const start = `${day.slice(0, 8)}01`
  const length = daysInMonth(day)
  return { start, end: addDays(start, length - 1), length, dayIndex: diffDays(start, day) + 1 }
}

export type PaceState = 'met' | 'on_pace' | 'behind' | 'within' | 'over' | 'no_data'

export interface GoalProgress {
  goal: GoalRow
  bounds: PeriodBounds
  value: number | null
  /** 0–1 fill for the progress ruler */
  fraction: number
  state: PaceState
  /** e.g. "2 of 4 workouts" */
  headline: string
  /** e.g. "day 3 of 7 · on pace" */
  detail: string
}

const PERIOD_WORD: Record<GoalPeriod, string> = { day: 'today', week: 'this week', month: 'this month' }

/** Pure progress math, given the period's value. Exported for tests. */
export function evaluate(goal: GoalRow, value: number | null, bounds: PeriodBounds): Omit<GoalProgress, 'goal' | 'bounds' | 'value'> {
  const metric = getMetric(goal.metricKey)
  const fmt = (v: number | null) => formatValue(metric, v)
  const plain = (v: number) => formatValue(metric, v, false)
  const cumulative = metric.aggregation === 'sum' || metric.aggregation === 'count'
  const dayText = bounds.length > 1 ? `day ${bounds.dayIndex} of ${bounds.length}` : PERIOD_WORD[goal.period]

  if (value === null) {
    return { fraction: 0, state: 'no_data', headline: `No ${metric.name.toLowerCase()} yet`, detail: `${dayText} · target ${fmt(goal.target)}` }
  }

  if (goal.direction === 'at_least') {
    const fraction = Math.max(0, Math.min(1, goal.target > 0 ? value / goal.target : value >= 0 ? 1 : 0))
    const headline = cumulative ? `${plain(value)} of ${fmt(goal.target)}` : `${fmt(value)} · target ${fmt(goal.target)}`
    if (value >= goal.target) return { fraction, state: 'met', headline, detail: `${dayText} · done ${PERIOD_WORD[goal.period]}` }
    if (!cumulative) return { fraction, state: 'behind', headline, detail: dayText }
    const expected = (goal.target * bounds.dayIndex) / bounds.length
    const onPace = value >= Math.floor(expected)
    const left = goal.target - value
    return {
      fraction,
      state: onPace ? 'on_pace' : 'behind',
      headline,
      detail: `${dayText} · ${onPace ? 'on pace' : `${plain(left)} to go`}`,
    }
  }

  if (goal.direction === 'at_most') {
    const fraction = Math.max(0, Math.min(1, goal.target > 0 ? value / goal.target : value > 0 ? 1 : 0))
    const within = value <= goal.target
    return {
      fraction,
      state: within ? 'within' : 'over',
      headline: cumulative ? `${plain(value)} of max ${fmt(goal.target)}` : `${fmt(value)} · max ${fmt(goal.target)}`,
      detail: `${dayText} · ${within ? 'within your limit' : 'past your limit, no big deal'}`,
    }
  }

  const max = goal.targetMax ?? goal.target
  const within = value >= goal.target && value <= max
  return {
    fraction: max > 0 ? Math.max(0, Math.min(1, value / max)) : 0,
    state: within ? 'within' : 'behind',
    headline: `${fmt(value)} · aim ${plain(goal.target)}–${fmt(max)}`,
    detail: `${dayText} · ${within ? 'in range' : 'outside the range'}`,
  }
}

export async function goalProgress(db: OneLifeDB, goal: GoalRow, day: string): Promise<GoalProgress> {
  const bounds = periodBounds(goal.period, day, await getWeekStart(db))
  const metric = getMetric(goal.metricKey)
  const daily = await metric.daily(db, bounds.start, bounds.end)
  // Only count up to `day`, so pace isn't skewed by future-dated entries.
  const value = goalValue(metric, daily, bounds.start, day)
  return { goal, bounds, value, ...evaluate(goal, value, bounds) }
}

function goalValue(metric: MetricDef, daily: DailyValues, start: string, end: string) {
  if (metric.requiresData && ![...daily.keys()].some((day) => day >= start && day <= end)) return null
  return aggregate(metric.aggregation, daily, start, end)
}

export function isMet(goal: GoalRow, value: number | null): boolean {
  if (value === null) return false
  if (goal.direction === 'at_least') return value >= goal.target
  if (goal.direction === 'at_most') return value <= goal.target
  return value >= goal.target && value <= (goal.targetMax ?? goal.target)
}

export interface HistoryPoint {
  start: string
  label: string
  value: number | null
  met: boolean
}

/** The last `n` periods (oldest first), including the current one. */
export async function goalHistory(db: OneLifeDB, goal: GoalRow, day: string, n: number): Promise<HistoryPoint[]> {
  const weekStart = await getWeekStart(db)
  const metric = getMetric(goal.metricKey)
  const periods: PeriodBounds[] = []
  let cursor = day
  for (let i = 0; i < n; i++) {
    const b = periodBounds(goal.period, cursor, weekStart)
    periods.unshift(b)
    cursor = addDays(b.start, -1)
  }
  const daily = await metric.daily(db, periods[0].start, day)
  return periods.map((b) => {
    const value = goalValue(metric, daily, b.start, b.end < day ? b.end : day)
    const label = goal.period === 'month' ? new Date(`${b.start}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) : shortDay(b.start)
    return { start: b.start, label, value, met: isMet(goal, value) }
  })
}

/**
 * Goals that deserve a milestone moment now: "at least" goals met in the current period,
 * and limit/range goals that held for the whole previous period. Each plays once.
 */
export async function dueCelebrations(db: OneLifeDB, day: string): Promise<{ goal: GoalRow; id: string }[]> {
  const goals = await db.goal.where('status').equals('active').toArray()
  const weekStart = await getWeekStart(db)
  const out: { goal: GoalRow; id: string }[] = []
  for (const goal of goals) {
    const metric = getMetric(goal.metricKey)
    let b = periodBounds(goal.period, day, weekStart)
    if (goal.direction !== 'at_least') b = periodBounds(goal.period, addDays(b.start, -1), weekStart)
    if (b.start < goal.startDay) continue
    const daily = await metric.daily(db, b.start, b.end)
    const value = goalValue(metric, daily, b.start, b.end < day ? b.end : day)
    if (!isMet(goal, value)) continue
    // Limit goals with no logged data aren't a real milestone.
    if (goal.direction !== 'at_least' && daily.size === 0) continue
    const id = `${goal.id}:${b.start}`
    if (!(await db.celebration.get(id))) out.push({ goal, id })
  }
  return out
}

export function markCelebrated(db: OneLifeDB, id: string) {
  return db.celebration.put({ id, at: new Date().toISOString() })
}

export interface GoalTemplate {
  title: string
  area: GoalRow['area']
  metricKey: string
  direction: GoalRow['direction']
  target: number
  period: GoalPeriod
}

export const GOAL_TEMPLATES: GoalTemplate[] = [
  { title: 'Work out 4 times a week', area: 'health', metricKey: 'workouts', direction: 'at_least', target: 4, period: 'week' },
  { title: '150 workout minutes a week', area: 'health', metricKey: 'workout_minutes', direction: 'at_least', target: 150, period: 'week' },
  { title: 'See friends twice a week', area: 'fun', metricKey: 'people_seen', direction: 'at_least', target: 2, period: 'week' },
  { title: '4 fun things a month', area: 'fun', metricKey: 'fun_events', direction: 'at_least', target: 4, period: 'month' },
  { title: '3 hours of hobbies a week', area: 'fun', metricKey: 'hobby_minutes', direction: 'at_least', target: 180, period: 'week' },
  { title: 'At most 6 drinks a week', area: 'health', metricKey: 'drinks', direction: 'at_most', target: 6, period: 'week' },
  { title: 'Sleep quality 4 or better', area: 'health', metricKey: 'sleep_quality', direction: 'at_least', target: 4, period: 'week' },
  { title: 'Save $500 a month', area: 'money', metricKey: 'money_saved', direction: 'at_least', target: 500, period: 'month' },
  { title: 'Spend no more than $1,000 a month', area: 'money', metricKey: 'money_spent', direction: 'at_most', target: 1000, period: 'month' },
  { title: 'Keep $500 after spending each month', area: 'money', metricKey: 'bank_savings', direction: 'at_least', target: 500, period: 'month' },
  { title: 'Save $100 a week', area: 'money', metricKey: 'money_saved', direction: 'at_least', target: 100, period: 'week' },
]

/** Metrics a goal can be built on right now (future data sources hidden). */
export const GOAL_METRICS = METRIC_LIST.filter((m) => !m.future)

export function goalFromTemplate(t: GoalTemplate, today: string): GoalRow {
  return { id: newId(), ...t, startDay: today, status: 'active', createdAt: new Date().toISOString() }
}
