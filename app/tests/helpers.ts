import { OneLifeDB } from '../src/db/schema'
import { localDayBounds } from '../src/lib/time'

let n = 0
export async function freshDb() {
  const db = new OneLifeDB(`t-${Date.now()}-${n++}`)
  await db.open()
  return db
}

/** UTC ISO for a local Chicago day at an hour. */
export const at = (day: string, hour = 12) =>
  new Date(localDayBounds(day).start.getTime() + hour * 3_600_000).toISOString()
