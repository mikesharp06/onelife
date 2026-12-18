import {
  newId,
  type CheckInRow,
  type EventRow,
  type GoalRow,
  type InteractionRow,
  type ObservationRow,
  type OneLifeDB,
  type PersonRow,
} from '../db/schema'
import { addDays, localDayBounds, weekdayMon0 } from '../lib/time'

/**
 * Deterministic sample data: `days` days ending on `endDay`, with believable weekly rhythms.
 * Only for sample-data mode (a separate database) and tests. All names are made up.
 */

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FRIENDS = ['Alex', 'Sam', 'Jordan', 'Priya', 'Mateo', 'Riley', 'Casey', 'Noor']
const WORKOUTS: [string, number][] = [['Walk', 3], ['Run', 3], ['Lift', 3], ['Yoga', 1], ['Bike', 1]]
const HOBBIES = ['Guitar', 'Drawing', 'Reading', 'Coding']
const FUN: [string, string][] = [
  ['Trivia night', 'Outing'], ['Farmers market', 'Outing'], ['Live music', 'Experience'],
  ['New ramen place', 'Experience'], ['Lake walk', 'Rest'], ['Movie night', 'Rest'],
  ['Day trip to the bluffs', 'Trip'], ['Climbing gym', 'Experience'], ['Board games', 'Outing'],
]
const NOTES = ['Felt strong today.', 'Slow start, good finish.', 'Need more water.', 'Great conversation.', 'Tired but glad I went.']

//                Mon   Tue   Wed   Thu   Fri   Sat   Sun
const P_WORKOUT = [0.55, 0.45, 0.55, 0.4, 0.25, 0.6, 0.45]
const P_SOCIAL = [0.1, 0.12, 0.15, 0.15, 0.5, 0.55, 0.3]
const P_FUN = [0.04, 0.04, 0.05, 0.06, 0.2, 0.38, 0.25]

export interface SeedResult {
  events: number
  checkIns: number
  observations: number
  goals: number
}

export function generate(endDay: string, days = 120, seed = 42) {
  const rand = mulberry32(seed)
  const chance = (p: number) => rand() < p
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]
  const weighted = (xs: [string, number][]) => {
    const total = xs.reduce((a, [, w]) => a + w, 0)
    let r = rand() * total
    for (const [x, w] of xs) if ((r -= w) < 0) return x
    return xs[0][0]
  }
  const clamp = (v: number) => Math.max(1, Math.min(5, Math.round(v)))
  const at = (day: string, hour: number) => new Date(localDayBounds(day).start.getTime() + hour * 3_600_000).toISOString()
  const created = new Date().toISOString()

  const people: PersonRow[] = FRIENDS.map((name) => ({ id: newId(), name, createdAt: created }))
  const events: EventRow[] = []
  const interactions: InteractionRow[] = []
  const checkIns: CheckInRow[] = []
  const observations: ObservationRow[] = []
  const obs = (metricKey: string, value: number, day: string, hour: number, source = 'sample') =>
    observations.push({ id: newId(), metricKey, value, observedAt: at(day, hour), day, source, sourceRef: `${metricKey}:${day}` })
  const event = (e: Omit<EventRow, 'id' | 'createdAt' | 'startAt'> & { hour: number }) => {
    const { hour, ...rest } = e
    const row: EventRow = { ...rest, id: newId(), startAt: at(e.day, hour), createdAt: created }
    events.push(row)
    return row
  }

  const start = addDays(endDay, -(days - 1))
  let weight = 178 + rand() * 2
  for (let i = 0; i < days; i++) {
    const day = addDays(start, i)
    const dow = weekdayMon0(day)

    const sleepQ = clamp(3.4 + (rand() - 0.5) * 2.4 - (dow === 0 ? 0.5 : 0))
    if (chance(0.88)) obs('sleep_quality', sleepQ, day, 8)
    obs('sleep_hours', Math.round((6.2 + sleepQ * 0.35 + (rand() - 0.5) * 1.2) * 10) / 10, day, 7)

    let worked = false
    if (chance(P_WORKOUT[dow])) {
      worked = true
      const type = weighted(WORKOUTS)
      const minutes = Math.round((type === 'Walk' ? 25 + rand() * 35 : 30 + rand() * 45) / 5) * 5
      event({ type: 'workout', title: type, subtype: type, day, hour: dow >= 5 ? 9 + rand() * 2 : 17.5 + rand(), durationMin: minutes, effort: clamp(2.5 + rand() * 2.5), notes: chance(0.15) ? pick(NOTES) : undefined })
    }
    obs('steps', Math.round(4200 + rand() * 4500 + (worked ? 2500 : 0) - (dow === 6 ? 800 : 0)), day, 21)

    let social = false
    if (chance(P_SOCIAL[dow])) {
      social = true
      const who = [pick(people), ...(chance(0.3) ? [pick(people)] : [])].filter((p, j, a) => a.indexOf(p) === j)
      const kind = chance(0.72) ? 'in_person' : chance(0.6) ? 'call' : 'text'
      const verb = { in_person: 'Saw', call: 'Called', text: 'Texted' }[kind]
      const e = event({ type: 'social', title: `${verb} ${who.map((p) => p.name).join(', ')}`, subtype: kind, personIds: who.map((p) => p.id), day, hour: 18.5 + rand() * 2 })
      for (const p of who) interactions.push({ id: newId(), personId: p.id, eventId: e.id, day, kind: kind as InteractionRow['kind'] })
    }

    let fun = false
    if (chance(P_FUN[dow])) {
      fun = true
      const [title, kind] = pick(FUN)
      event({ type: 'fun', title, subtype: kind, rating: clamp(3.6 + rand() * 1.6), day, hour: 14 + rand() * 6 })
    }

    if (chance(0.3)) {
      const name = pick(HOBBIES)
      event({ type: 'hobby', title: name, subtype: name, durationMin: Math.round((20 + rand() * 70) / 5) * 5, day, hour: 20 + rand() })
    }

    const drinks = dow >= 4 ? Math.floor(rand() * (social ? 4 : 2.5)) : chance(0.12) ? 1 : 0
    for (let d = 0; d < drinks; d++)
      observations.push({ id: newId(), metricKey: 'drinks', value: 1, observedAt: at(day, 19 + d), day, source: 'sample', sourceRef: `drinks:${day}:${d}` })

    if (i % 4 === 0) {
      weight += -0.12 + (rand() - 0.5) * 0.9
      obs('weight', Math.round(weight * 10) / 10, day, 7.5)
    }

    if (chance(0.86)) {
      const lift = (worked ? 0.35 : 0) + (social ? 0.4 : 0) + (fun ? 0.3 : 0)
      checkIns.push({
        day,
        mood: clamp(2.6 + (sleepQ - 3) * 0.45 + lift + (rand() - 0.5) * 1.4),
        energy: clamp(2.5 + (sleepQ - 3) * 0.6 + (worked ? 0.3 : 0) + (rand() - 0.5) * 1.4),
        stress: clamp(2.6 + (dow <= 2 ? 0.6 : dow >= 5 ? -0.5 : 0) - (sleepQ - 3) * 0.3 + (rand() - 0.5) * 1.4),
        updatedAt: at(day, 21.5),
      })
    }

    if (chance(0.06)) event({ type: 'note', title: pick(['Ideas for the weekend', 'Call the dentist', 'Book that trip', 'Try the new trail']), day, hour: 12 })
  }

  const goal = (g: Omit<GoalRow, 'id' | 'startDay' | 'status' | 'createdAt'>): GoalRow => ({ ...g, id: newId(), startDay: start, status: 'active', createdAt: created })
  const goals: GoalRow[] = [
    goal({ area: 'health', title: 'Work out 4 times a week', why: 'I sleep better and feel calmer when I move.', metricKey: 'workouts', direction: 'at_least', target: 4, period: 'week' }),
    goal({ area: 'fun', title: 'See friends twice a week', why: 'People are the point.', metricKey: 'people_seen', direction: 'at_least', target: 2, period: 'week' }),
    goal({ area: 'health', title: 'At most 6 drinks a week', metricKey: 'drinks', direction: 'at_most', target: 6, period: 'week' }),
  ]
  return { people, events, interactions, checkIns, observations, goals }
}

export async function seed(db: OneLifeDB, endDay: string, days = 120, seedNum = 42): Promise<SeedResult> {
  const d = generate(endDay, days, seedNum)
  await db.transaction('rw', [db.person, db.event, db.interaction, db.checkIn, db.observation, db.goal], async () => {
    await db.person.bulkAdd(d.people)
    await db.event.bulkAdd(d.events)
    await db.interaction.bulkAdd(d.interactions)
    await db.checkIn.bulkAdd(d.checkIns)
    await db.observation.bulkAdd(d.observations)
    await db.goal.bulkAdd(d.goals)
  })
  return { events: d.events.length, checkIns: d.checkIns.length, observations: d.observations.length, goals: d.goals.length }
}
