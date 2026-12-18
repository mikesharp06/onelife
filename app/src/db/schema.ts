import Dexie, { type EntityTable } from 'dexie'

/**
 * On-device database (IndexedDB via Dexie). This is the ONLY place user data lives.
 * Schema changes: add a new db.version(n) block below; never edit an old one.
 * Bump EXPORT_FORMAT in backup.ts and add a migration there when the export shape changes.
 */

export interface MetaRow {
  key: string
  value: unknown
}

export interface LockRow {
  id: 'primary'
  credentialId: string // base64url
  publicKey: string // base64url SPKI
  alg: number // COSE algorithm, -7 = ES256
  createdAt: string
  lastUsedAt?: string
}

export type IntegrationStatus = 'disconnected' | 'connected' | 'error' | 'needs_reauth'

export interface IntegrationRow {
  provider: string // 'teller' | 'google_health' | 'github' | ... (provider-agnostic)
  status: IntegrationStatus
  label?: string
  lastSyncAt?: string
  cursor?: string // provider sync position
  tokenCipher?: string // AES-GCM ciphertext (base64url); never exported
  errorLog?: { at: string; message: string }[]
}

export interface SnapshotRow {
  id: string // 'pre-import'
  createdAt: string
  payload: string // JSON export taken right before an import, for undo
}

export class OneLifeDB extends Dexie {
  meta!: EntityTable<MetaRow, 'key'>
  lock!: EntityTable<LockRow, 'id'>
  integration!: EntityTable<IntegrationRow, 'provider'>
  snapshot!: EntityTable<SnapshotRow, 'id'>

  constructor(name = 'onelife') {
    super(name)
    this.version(1).stores({
      meta: 'key',
      lock: 'id',
      integration: 'provider',
      snapshot: 'id',
    })
  }
}

export const db = new OneLifeDB()

/** Stores included in a backup file. `lock` and `snapshot` are device-specific and stay out. */
export const EXPORTED_STORES = ['meta', 'integration'] as const
export type ExportedStore = (typeof EXPORTED_STORES)[number]

export async function getMeta<T>(database: OneLifeDB, key: string, fallback: T): Promise<T> {
  const row = await database.meta.get(key)
  return row === undefined ? fallback : (row.value as T)
}

export function setMeta(database: OneLifeDB, key: string, value: unknown) {
  return database.meta.put({ key, value })
}
