import { EXPORTED_STORES, type ExportedStore, type OneLifeDB, setMeta } from './schema'
import { DEVICE_META_KEYS } from '../lib/secrets'
import { sha256Hex } from '../lib/encoding'
import { decryptBackup, encryptBackup, type EncryptedBackup } from './backupEncryption'

/**
 * Backup file format. This file is the user's only backup, so:
 * - never remove a migration; old files must always import
 * - bump EXPORT_FORMAT and add MIGRATIONS[oldFormat] whenever `data` changes shape
 */
export const EXPORT_FORMAT = 6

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
    4: (data) => ({ ...data, balanceSnapshot: [] }),
    // 5 → 6: Transaction reporting overrides are optional. Old transactions stay automatic.
    5: (data) => data,
  }

export class BackupError extends Error {}

export const LAST_EXPORT_META = 'backup.lastExportAt'

function stripDeviceSettings(data: ExportData): ExportData {
  return {
    ...data,
    meta: data.meta.filter((row) => !DEVICE_META_KEYS.has(String(row.key))),
    integration: data.integration.map(({ tokenCipher: _token, ...row }) =>
      typeof row.provider === 'string' && /^plaid(?:-sandbox|-live)?:/.test(row.provider)
        ? { ...row, status: 'disconnected' }
        : row),
  }
}

async function collect(database: OneLifeDB): Promise<ExportData> {
  const tables = EXPORTED_STORES.map((store) => database.table(store))
  return database.transaction('r', tables, async () => {
    const entries = await Promise.all(tables.map(async (table) => [table.name, await table.toArray()]))
    return stripDeviceSettings(Object.fromEntries(entries) as ExportData)
  })
}

export async function buildExport(database: OneLifeDB, appVersion = 'dev'): Promise<ExportFile> {
  const exportedAt = new Date().toISOString()
  const data = await collect(database)
  data.meta = [
    ...data.meta.filter((row) => row.key !== LAST_EXPORT_META),
    { key: LAST_EXPORT_META, value: exportedAt },
  ]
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

export async function buildEncryptedExport(database: OneLifeDB, passphrase: string, appVersion: string) {
  const file = await buildExport(database, appVersion)
  return { exportedAt: file.exportedAt, file: await encryptBackup(JSON.stringify(file), passphrase) }
}

export function recordExport(database: OneLifeDB, exportedAt: string) {
  return setMeta(database, LAST_EXPORT_META, exportedAt)
}

export interface ImportPreview {
  file: ExportFile
  totalRecords: number
  migratedFrom?: number
}

/** Parse and validate a backup file without touching the database. */
export async function parseImport(text: string, passphrase?: string): Promise<ImportPreview> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new BackupError("This file isn't valid JSON, so it can't be a OneLife backup.")
  }
  const encrypted = raw as Partial<EncryptedBackup> | null
  if (encrypted?.app === 'onelife' && 'encrypted' in encrypted) {
    if (passphrase === undefined) throw new BackupPassphraseRequired()
    return parseImport(await decryptBackup(encrypted, passphrase))
  }
  const f = raw as Partial<ExportFile>
  if (!f || f.app !== 'onelife' || typeof f.format !== 'number' || !Number.isInteger(f.format) ||
      f.format < 1 || !f.data || typeof f.data !== 'object' || Array.isArray(f.data)) {
    throw new BackupError("This doesn't look like a OneLife backup file.")
  }
  const format = f.format
  if (format > EXPORT_FORMAT) {
    throw new BackupError('This backup came from a newer version of OneLife. Update the app first.')
  }
  if ((await sha256Hex(JSON.stringify(f.data))) !== f.checksum) {
    throw new BackupError(
      'This backup is damaged: its checksum does not match. Nothing was changed.',
    )
  }
  let data = f.data as unknown as Record<string, unknown[]>
  const migratedFrom = format < EXPORT_FORMAT ? format : undefined
  for (let v = format; v < EXPORT_FORMAT; v++) {
    const step = MIGRATIONS[v]
    if (!step) throw new BackupError(`No migration from backup format ${v}.`)
    data = step(data)
  }
  for (const store of EXPORTED_STORES) {
    if (!Array.isArray(data[store])) data[store] = []
    if (data[store].some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
      throw new BackupError('The backup contains an invalid record.')
    }
  }
  const file = { ...(f as ExportFile), format: EXPORT_FORMAT, data: stripDeviceSettings(data as ExportData) }
  const totalRecords = EXPORTED_STORES.reduce((n, s) => n + file.data[s].length, 0)
  return { file, totalRecords, migratedFrom }
}

export class BackupPassphraseRequired extends BackupError {}

async function replaceAll(database: OneLifeDB, data: ExportData) {
  const portable = stripDeviceSettings(data)
  const tables = EXPORTED_STORES.map((s) => database.table(s))
  await database.transaction('rw', tables, async () => {
    const keep = (await database.meta.toArray()).filter((r) => DEVICE_META_KEYS.has(r.key))
    for (const t of tables) await t.clear()
    for (const store of EXPORTED_STORES) {
      const rows = (portable[store] ?? []) as never[]
      await database.table(store).bulkPut(store === 'meta' ? [...rows, ...(keep as never[])] : rows)
    }
  })
}

/** Replace all exported data with the file's contents, keeping a snapshot for undo. */
export async function applyImport(database: OneLifeDB, preview: ImportPreview) {
  const tables = EXPORTED_STORES.map((store) => database.table(store))
  await database.transaction('rw', [...tables, database.snapshot], async () => {
    const snapshot = await collect(database)
    await database.snapshot.put({
      id: 'pre-import',
      createdAt: new Date().toISOString(),
      payload: JSON.stringify(snapshot),
    })
    await replaceAll(database, preview.file.data)
  })
}

export async function hasUndo(database: OneLifeDB) {
  return (await database.snapshot.get('pre-import')) !== undefined
}

export async function undoImport(database: OneLifeDB) {
  const tables = EXPORTED_STORES.map((store) => database.table(store))
  await database.transaction('rw', [...tables, database.snapshot], async () => {
    const snap = await database.snapshot.get('pre-import')
    if (!snap) throw new BackupError('There is no import to undo.')
    await replaceAll(database, JSON.parse(snap.payload) as ExportData)
    await database.snapshot.delete('pre-import')
  })
}

export function backupFilename(exportedAt: string) {
  return `onelife-${exportedAt.slice(0, 10)}.onelife.json`
}
