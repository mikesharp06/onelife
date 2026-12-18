import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handle, PRODUCTS, type Env } from '../src/index.ts'

const env = { PLAID_CLIENT_ID: 'cid', PLAID_SECRET: 'sec', PLAID_ENV: 'sandbox', APP_KEY: 'a'.repeat(64), ALLOWED_ORIGIN: 'https://example.test', OAUTH_REDIRECT_URI: 'https://example.test/oauth.html' } satisfies Env
const ok = { origin: env.ALLOWED_ORIGIN, 'x-onelife-key': env.APP_KEY, 'content-type': 'application/json' }

function recorder() {
  const calls: { url: string; body: Record<string, unknown> }[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    return new Response(JSON.stringify({ ok: true, link_token: 'link-sandbox-test', access_token: 'access-sandbox-test', item_id: 'test' }), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, fetcher }
}
const post = (path: string, body: unknown, headers: Record<string, string> = ok) =>
  new Request(`https://proxy.test${path}`, { method: 'POST', headers, body: JSON.stringify(body) })

test('only the five routes reach Plaid, each to one fixed endpoint', async () => {
  const { calls, fetcher } = recorder()
  const cases: [string, unknown, string][] = [
    ['/sandbox/link-token', {}, '/link/token/create'],
    ['/sandbox/exchange', { public_token: 'public-sandbox-test' }, '/item/public_token/exchange'],
    ['/sandbox/accounts', { access_token: 'access-sandbox-test' }, '/accounts/get'],
    ['/sandbox/sync', { access_token: 'access-sandbox-test', cursor: 'c' }, '/transactions/sync'],
    ['/sandbox/remove', { access_token: 'access-sandbox-test' }, '/item/remove'],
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
    const res = await handle(post(path, { access_token: 'access-sandbox-test' }), env, fetcher)
    assert.equal(res.status, 404, path)
  }
  assert.equal((await handle(new Request('https://proxy.test/sandbox/sync', { method: 'GET', headers: ok }), env, fetcher)).status, 405)
  assert.equal(calls.length, 0)
})

test('the phone cannot choose products, endpoints or extra fields', async () => {
  const { calls, fetcher } = recorder()
  await handle(post('/sandbox/link-token', { products: ['transfer', 'auth'], client_id: 'evil', secret: 'x', webhook: 'https://evil.test' }), env, fetcher)
  const sent = calls[0].body
  assert.deepEqual(sent.products, [...PRODUCTS])
  assert.equal(sent.client_id, 'cid')
  assert.equal(sent.secret, 'sec')
  assert.equal(sent.webhook, undefined)
  await handle(post('/sandbox/sync', { access_token: 'access-sandbox-test', options: { include_original_description: true }, count: 9999 }), env, fetcher)
  assert.deepEqual(Object.keys(calls[1].body).sort(), ['access_token', 'client_id', 'count', 'secret'])
})

test('needs the right origin and app key', async () => {
  const { calls, fetcher } = recorder()
  assert.equal((await handle(post('/sandbox/accounts', { access_token: 'access-sandbox-test' }, { ...ok, origin: 'https://evil.test' }), env, fetcher)).status, 403)
  assert.equal((await handle(post('/sandbox/accounts', { access_token: 'access-sandbox-test' }, { ...ok, 'x-onelife-key': 'wrong' }), env, fetcher)).status, 401)
  const { 'x-onelife-key': _k, ...noKey } = ok
  assert.equal((await handle(post('/sandbox/accounts', { access_token: 'access-sandbox-test' }, noKey), env, fetcher)).status, 401)
  assert.equal(calls.length, 0)
})

test('passes back only error codes when Plaid fails', async () => {
  const fetcher = (async () => new Response(JSON.stringify({ error_type: 'ITEM_ERROR', error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'detail', display_message: null, request_id: 'r' }), { status: 400 })) as unknown as typeof fetch
  const res = await handle(post('/sandbox/sync', { access_token: 'access-sandbox-test' }), env, fetcher)
  assert.equal(res.status, 400)
  assert.deepEqual(await res.json(), { error: 'plaid', error_type: 'ITEM_ERROR', error_code: 'ITEM_LOGIN_REQUIRED' })
})

test('production configuration, production tokens, and the old endpoints fail closed', async () => {
  const { calls, fetcher } = recorder()
  const production = { ...env, PLAID_ENV: 'production' } as unknown as Env
  assert.equal((await handle(post('/sandbox/exchange', { public_token: 'public-sandbox-test' }), production, fetcher)).status, 503)
  assert.equal((await handle(post('/sandbox/exchange', { public_token: 'public-production-test' }), env, fetcher)).status, 400)
  assert.equal((await handle(post('/accounts', { access_token: 'access-sandbox-test' }), env, fetcher)).status, 404)
  assert.equal(calls.length, 0)
})

test('pins the OAuth redirect and refuses non-Sandbox credentials in upstream responses', async () => {
  const { calls, fetcher } = recorder()
  await handle(post('/sandbox/link-token', { redirect_uri: 'https://other.test/oauth.html' }), env, fetcher)
  assert.equal(calls[0].body.redirect_uri, undefined)
  await handle(post('/sandbox/link-token', { redirect_uri: env.OAUTH_REDIRECT_URI }), env, fetcher)
  assert.equal(calls[1].body.redirect_uri, env.OAUTH_REDIRECT_URI)
  const bad = (async () => Response.json({ access_token: 'access-production-test', item_id: 'test' })) as typeof fetch
  const res = await handle(post('/sandbox/exchange', { public_token: 'public-sandbox-test' }), env, bad)
  assert.equal(res.status, 502)
  assert.deepEqual(await res.json(), { error: 'upstream' })
})
