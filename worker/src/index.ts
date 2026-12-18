/**
 * OneLife bank proxy: a stateless Cloudflare Worker between the phone and Plaid.
 *
 * Why it exists: Plaid's secret must never be on the phone or in this public repo.
 * What it can do: exactly five Plaid calls, all read-only or connect/disconnect. The phone
 * cannot pick Plaid endpoints or products; they are fixed here, so no money-movement product
 * (Transfer, Auth, Payment Initiation, Signal) can ever be requested.
 * What it keeps: nothing. No storage bindings, no logging, and responses pass straight back.
 */

export interface Env {
  PLAID_CLIENT_ID: string
  PLAID_SECRET: string
  PLAID_ENV: 'sandbox' | 'production'
  APP_KEY: string // shared with the phone once; stops strangers from using this Worker
  ALLOWED_ORIGIN: string // https://mikesharp06.github.io
}

/** The only products ever requested from Plaid: read transactions (balances come with them). */
export const PRODUCTS = ['transactions'] as const

type Route = { plaid: string; build: (body: Record<string, unknown>) => Record<string, unknown> | null }

const str = (v: unknown, max = 500) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)

/** The allowlist. Anything not here gets a 404 before Plaid is ever contacted. */
export const ROUTES: Record<string, Route> = {
  '/link-token': {
    plaid: '/link/token/create',
    build: (b) => {
      const base = {
        client_name: 'OneLife',
        user: { client_user_id: 'onelife-owner' },
        country_codes: ['US'],
        language: 'en',
        ...(str(b.redirect_uri) ? { redirect_uri: str(b.redirect_uri) } : {}),
      }
      // Update mode (re-login for an existing connection) takes the access token and no products.
      const token = str(b.access_token)
      if (token) return { ...base, access_token: token }
      return { ...base, products: [...PRODUCTS], transactions: { days_requested: 730 } }
    },
  },
  '/exchange': {
    plaid: '/item/public_token/exchange',
    build: (b) => (str(b.public_token) ? { public_token: str(b.public_token) } : null),
  },
  '/accounts': {
    plaid: '/accounts/get',
    build: (b) => (str(b.access_token) ? { access_token: str(b.access_token) } : null),
  },
  '/sync': {
    plaid: '/transactions/sync',
    build: (b) => {
      const token = str(b.access_token)
      if (!token) return null
      const cursor = str(b.cursor, 2000)
      return { access_token: token, count: 500, ...(cursor ? { cursor } : {}) }
    },
  },
  '/remove': {
    plaid: '/item/remove',
    build: (b) => (str(b.access_token) ? { access_token: str(b.access_token) } : null),
  },
}

const PLAID_HOST = { sandbox: 'https://sandbox.plaid.com', production: 'https://production.plaid.com' }

function cors(env: Env): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-onelife-key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(env: Env, status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(env) },
  })
}

/** Constant-time comparison so the key can't be guessed by timing. */
function sameKey(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function handle(req: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  const origin = req.headers.get('origin')
  if (origin !== env.ALLOWED_ORIGIN) return json(env, 403, { error: 'origin' })
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) })
  if (req.method !== 'POST') return json(env, 405, { error: 'method' })

  const route = ROUTES[new URL(req.url).pathname]
  if (!route) return json(env, 404, { error: 'not_allowed' })
  if (!sameKey(req.headers.get('x-onelife-key') ?? '', env.APP_KEY)) return json(env, 401, { error: 'key' })

  let body: Record<string, unknown>
  try {
    const parsed: unknown = await req.json()
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return json(env, 400, { error: 'bad_json' })
  }
  const payload = route.build(body)
  if (!payload) return json(env, 400, { error: 'bad_request' })

  const host = PLAID_HOST[env.PLAID_ENV]
  if (!host) return json(env, 500, { error: 'config' })
  const res = await fetcher(`${host}${route.plaid}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...payload }),
  })
  const data = (await res.json()) as Record<string, unknown>
  if (!res.ok) {
    // Pass back Plaid's error fields only (no request details). error_message explains setup
    // problems such as an unregistered redirect URI; it doesn't contain account data.
    const { error_type, error_code, error_message, display_message } = data
    return json(env, res.status, { error: 'plaid', error_type, error_code, error_message, display_message })
  }
  return json(env, 200, data)
}

export default { fetch: (req: Request, env: Env) => handle(req, env) }
