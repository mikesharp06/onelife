import { afterEach, describe, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { buildExport } from '../src/db/backup'
import { OneLifeDB } from '../src/db/schema'
import { completeLink, disconnect, mapTxn, saveProxySettings, syncAll, syncConnection } from '../src/domain/plaid'
import { freshDb } from './helpers'

const KEY = 'a'.repeat(64)
const acct = (id: string, type = 'depository') => ({ account_id: id, name: id === 'a1' ? 'Checking' : 'Card', mask: '1234', type, subtype: null, balances: { available: 100, current: 120, iso_currency_code: 'USD' } })
const ptx = (id: string, amount: number, pending = false, account = 'a1') => ({ transaction_id: id, account_id: account, amount, date: '2026-12-16', name: `Item ${id}`, merchant_name: null, pending, personal_finance_category: { primary: 'FOOD_AND_DRINK' } })

/** A fake bank proxy: records calls, answers from a script. */
function fakeProxy(pages: unknown[], opts: { failSync?: string } = {}) {
  const calls: { path: string; body: Record<string, unknown>; key: string | null }[] = []
  let page = 0
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/sandbox/, '')
    const body = JSON.parse(String(init.body))
    calls.push({ path, body, key: new Headers(init.headers).get('x-onelife-key') })
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (path === '/exchange') return ok({ access_token: 'access-sandbox-xyz', item_id: 'item1' })
    if (path === '/accounts') return ok({ accounts: [acct('a1'), acct('c1', 'credit')] })
    if (path === '/remove') return ok({})
    if (path === '/sync') {
      if (opts.failSync) return new Response(JSON.stringify({ error: 'plaid', error_code: opts.failSync }), { status: 400 })
      const result = pages[Math.min(page++, pages.length - 1)] as { error_code?: string }
      return result?.error_code ? Response.json(result, { status: 400 }) : ok(result)
    }
    return new Response('{}', { status: 404 })
  })
  return calls
}
afterEach(() => vi.unstubAllGlobals())

async function setup() {
  const db = await freshDb()
  await saveProxySettings(db, KEY)
  return db
}

describe('Plaid mapping', () => {
  it('flips Plaid signs so money out is negative', () => {
    expect(mapTxn(ptx('t', 12.5)).amount).toBe(-12.5)
    expect(mapTxn(ptx('t', -2000)).amount).toBe(2000)
    expect(mapTxn(ptx('t', 1, true))).toMatchObject({ status: 'pending', category: 'food and drink', accountRef: 'a1' })
  })
})

describe('Plaid sync through the proxy', () => {
  it('connects, pages through changes, saves the cursor and balances', async () => {
    const db = await setup()
    const calls = fakeProxy([
      { added: [ptx('t1', 5), ptx('p1', 40, true)], modified: [], removed: [], next_cursor: 'c1', has_more: true },
      { added: [ptx('t2', -100, false, 'c1')], modified: [], removed: [], next_cursor: 'c2', has_more: false },
    ])
    const id = await completeLink(db, 'public-sandbox-1', 'Test Bank')
    expect(calls.every((c) => c.key === KEY)).toBe(true)
    expect(await db.txn.count()).toBe(3)
    const row = await db.integration.get(id)
    expect(row).toMatchObject({ status: 'connected', cursor: 'c2', label: 'Test Bank' })
    expect(row!.tokenCipher).toBeTruthy()
    expect(row!.tokenCipher).not.toContain('access-sandbox')
    expect(await db.account.get('plaid-sandbox:a1')).toMatchObject({ institution: 'Test Bank', available: 100, enrollmentId: 'item1' })
    expect(calls.find((c) => c.path === '/sync' && c.body.cursor === 'c1')).toBeTruthy()
  })

  it('applies removals (a pending replaced by its posted version) and is safe to re-run', async () => {
    const db = await setup()
    fakeProxy([
      { added: [ptx('p1', 40, true)], modified: [], removed: [], next_cursor: 'c1', has_more: false },
      { added: [ptx('t9', 40)], modified: [], removed: [{ transaction_id: 'p1' }], next_cursor: 'c2', has_more: false },
      { added: [], modified: [], removed: [], next_cursor: 'c2', has_more: false },
    ])
    const id = await completeLink(db, 'public-sandbox-1', 'Test Bank')
    await syncConnection(db, id)
    await syncConnection(db, id)
    const rows = await db.txn.toArray()
    expect(rows.map((t) => [t.sourceRef, t.status, t.amount])).toEqual([['t9', 'posted', -40]])
  })

  it('a bank asking for re-login marks the connection, recording only the code', async () => {
    const db = await setup()
    fakeProxy([{ added: [], modified: [], removed: [], next_cursor: 'c', has_more: false }])
    const id = await completeLink(db, 'public-sandbox-1', 'Test Bank')
    fakeProxy([], { failSync: 'ITEM_LOGIN_REQUIRED' })
    await expect(syncConnection(db, id)).rejects.toThrow()
    const row = await db.integration.get(id)
    expect(row).toMatchObject({ status: 'needs_reauth' })
    expect(row!.errorLog!.at(-1)!.message).toBe('ITEM_LOGIN_REQUIRED')
    expect(await syncAll(db)).toEqual({ synced: 0, failed: 0 }) // skipped until you reconnect
  })

  it('never exports the token or the app key', async () => {
    const db = await setup()
    fakeProxy([{ added: [ptx('t1', 5)], modified: [], removed: [], next_cursor: 'c', has_more: false }])
    await completeLink(db, 'public-sandbox-1', 'Test Bank')
    const text = JSON.stringify(await buildExport(db))
    expect(text).not.toContain('tokenCipher')
    expect(text).not.toContain('bank.keyCipher')
    expect(text).toContain('Item t1') // the data itself is backed up
  })

  it('disconnect revokes at Plaid and keeps or deletes data', async () => {
    const db = await setup()
    const calls = fakeProxy([{ added: [ptx('t1', 5)], modified: [], removed: [], next_cursor: 'c', has_more: false }])
    const id = await completeLink(db, 'public-sandbox-1', 'Test Bank')
    expect(await disconnect(db, id, false)).toEqual({ revoked: true })
    expect(calls.at(-1)).toMatchObject({ path: '/remove', body: { access_token: 'access-sandbox-xyz' } })
    expect(await db.integration.get(id)).toBeUndefined()
    expect(await db.txn.count()).toBe(0)
    expect(await db.account.count()).toBe(0)
  })

  it('refuses a weak Sandbox key', async () => {
    const db = await freshDb()
    await expect(saveProxySettings(db, 'short')).rejects.toThrow(/64-character/)
  })

  it('clears legacy Plaid credentials and keeps downloaded account and transaction records', async () => {
    const name = `legacy-${crypto.randomUUID()}`
    const legacy = new Dexie(name)
    legacy.version(4).stores({
      meta: 'key',
      integration: 'provider',
      account: 'id, source, enrollmentId',
      txn: 'id, accountId, day, status, &[source+sourceRef]',
    })
    await legacy.table('meta').add({ key: 'bank.proxyUrl', value: 'https://old.test' })
    await legacy.table('meta').add({ key: 'bank.keyCipher', value: 'old-key' })
    await legacy.table('integration').add({ provider: 'plaid:test', status: 'connected', tokenCipher: 'old-token' })
    await legacy.table('account').add({ id: 'plaid:old', source: 'plaid', enrollmentId: 'test', status: 'active' })
    await legacy.table('txn').add({ id: 'old-txn', accountId: 'plaid:old', source: 'plaid', sourceRef: 'test' })
    legacy.close()

    const db = new OneLifeDB(name)
    expect(await db.integration.get('plaid:test')).toEqual({ provider: 'plaid:test', status: 'disconnected' })
    expect(await db.meta.get('bank.keyCipher')).toBeUndefined()
    expect(await db.meta.get('bank.proxyUrl')).toBeUndefined()
    expect(await db.account.get('plaid:old')).toMatchObject({ status: 'disconnected' })
    expect(await db.txn.get('old-txn')).toBeDefined()
    await db.delete()
  })

  it('restarts a changing sync from the original cursor and commits only the completed pages', async () => {
    const db = await setup()
    const empty = { added: [], removed: [], modified: [] }
    const calls = fakeProxy([
      { ...empty, added: [ptx('stale', 5)], next_cursor: 'stale', has_more: true },
      { error_code: 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' },
      { ...empty, added: [ptx('correct', 10)], next_cursor: 'correct', has_more: false },
    ])
    const id = await completeLink(db, 'public-sandbox-1')
    expect(calls.filter((call) => call.path === '/sync').map((call) => call.body.cursor))
      .toEqual([undefined, 'stale', undefined])
    expect((await db.txn.toArray()).map((row) => row.sourceRef)).toEqual(['correct'])
    expect(await db.integration.get(id)).toMatchObject({ cursor: 'correct' })
  })
})
