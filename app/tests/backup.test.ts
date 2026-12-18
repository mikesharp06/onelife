import { beforeEach, describe, expect, it } from 'vitest'
import { OneLifeDB, setMeta } from '../src/db/schema'
import {
  applyImport,
  BackupError,
  buildExport,
  buildEncryptedExport,
  EXPORT_FORMAT,
  hasUndo,
  parseImport,
  undoImport,
} from '../src/db/backup'
import { encryptSecret } from '../src/lib/secrets'

let n = 0
let db: OneLifeDB
beforeEach(async () => {
  db = new OneLifeDB(`test-${n++}`)
  await db.open()
})

async function seed(database: OneLifeDB) {
  await setMeta(database, 'settings.theme', 'lamplight')
  await setMeta(database, 'avatar.name', 'Pixel')
  await database.integration.put({
    provider: 'teller',
    status: 'connected',
    label: 'Synthetic Bank',
    cursor: 'c-42',
    tokenCipher: await encryptSecret(database, 'synthetic-token'),
  })
}

describe('export / import', () => {
  it('round-trips data into a fresh database', async () => {
    await seed(db)
    const file = await buildExport(db, 'test')
    expect(file.format).toBe(EXPORT_FORMAT)
    expect(file.counts.integration).toBe(1)

    const fresh = new OneLifeDB(`test-${n++}`)
    const preview = await parseImport(JSON.stringify(file))
    await applyImport(fresh, preview)
    const again = await buildExport(fresh, 'test')
    // Same data apart from the export timestamp, which is updated on each export.
    const strip = (d: typeof file.data) => ({
      ...d,
      meta: d.meta.filter((r) => r.key !== 'backup.lastExportAt'),
    })
    expect(strip(again.data)).toEqual(strip(file.data))
  })

  it('never exports integration tokens or the device encryption key', async () => {
    await seed(db)
    const text = JSON.stringify(await buildExport(db))
    expect(text).not.toContain('tokenCipher')
    expect(text).not.toContain('secrets.key')
    expect(text).not.toContain('synthetic-token')
  })

  it('rejects a file whose data was altered', async () => {
    await seed(db)
    const file = await buildExport(db)
    ;(file.data.meta[0] as { value: unknown }).value = 'tampered'
    await expect(parseImport(JSON.stringify(file))).rejects.toThrow(/damaged/)
  })

  it('rejects files that are not OneLife backups or are from a newer version', async () => {
    await expect(parseImport('not json')).rejects.toBeInstanceOf(BackupError)
    await expect(parseImport('{"hello":1}')).rejects.toThrow(/doesn't look like/)
    const file = await buildExport(db)
    await expect(
      parseImport(JSON.stringify({ ...file, format: EXPORT_FORMAT + 1 })),
    ).rejects.toThrow(/newer version/)
  })

  it('keeps a pre-import snapshot that undo restores', async () => {
    await seed(db)
    const other = new OneLifeDB(`test-${n++}`)
    await setMeta(other, 'avatar.name', 'Someone else')
    const preview = await parseImport(JSON.stringify(await buildExport(other)))

    await applyImport(db, preview)
    expect((await db.meta.get('avatar.name'))?.value).toBe('Someone else')
    expect(await db.integration.count()).toBe(0)
    expect(await hasUndo(db)).toBe(true)

    await undoImport(db)
    expect((await db.meta.get('avatar.name'))?.value).toBe('Pixel')
    expect(await db.integration.count()).toBe(1)
    expect(await hasUndo(db)).toBe(false)
  })

  it('keeps the device encryption key through an import', async () => {
    await seed(db)
    const preview = await parseImport(
      JSON.stringify(await buildExport(new OneLifeDB(`test-${n++}`))),
    )
    await applyImport(db, preview)
    expect(await db.meta.get('secrets.key')).toBeDefined()
  })
})

describe('format migrations', () => {
  it('imports a format-1 backup (Phase 0) into the current format', async () => {
    const { sha256Hex } = await import('../src/lib/encoding')
    const data = { meta: [{ key: 'avatar.name', value: 'Old' }], integration: [] }
    const v1 = { app: 'onelife', format: 1, exportedAt: '2026-12-17T00:00:00Z', appVersion: 'x', counts: {}, checksum: await sha256Hex(JSON.stringify(data)), data }
    const preview = await parseImport(JSON.stringify(v1))
    expect(preview.migratedFrom).toBe(1)
    expect(preview.file.data.event).toEqual([])
    expect('checkIn' in preview.file.data).toBe(false)
    await applyImport(db, preview)
    expect((await db.meta.get('avatar.name'))?.value).toBe('Old')
  })

  it('imports a format-2 backup and drops its check-ins', async () => {
    const { sha256Hex } = await import('../src/lib/encoding')
    const ev = { id: 'e1', type: 'workout', title: 'Run', startAt: '2026-12-16T15:00:00.000Z', day: '2026-12-16', durationMin: 30, createdAt: '2026-12-16T15:00:00.000Z' }
    const data = { meta: [], integration: [], checkIn: [{ day: '2026-12-16', mood: 4, updatedAt: 'x' }], event: [ev], observation: [], person: [], interaction: [], goal: [], celebration: [] }
    const v2 = { app: 'onelife', format: 2, exportedAt: '2026-12-17T00:00:00Z', appVersion: 'x', counts: {}, checksum: await sha256Hex(JSON.stringify(data)), data }
    const preview = await parseImport(JSON.stringify(v2))
    expect(preview.migratedFrom).toBe(2)
    expect('checkIn' in preview.file.data).toBe(false)
    await applyImport(db, preview)
    expect(await db.event.count()).toBe(1)
  })

  it('imports a format-3 backup with empty bank stores', async () => {
    const { sha256Hex } = await import('../src/lib/encoding')
    const data = { meta: [], integration: [], event: [], observation: [], person: [], interaction: [], goal: [], celebration: [] }
    const v3 = { app: 'onelife', format: 3, exportedAt: '2026-12-17T00:00:00Z', appVersion: 'x', counts: {}, checksum: await sha256Hex(JSON.stringify(data)), data }
    const preview = await parseImport(JSON.stringify(v3))
    expect(preview.migratedFrom).toBe(3)
    expect(preview.file.data.account).toEqual([])
    expect(preview.file.data.txn).toEqual([])
  })

  it('never exports a bank token', async () => {
    await db.integration.put({ provider: 'teller:enr_1', status: 'connected', tokenCipher: 'SECRET-CIPHER' })
    await db.txn.add({ id: 't', accountId: 'a', source: 'teller', sourceRef: 'r', day: '2026-12-16', amount: -3, description: 'x', status: 'posted', updatedAt: 'x' })
    const text = JSON.stringify(await buildExport(db))
    expect(text).not.toContain('SECRET-CIPHER')
    expect(text).toContain('teller:enr_1')
  })

  it('round-trips every store', async () => {
    const { seed } = await import('../src/dev/seed')
    await seed(db, '2026-12-17', 30)
    const file = await buildExport(db)
    const fresh = new OneLifeDB(`test-${n++}`)
    await applyImport(fresh, await parseImport(JSON.stringify(file)))
    for (const s of ['event', 'account', 'txn', 'observation', 'person', 'interaction', 'goal'] as const)
      expect(await fresh.table(s).count(), s).toBe(await db.table(s).count())
  })
})

describe('encrypted backups', () => {
  const passphrase = 'Synthetic backup phrase only'

  it('encrypts all exported data and rejects the wrong passphrase and edited ciphertext', async () => {
    await seed(db)
    const { file } = await buildEncryptedExport(db, passphrase, 'test')
    const encoded = JSON.stringify(file)
    expect(encoded).not.toContain('Synthetic Bank')
    expect(encoded).not.toContain('counts')
    await expect(parseImport(encoded, 'wrong passphrase')).rejects.toThrow(/unlock the backup/)
    const preview = await parseImport(encoded, passphrase)
    expect(preview.file.data.integration[0]).toMatchObject({ label: 'Synthetic Bank' })
    const edited = (file.ciphertext.startsWith('A') ? 'B' : 'A') + file.ciphertext.slice(1)
    await expect(parseImport(JSON.stringify({ ...file, ciphertext: edited }), passphrase)).rejects.toThrow(/unlock the backup/)
  })

  it('ignores an older backup’s proxy address and injected device credentials', async () => {
    const { sha256Hex } = await import('../src/lib/encoding')
    const file = await buildExport(db)
    file.data.meta.push({ key: 'bank.proxyUrl', value: 'https://other.test' }, { key: 'bank.keyCipher', value: 'external' })
    file.data.integration.push({ provider: 'plaid:test', status: 'connected', tokenCipher: 'external' })
    file.checksum = await sha256Hex(JSON.stringify(file.data))
    await setMeta(db, 'bank.keyCipher', 'local')
    await applyImport(db, await parseImport(JSON.stringify(file)))
    expect(await db.meta.get('bank.proxyUrl')).toBeUndefined()
    expect(await db.meta.get('bank.keyCipher')).toMatchObject({ value: 'local' })
    expect(await db.integration.get('plaid:test')).toEqual({ provider: 'plaid:test', status: 'disconnected' })
  })
})
