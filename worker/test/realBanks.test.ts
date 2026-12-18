import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BankVault, handle, type Env } from '../src/index.ts'

const origin = 'https://example.test'
const ownerKey = 'a'.repeat(64)
const bankToken = 'access-production-fixture'
const publicToken = 'public-production-fixture'

function setup() {
  const records = new Map<string, string>()
  const vault = new BankVault({ storage: {
    async get<T>(id: string) { return records.get(id) as T | undefined },
    async put(id, data) { records.set(id, data) },
    async delete(id) { return records.delete(id) },
    async list<T>() { return new Map(records) as Map<string, T> },
  } })
  const env: Env = {
    PLAID_ENV: 'production',
    PLAID_CLIENT_ID: 'client',
    PLAID_SECRET: 'fixture-secret',
    REAL_BANK_TRIAL_CONFIRMED: 'yes',
    REAL_BANK_OWNER_KEY: ownerKey,
    PLAID_TOKEN_ENCRYPTION_KEY: 'b'.repeat(64),
    ALLOWED_ORIGIN: origin,
    OAUTH_REDIRECT_URI: origin + '/oauth.html',
    BANK_VAULT: { idFromName: (value) => value, get: () => vault },
  }
  const calls: { path: string; data: Record<string, unknown> }[] = []
  let removeError = false
  const fetcher: typeof fetch = async (url, options) => {
    assert.equal(new URL(String(url)).origin, 'https://production.plaid.com')
    assert.equal(options?.redirect, 'error')
    const path = new URL(String(url)).pathname
    const data = JSON.parse(String(options?.body))
    calls.push({ path, data })
    if (path === '/link/token/create') return Response.json({ link_token: 'link-production-fixture', request_id: 'internal' })
    if (path === '/item/public_token/exchange') {
      return Response.json({ access_token: bankToken, item_id: 'provider-item', request_id: 'internal' })
    }
    if (path === '/accounts/get') return Response.json({
      item: { item_id: 'provider-item' },
      accounts: [{ account_id: 'account-id', name: 'Test Checking',
        balances: { current: 8, iso_currency_code: 'USD' }, sensitive_extra: bankToken }],
    })
    if (path === '/transactions/sync') return Response.json({
      added: [{ transaction_id: 'test-id', amount: 4, name: 'Test purchase', extra: bankToken }],
      modified: [], removed: [], next_cursor: 'cursor', has_more: false, request_id: 'internal',
    })
    if (path === '/item/remove') return removeError
      ? Response.json({ error_code: 'INTERNAL_SERVER_ERROR', error_message: bankToken }, { status: 500 })
      : Response.json({ removed: true, request_id: 'internal' })
    throw new Error('Unrecognized request')
  }
  const request = (path: string, body: unknown = {}, bearer?: string, key?: string, requestOrigin = origin) =>
    handle(new Request('https://worker.test/bank' + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        origin: requestOrigin,
        ...(key ? { 'x-onelife-key': key } : {}),
        ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
      },
    }), env, fetcher)

  return {
    request, records, env, calls,
    failRevocation: (fail: boolean) => { removeError = fail },
    async session() {
      const result = await request('/session', {}, undefined, ownerKey)
      assert.equal(result.status, 200)
      assert.equal(result.headers.get('cache-control'), 'no-store')
      return (await result.json()).session as string
    },
  }
}

test('production stays off by default and requires the owner key and a valid short-lived session', async () => {
  const fixture = setup()
  fixture.env.REAL_BANK_TRIAL_CONFIRMED = undefined
  assert.equal((await fixture.request('/session', {}, undefined, ownerKey)).status, 503)
  fixture.env.REAL_BANK_TRIAL_CONFIRMED = 'yes'
  assert.equal((await fixture.request('/session', {}, undefined, ownerKey, 'https://wrong.test')).status, 403)
  assert.equal((await fixture.request('/session', {}, undefined, 'f'.repeat(64))).status, 401)
  assert.equal((await fixture.request('/connections')).status, 401)
  const session = await fixture.session()
  assert.equal((await fixture.request('/connections', {}, '0' + session)).status, 401)
  assert.equal((await fixture.request('/connections', {}, session)).status, 200)
  fixture.env.REAL_BANK_OWNER_KEY = 'c'.repeat(64)
  assert.equal((await fixture.request('/connections', {}, session)).status, 401)
  assert.equal(fixture.calls.length, 0)
})

test('pasted trailing newlines are accepted, but the two Worker keys must remain distinct', async () => {
  const fixture = setup()
  fixture.env.REAL_BANK_TRIAL_CONFIRMED = 'yes\n'
  fixture.env.REAL_BANK_OWNER_KEY = ownerKey + '\n'
  fixture.env.PLAID_TOKEN_ENCRYPTION_KEY = 'b'.repeat(64) + '\n'
  assert.equal((await fixture.request('/session', {}, undefined, ownerKey)).status, 200)
  fixture.env.PLAID_TOKEN_ENCRYPTION_KEY = ownerKey + ' '
  assert.equal((await fixture.request('/session', {}, undefined, ownerKey)).status, 503)
  assert.equal(fixture.calls.length, 0)
})

test('stores Plaid credentials encrypted, uses opaque connection IDs, and revokes before deleting', async () => {
  const fixture = setup()
  const session = await fixture.session()
  const link = await fixture.request('/link-token', { products: ['transfer'], redirect_uri: 'https://wrong.test' }, session)
  assert.deepEqual(await link.json(), { link_token: 'link-production-fixture' })
  assert.deepEqual(fixture.calls[0].data.products, ['transactions'])
  assert.deepEqual(fixture.calls[0].data.transactions, { days_requested: 730 })
  assert.equal(fixture.calls[0].data.redirect_uri, fixture.env.OAUTH_REDIRECT_URI)

  const exchange = () => fixture.request('/exchange', { public_token: publicToken }, session)
  const result = await exchange()
  assert.equal(result.status, 200)
  const body = await result.json()
  const id = body.connection_id
  assert.deepEqual(Object.keys(body), ['connection_id'])
  assert.ok(fixture.records.get(id))
  assert.ok(!fixture.records.get(id)?.includes(bankToken))
  assert.deepEqual(await (await exchange()).json(), body)
  assert.equal(fixture.calls.filter((call) => call.path === '/item/public_token/exchange').length, 1)
  assert.deepEqual(await (await fixture.request('/connections', {}, session)).json(), { connections: [id] })
  assert.equal((await fixture.request('/accounts', { access_token: bankToken }, session)).status, 400)
  const accounts = await fixture.request('/accounts', { connection_id: id }, session)
  assert.deepEqual(await accounts.json(), { accounts: [
    { account_id: 'account-id', name: 'Test Checking', balances: { current: 8, iso_currency_code: 'USD' } },
  ] })
  assert.equal(fixture.calls.at(-1)?.data.access_token, bankToken)

  const sync = await fixture.request('/sync', { connection_id: id, cursor: 'old' }, session)
  assert.deepEqual(await sync.json(), {
    added: [{ transaction_id: 'test-id', amount: 4, name: 'Test purchase' }],
    modified: [], removed: [], next_cursor: 'cursor', has_more: false,
  })
  assert.equal(fixture.calls.at(-1)?.data.cursor, 'old')

  fixture.failRevocation(true)
  const failed = await fixture.request('/remove', { connection_id: id }, session)
  assert.deepEqual(await failed.json(), { error: 'plaid', error_code: 'INTERNAL_SERVER_ERROR' })
  assert.ok(fixture.records.has(id))
  fixture.failRevocation(false)
  assert.deepEqual(await (await fixture.request('/remove', { connection_id: id }, session)).json(), { removed: true })
  assert.equal(fixture.records.size, 0)
  assert.equal((await fixture.request('/accounts', { connection_id: id }, session)).status, 404)
})
