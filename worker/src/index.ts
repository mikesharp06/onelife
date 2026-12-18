import { handleRealBank, type RealBankEnv } from './realBanks.ts'
export { BankVault } from './bankVault.ts'

/**
 * OneLife's read-only Plaid proxy. The default Sandbox deployment uses synthetic data.
 * The separately deployed production environment keeps encrypted tokens in BankVault.
 */

export interface Env extends RealBankEnv {
  PLAID_CLIENT_ID: string
  PLAID_SECRET: string
  PLAID_ENV: 'sandbox' | 'production'
  APP_KEY?: string // Sandbox only
  ALLOWED_ORIGIN: string // https://mikesharp06.github.io
  OAUTH_REDIRECT_URI: string
}

/** The only products ever requested from Plaid: read transactions (balances come with them). */
export const PRODUCTS = ['transactions'] as const

type Route = { plaid: string; build: (body: Record<string, unknown>) => Record<string, unknown> | null }

const str = (v: unknown, max = 500) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)
const sandboxToken = (value: unknown, type: 'access' | 'public' | 'link') => {
  const token = str(value)
  return token?.startsWith(`${type}-sandbox-`) ? token : null
}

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
      }
      // Update mode (re-login for an existing connection) takes the access token and no products.
      if (b.access_token !== undefined) {
        const token = sandboxToken(b.access_token, 'access')
        return token ? { ...base, access_token: token } : null
      }
      return { ...base, products: [...PRODUCTS], transactions: { days_requested: 730 } }
    },
  },
  '/exchange': {
    plaid: '/item/public_token/exchange',
    build: (b) => {
      const token = sandboxToken(b.public_token, 'public')
      return token ? { public_token: token } : null
    },
  },
  '/accounts': {
    plaid: '/accounts/get',
    build: (b) => {
      const token = sandboxToken(b.access_token, 'access')
      return token ? { access_token: token } : null
    },
  },
  '/sync': {
    plaid: '/transactions/sync',
    build: (b) => {
      const token = sandboxToken(b.access_token, 'access')
      if (!token) return null
      const cursor = str(b.cursor, 2000)
      return { access_token: token, count: 500, ...(cursor ? { cursor } : {}) }
    },
  },
  '/remove': {
    plaid: '/item/remove',
    build: (b) => {
      const token = sandboxToken(b.access_token, 'access')
      return token ? { access_token: token } : null
    },
  },
}

const PLAID_HOST = 'https://sandbox.plaid.com'

function cors(env: Env): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-onelife-key, authorization',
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

  const pathname = new URL(req.url).pathname
  if (pathname.startsWith('/bank/')) {
    if (env.PLAID_ENV !== 'production') return json(env, 503, { error: 'real_banks_disabled' })
    return handleRealBank(req, pathname.slice('/bank'.length), env, fetcher, (status, body) => json(env, status, body))
  }
  const prefix = '/sandbox'
  const route = pathname.startsWith(prefix + '/') ? ROUTES[pathname.slice(prefix.length)] : undefined
  if (!route) return json(env, 404, { error: 'not_allowed' })
  if (env.PLAID_ENV !== 'sandbox') return json(env, 503, { error: 'sandbox_only' })
  if (!env.APP_KEY || !/^[0-9a-f]{64}$/.test(env.APP_KEY)) return json(env, 503, { error: 'config' })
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
  if (pathname === '/sandbox/link-token' && env.OAUTH_REDIRECT_URI && body.redirect_uri === env.OAUTH_REDIRECT_URI) {
    payload.redirect_uri = env.OAUTH_REDIRECT_URI
  }

  let res: Response
  let data: Record<string, unknown>
  try {
    res = await fetcher(`${PLAID_HOST}${route.plaid}`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...payload }),
    })
    const parsed: unknown = await res.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return json(env, 502, { error: 'upstream' })
    }
    data = parsed as Record<string, unknown>
  } catch {
    return json(env, 502, { error: 'upstream' })
  }
  if (!res.ok) {
    const { error_type, error_code } = data
    return json(env, res.status, { error: 'plaid', error_type, error_code })
  }
  if (pathname === '/sandbox/exchange') {
    const token = sandboxToken(data.access_token, 'access')
    const id = str(data.item_id)
    if (!token || !id) return json(env, 502, { error: 'upstream' })
    return json(env, 200, { access_token: token, item_id: id })
  }
  if (pathname === '/sandbox/link-token') {
    const token = sandboxToken(data.link_token, 'link')
    return token ? json(env, 200, { link_token: token }) : json(env, 502, { error: 'upstream' })
  }
  return json(env, 200, data)
}

export default { fetch: (req: Request, env: Env) => handle(req, env) }
