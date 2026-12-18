import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handle, PRODUCTS, type Env } from '../src/index.ts'

const env: Env = { PLAID_CLIENT_ID: 'cid', PLAID_SECRET: 'sec', PLAID_ENV: 'sandbox', APP_KEY: 'k'.repeat(32), ALLOWED_ORIGIN: 'https://example.test' }
const ok = { origin: env.ALLOWED_ORIGIN, 'x-onelife-key': env.APP_KEY, 'content-type': 'application/json' }

function recorder() {
  const calls: { url: string; body: Record<string, unknown> }[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, fetcher }
}
const post = (path: string, body: unknown, headers: Record<string, string> = ok) =>
  new Request(`https://proxy.test${path}`, { method: 'POST', headers, body: JSON.stringify(body) })

test('only the five routes reach Plaid, each to one fixed endpoint', async () => {
  const { calls, fetcher } = recorder()
  const cases: [string, unknown, string][] = [
    ['/link-token', {}, '/link/token/create'],
    ['/exchange', { public_token: 'p' }, '/item/public_token/exchange'],
    ['/accounts', { access_token: 'a' }, '/accounts/get'],
    ['/sync', { access_token: 'a', cursor: 'c' }, '/transactions/sync'],
    ['/remove', { access_token: 'a' }, '/item/remove'],
  ]
  for (const [path, body, plaid] of cases) {
    const res = await handle(post(path, body), env, fetcher)
    assert.equal(res.status, 200, path)
    assert.equal(calls.at(-1)!.url, `https://sandbox.plaid.com${plaid}`)
    assert.equal(calls.at(-1)!.body.secret, 'sec')
  }
})

test('refuses anything else without contacting Plaid', async () => {
  const { calls, fetcher } = recorder()
  for (const path of ['/transfer/create', '/payment_initiation/payment/create', '/auth/get', '/processor/token/create', '/link/token/create', '/', '/sync/../transfer']) {
    const res = await handle(post(path, { access_token: 'a' }), env, fetcher)
    assert.equal(res.status, 404, path)
  }
  assert.equal((await handle(new Request('https://proxy.test/sync', { method: 'GET', headers: ok }), env, fetcher)).status, 405)
  assert.equal(calls.length, 0)
})

test('the phone cannot choose products, endpoints or extra fields', async () => {
  const { calls, fetcher } = recorder()
  await handle(post('/link-token', { products: ['transfer', 'auth'], client_id: 'evil', secret: 'x', webhook: 'https://evil.test' }), env, fetcher)
  const sent = calls[0].body
  assert.deepEqual(sent.products, [...PRODUCTS])
  assert.equal(sent.client_id, 'cid')
  assert.equal(sent.secret, 'sec')
  assert.equal(sent.webhook, undefined)
  await handle(post('/sync', { access_token: 'a', options: { include_original_description: true }, count: 9999 }), env, fetcher)
  assert.deepEqual(Object.keys(calls[1].body).sort(), ['access_token', 'client_id', 'count', 'secret'])
})

test('needs the right origin and app key', async () => {
  const { calls, fetcher } = recorder()
  assert.equal((await handle(post('/accounts', { access_token: 'a' }, { ...ok, origin: 'https://evil.test' }), env, fetcher)).status, 403)
  assert.equal((await handle(post('/accounts', { access_token: 'a' }, { ...ok, 'x-onelife-key': 'wrong' }), env, fetcher)).status, 401)
  const { 'x-onelife-key': _k, ...noKey } = ok
  assert.equal((await handle(post('/accounts', { access_token: 'a' }, noKey), env, fetcher)).status, 401)
  assert.equal(calls.length, 0)
})

test('passes back only error codes when Plaid fails', async () => {
  const fetcher = (async () => new Response(JSON.stringify({ error_type: 'ITEM_ERROR', error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'detail', display_message: null, request_id: 'r' }), { status: 400 })) as unknown as typeof fetch
  const res = await handle(post('/sync', { access_token: 'a' }), env, fetcher)
  assert.equal(res.status, 400)
  assert.deepEqual(await res.json(), { error: 'plaid', error_type: 'ITEM_ERROR', error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'detail', display_message: null })
})
