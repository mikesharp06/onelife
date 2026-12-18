import { EXPORTED_STORES, type ExportedStore, type OneLifeDB, setMeta } from './schema'
import { SECRET_META_KEYS } from '../lib/secrets'
import { sha256Hex } from '../lib/encoding'

/**
 * Backup file format. This file is the user's only backup, so:
 * - never remove a migration; old files must always import
 * - bump EXPORT_FORMAT and add MIGRATIONS[oldFormat] whenever `data` changes shape
 */
export const EXPORT_FORMAT = 4

export type ExportData = Record<ExportedStore, Record<string, unknown>[]>

export interface ExportFile {
  app: 'onelife'
  format: number
  exportedAt: string
  appVersion: string
  counts: Record<string, number>
  checksum: string // sha256 of JSON.stringify(data)
  data: ExportData
}

/** MIGRATIONS[n] converts format n data into format n + 1. */
const MIGRATIONS: Record<number, (data: Record<string, unknown[]>) => Record<string, unknown[]>> =
  {
    // 1 → 2: Phase 1 adds capture and goal stores. Old files simply have none.
    1: (data) => ({
      ...data,
      checkIn: [],
      event: [],
      observation: [],
      person: [],
      interaction: [],
      goal: [],
      celebration: [],
    }),
    // 2 → 3: check-ins removed (decision 014).
    2: (data) => {
      const { checkIn: _dropped, ...rest } = data
      return rest
    },
    // 3 → 4: Phase 2 adds bank accounts and transactions.
    3: (data) => ({ ...data, account: [], txn: [] }),
  }

export class BackupError extends Error {}

export const LAST_EXPORT_META = 'backup.lastExportAt'

async function collect(database: OneLifeDB): Promise<ExportData> {
  const out: Record<string, unknown[]> = {}
  for (const store of EXPORTED_STORES) out[store] = await database.table(store).toArray()
  out.meta = (out.meta as { key: string }[]).filter((r) => !SECRET_META_KEYS.has(r.key))
  out.integration = (out.integration as { tokenCipher?: string }[]).map((row) => {
    const { tokenCipher: _drop, ...rest } = row
    return rest
  })
  return out as ExportData
}

export async function buildExport(database: OneLifeDB, appVersion = 'dev'): Promise<ExportFile> {
  const exportedAt = new Date().toISOString()
  // Record the export time first so the file itself carries it.
  await setMeta(database, LAST_EXPORT_META, exportedAt)
  const data = await collect(database)
  const counts = Object.fromEntries(EXPORTED_STORES.map((s) => [s, data[s].length]))
  return {
    app: 'onelife',
    format: EXPORT_FORMAT,
    exportedAt,
    appVersion,
    counts,
    checksum: await sha256Hex(JSON.stringify(data)),
    data,
  }
}

export interface ImportPreview {
  file: ExportFile
  totalRecords: number
  migratedFrom?: number
}

/** Parse and validate a backup file without touching the database. */
export async function parseImport(text: string): Promise<ImportPreview> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new BackupError("This file isn't valid JSON, so it can't be a OneLife backup.")
  }
  const f = raw as Partial<ExportFile>
  if (!f || f.app !== 'onelife' || typeof f.format !== 'number' || !f.data) {
    throw new BackupError("This doesn't look like a OneLife backup file.")
  }
  if (f.format > EXPORT_FORMAT) {
    throw new BackupError('This backup came from a newer version of OneLife. Update the app first.')
  }
  if ((await sha256Hex(JSON.stringify(f.data))) !== f.checksum) {
    throw new BackupError(
      'This backup is damaged: its checksum does not match. Nothing was changed.',
    )
  }
  let data = f.data as unknown as Record<string, unknown[]>
  const migratedFrom = f.format < EXPORT_FORMAT ? f.format : undefined
  for (let v = f.format; v < EXPORT_FORMAT; v++) {
    const step = MIGRATIONS[v]
    if (!step) throw new BackupError(`No migration from backup format ${v}.`)
    data = step(data)
  }
  for (const store of EXPORTED_STORES) {
    if (!Array.isArray(data[store])) data[store] = []
  }
  const file = { ...(f as ExportFile), format: EXPORT_FORMAT, data: data as ExportData }
  const totalRecords = EXPORTED_STORES.reduce((n, s) => n + file.data[s].length, 0)
  return { file, totalRecords, migratedFrom }
}

async function replaceAll(database: OneLifeDB, data: ExportData) {
  const tables = EXPORTED_STORES.map((s) => database.table(s))
  await database.transaction('rw', tables, async () => {
    // Keep this device's encryption key; everything else is replaced.
    const keep = (await database.meta.toArray()).filter((r) => SECRET_META_KEYS.has(r.key))
    for (const t of tables) await t.clear()
    for (const store of EXPORTED_STORES) {
      const rows = (data[store] ?? []) as never[]
      await database.table(store).bulkPut(store === 'meta' ? [...rows, ...(keep as never[])] : rows)
    }
  })
}

/** Replace all exported data with the file's contents, keeping a snapshot for undo. */
export async function applyImport(database: OneLifeDB, preview: ImportPreview) {
  const snapshot = await collect(database)
  await database.snapshot.put({
    id: 'pre-import',
    createdAt: new Date().toISOString(),
    payload: JSON.stringify(snapshot),
  })
  await replaceAll(database, preview.file.data)
}

export async function hasUndo(database: OneLifeDB) {
  return (await database.snapshot.get('pre-import')) !== undefined
}

export async function undoImport(database: OneLifeDB) {
  const snap = await database.snapshot.get('pre-import')
  if (!snap) throw new BackupError('There is no import to undo.')
  await replaceAll(database, JSON.parse(snap.payload) as ExportData)
  await database.snapshot.delete('pre-import')
}

/** One CSV per store, for spreadsheets. Nested values are written as JSON. */
export function toCsv(rows: Record<string, unknown>[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const cell = (v: unknown) => {
    if (v === undefined || v === null) return ''
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n')
}

export function backupFilename(exportedAt: string) {
  return `onelife-${exportedAt.slice(0, 10)}.onelife.json`
}
