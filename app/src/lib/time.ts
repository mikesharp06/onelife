// All timestamps are stored as UTC ISO strings. "Days" are local days in America/Chicago.
export const HOME_TZ = 'America/Chicago'

export type LocalDay = string // 'YYYY-MM-DD'

function parts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const p: Record<string, number> = {}
  for (const { type, value } of fmt.formatToParts(date)) {
    if (type !== 'literal') p[type] = Number(value)
  }
  return p as {
    year: number
    month: number
    day: number
    hour: number
    minute: number
    second: number
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The local calendar day (in `timeZone`) that a UTC instant falls on. */
export function toLocalDay(instant: Date | string, timeZone = HOME_TZ): LocalDay {
  const p = parts(new Date(instant), timeZone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

/** Offset of `timeZone` from UTC at `instant`, in minutes (Chicago: -360 or -300). */
export function tzOffsetMinutes(instant: Date, timeZone = HOME_TZ): number {
  const p = parts(instant, timeZone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000)
}

/** UTC instant of local midnight at the start of `day`. */
function localMidnight(day: LocalDay, timeZone: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  const guess = new Date(Date.UTC(y, m - 1, d))
  // Two passes settle the offset even when midnight is near a DST change.
  let t = guess.getTime() - tzOffsetMinutes(guess, timeZone) * 60000
  t = guess.getTime() - tzOffsetMinutes(new Date(t), timeZone) * 60000
  return new Date(t)
}

/** [start, end) in UTC covering the local day. 23 or 25 hours long on DST change days. */
export function localDayBounds(day: LocalDay, timeZone = HOME_TZ): { start: Date; end: Date } {
  const [y, m, d] = day.split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + 1))
  const nextDay = `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`
  return { start: localMidnight(day, timeZone), end: localMidnight(nextDay, timeZone) }
}

export const nowIso = () => new Date().toISOString()

export function daysBetween(fromIso: string, to = new Date()): number {
  return Math.floor((to.getTime() - new Date(fromIso).getTime()) / 86_400_000)
}

/** Calendar arithmetic on local-day strings (no time zone involved). */
export function addDays(day: LocalDay, n: number): LocalDay {
  const [y, m, d] = day.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayMon0(day: LocalDay): number {
  const [y, m, d] = day.split('-').map(Number)
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
}

export function daysInMonth(day: LocalDay): number {
  const [y, m] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function addMonths(day: LocalDay, offset: number): LocalDay {
  const [year, month] = day.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1 + offset, 1))
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-01`
}

export function diffDays(a: LocalDay, b: LocalDay): number {
  const toUtc = (s: LocalDay) => {
    const [y, m, d] = s.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000)
}

export const today = () => toLocalDay(new Date())

/** Short label like "Dec 17" for a local day. */
export function shortDay(day: LocalDay): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

/** 'YYYY-MM-DDTHH:mm' in America/Chicago, for <input type="datetime-local">. */
export function toLocalInput(iso: string, timeZone = HOME_TZ): string {
  const p = parts(new Date(iso), timeZone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`
}

/** Inverse of toLocalInput. */
export function fromLocalInput(v: string, timeZone = HOME_TZ): string {
  const [day, hm] = v.split('T')
  const [h, m] = hm.split(':').map(Number)
  const start = localDayBounds(day, timeZone).start.getTime()
  const guess = new Date(start + (h * 60 + m) * 60_000)
  // Correct by the offset difference on DST-change days.
  const drift = tzOffsetMinutes(new Date(start), timeZone) - tzOffsetMinutes(guess, timeZone)
  return new Date(guess.getTime() + drift * 60_000).toISOString()
}

export function timeLabel(iso: string, timeZone = HOME_TZ): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone })
}
