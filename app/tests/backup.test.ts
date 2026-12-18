import { beforeEach, describe, expect, it } from 'vitest'
import { OneLifeDB, setMeta } from '../src/db/schema'
import {
  applyImport,
  BackupError,
  buildExport,
  EXPORT_FORMAT,
  hasUndo,
  parseImport,
  toCsv,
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

describe('csv', () => {
  it('quotes commas, quotes and nested values', () => {
    const csv = toCsv([{ a: 'x,y', b: 'say "hi"', c: { n: 1 } }, { a: 'plain' }])
    expect(csv).toBe('a,b,c\n"x,y","say ""hi""","{""n"":1}"\nplain,,')
  })
})
