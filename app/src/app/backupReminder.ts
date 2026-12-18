import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta } from '../db/schema'
import { LAST_EXPORT_META } from '../db/backup'
import { daysBetween } from '../lib/time'

export const FIRST_OPEN_META = 'app.firstOpenAt'
export const REMIND_AFTER_DAYS = 30

/** Days since the last export (or since first open, if never exported). */
export function useBackupAge() {
  return useLiveQuery(async () => {
    const last = await getMeta<string | null>(db, LAST_EXPORT_META, null)
    const first = await getMeta<string | null>(db, FIRST_OPEN_META, null)
    const since = last ?? first
    return { lastExportAt: last, days: since ? daysBetween(since) : 0 }
  }, [])
}
