import { isConnectionId, type VaultNamespace } from './bankVault.ts'

export interface RealBankEnv {
  PLAID_CLIENT_ID: string
  PLAID_SECRET: string
  OAUTH_REDIRECT_URI: string
  REAL_BANK_TRIAL_CONFIRMED?: string
  REAL_BANK_OWNER_KEY?: string
  PLAID_TOKEN_ENCRYPTION_KEY?: string
  BANK_VAULT?: VaultNamespace
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const sessionSeconds = 30 * 60
const validKey = (key?: string): key is string => /^[a-f0-9]{64}$/.test(key ?? '')
const hexBytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16))
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const unb64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
const str = (value: unknown, max = 500) => typeof value === 'string' && value.length <= max ? value : ''
type Reply = (status: number, body: unknown) => Response

async function exchangeId(publicToken: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(publicToken)))
  const hex = [...hash.subarray(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function sameKey(a: string, b: string) {
  if (!validKey(a)) return false
  let diff = 0
  for (let i = 0; i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function sessionKey(ownerKey: string) {
  return crypto.subtle.importKey('raw', hexBytes(ownerKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

const sessionMessage = (value: string) => encoder.encode('onelife:bank-session:v1:' + value)

async function issueSession(ownerKey: string) {
  const expires = Math.floor(Date.now() / 1000) + sessionSeconds
  const claims = expires + '.' + crypto.randomUUID()
  const seal = await crypto.subtle.sign('HMAC', await sessionKey(ownerKey), sessionMessage(claims))
  return { session: claims + '.' + b64(new Uint8Array(seal)), expires_at: expires }
}

async function validSession(header: string | null, ownerKey: string) {
  const match = header?.match(/^Bearer (\d{10,12})\.([a-f0-9-]{36})\.([A-Za-z0-9+/]{43}=)$/)
  if (!match || Number(match[1]) <= Math.floor(Date.now() / 1000)) return false
  return crypto.subtle.verify('HMAC', await sessionKey(ownerKey), unb64(match[3]), sessionMessage(match[1] + '.' + match[2]))
}

const tokenContext = (id: string) => encoder.encode('onelife:plaid-production:v1:' + id)

async function tokenKey(secret: string, usage: KeyUsage) {
  return crypto.subtle.importKey('raw', hexBytes(secret), 'AES-GCM', false, [usage])
}

async function sealToken(token: string, id: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: tokenContext(id) },
    await tokenKey(secret, 'encrypt'),
    encoder.encode(token),
  )
  return b64(iv) + '.' + b64(new Uint8Array(ciphertext))
}

async function openToken(sealed: string, id: string, secret: string) {
  const [iv, ciphertext] = sealed.split('.')
  return decoder.decode(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(iv), additionalData: tokenContext(id) },
    await tokenKey(secret, 'decrypt'),
    unb64(ciphertext),
  ))
}

async function plaid(env: RealBankEnv, fetcher: typeof fetch, path: string, payload: Record<string, unknown>) {
  const response = await fetcher('https://production.plaid.com' + path, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, client_id: env.PLAID_CLIENT_ID.trim(), secret: env.PLAID_SECRET.trim() }),
  })
  const data = await response.json() as Record<string, unknown>
  if (!response.ok) {
    const code = str(data?.error_code, 100)
    throw new PlaidError(/^[A-Z0-9_]+$/.test(code) ? code : 'upstream', response.status)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid Plaid response')
  return data
}

class PlaidError extends Error {
  readonly status: number
  constructor(code: string, status: number) {
    super(code)
    this.status = status
  }
}

// Project responses to the fields the app needs. Plaid request and item IDs stay server-side.
function select(value: unknown, fields: readonly string[]) {
  if (!value || typeof value !== 'object') throw new Error('Invalid Plaid record')
  const record = value as Record<string, unknown>
  return Object.fromEntries(fields.map((field) => [field, record[field]]))
}

function accounts(data: Record<string, unknown>) {
  if (!Array.isArray(data.accounts)) throw new Error('Invalid accounts')
  return {
    accounts: data.accounts.map((account: Record<string, unknown>) => ({
      ...select(account, ['account_id', 'name', 'official_name', 'mask', 'type', 'subtype']),
      balances: select(account.balances, ['available', 'current', 'iso_currency_code']),
    })),
  }
}

function syncPage(data: Record<string, unknown>) {
  const map = (rows: unknown, fields: string[]) => {
    if (!Array.isArray(rows)) throw new Error('Invalid transaction page')
    return rows.map((row: Record<string, unknown>) => ({
      ...select(row, fields),
      ...(row.personal_finance_category ? { personal_finance_category: select(row.personal_finance_category, ['primary', 'detailed']) } : {}),
    }))
  }
  const fields = ['transaction_id', 'account_id', 'amount', 'date', 'name', 'merchant_name', 'pending']
  return {
    added: map(data.added, fields),
    modified: map(data.modified, fields),
    removed: map(data.removed, ['transaction_id']),
    next_cursor: data.next_cursor,
    has_more: data.has_more,
  }
}

export async function handleRealBank(
  req: Request,
  path: string,
  env: RealBankEnv,
  fetcher: typeof fetch,
  reply: Reply,
): Promise<Response> {
  // Terminal and dashboard paste can include the trailing newline from the key generator.
  const ownerKey = env.REAL_BANK_OWNER_KEY?.trim()
  const encryptionKey = env.PLAID_TOKEN_ENCRYPTION_KEY?.trim()
  if (env.REAL_BANK_TRIAL_CONFIRMED?.trim() !== 'yes' || !env.BANK_VAULT ||
      !env.PLAID_CLIENT_ID?.trim() || !env.PLAID_SECRET?.trim() ||
      !validKey(ownerKey) || !validKey(encryptionKey) || ownerKey === encryptionKey) {
    return reply(503, { error: 'real_banks_disabled' })
  }

  if (path === '/session') {
    const key = req.headers.get('x-onelife-key') ?? ''
    return sameKey(key, ownerKey) ? reply(200, await issueSession(ownerKey)) : reply(401, { error: 'key' })
  }
  if (!(await validSession(req.headers.get('authorization'), ownerKey))) {
    return reply(401, { error: 'session_required' })
  }
  if (!['/connections', '/link-token', '/exchange', '/accounts', '/sync', '/remove'].includes(path)) {
    return reply(404, { error: 'not_allowed' })
  }

  let body: Record<string, unknown>
  try {
    const reader = req.body?.getReader()
    if (!reader) return reply(400, { error: 'bad_json' })
    const bytes = new Uint8Array(8192)
    let offset = 0
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (offset + chunk.value.length > bytes.length) {
        await reader.cancel()
        return reply(413, { error: 'too_large' })
      }
      bytes.set(chunk.value, offset)
      offset += chunk.value.length
    }
    const parsed: unknown = JSON.parse(decoder.decode(bytes.subarray(0, offset)))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return reply(400, { error: 'bad_json' })
    body = parsed as Record<string, unknown>
  } catch {
    return reply(400, { error: 'bad_json' })
  }

  try {
    const vault = env.BANK_VAULT.get(env.BANK_VAULT.idFromName('onelife-owner'))
    const storage = (id = '', method = 'GET', sealed?: string) =>
      vault.fetch(new Request('https://bank-vault.internal/' + id, { method, body: sealed }))

    // Reject client-supplied long-lived credentials on every endpoint.
    if ('access_token' in body || 'item_id' in body) return reply(400, { error: 'bad_request' })
    if (path === '/connections') {
      const response = await storage()
      if (!response.ok) throw new Error('Vault unavailable')
      return reply(200, { connections: await response.json() })
    }
    if (path === '/exchange') {
      const publicToken = str(body.public_token)
      if (!publicToken.startsWith('public-production-')) return reply(400, { error: 'bad_request' })

      const id = await exchangeId(publicToken)
      // Check that storage is available before consuming the one-time Plaid public token.
      const probe = await storage(id)
      if (probe.ok) return reply(200, { connection_id: id })
      if (probe.status !== 404) throw new Error('Vault unavailable')
      const exchanged = await plaid(env, fetcher, '/item/public_token/exchange', { public_token: publicToken })
      const token = str(exchanged.access_token)
      if (!token.startsWith('access-production-')) throw new Error('Invalid production token')
      try {
        const sealed = await sealToken(token, id, encryptionKey)
        const stored = await storage(id, 'PUT', sealed)
        if (!stored.ok) throw new Error('Vault unavailable')
      } catch (error) {
        // If the write acknowledgement was lost, confirm storage before touching the Plaid Item.
        const recovered = await storage(id).catch(() => null)
        if (recovered?.status === 404) {
          await plaid(env, fetcher, '/item/remove', { access_token: token }).catch(() => undefined)
        }
        if (!recovered?.ok) throw error
      }
      return reply(200, { connection_id: id })
    }

    const id = body.connection_id
    let token: string | undefined
    if (id !== undefined) {
      if (!isConnectionId(id)) return reply(400, { error: 'bad_request' })
      const stored = await storage(id)
      if (stored.status === 404) return reply(404, { error: 'connection_not_found' })
      if (!stored.ok) throw new Error('Vault unavailable')
      token = await openToken(await stored.text(), id, encryptionKey)
    }
    if (path === '/link-token') {
      const data = await plaid(env, fetcher, '/link/token/create', {
        client_name: 'OneLife',
        user: { client_user_id: 'onelife-owner' },
        country_codes: ['US'],
        language: 'en',
        redirect_uri: env.OAUTH_REDIRECT_URI,
        ...(token ? { access_token: token } : { products: ['transactions'], transactions: { days_requested: 730 } }),
      })
      const linkToken = str(data.link_token)
      if (!linkToken.startsWith('link-production-')) throw new Error('Invalid Link token')
      return reply(200, { link_token: linkToken })
    }
    if (!token || !isConnectionId(id)) return reply(400, { error: 'bad_request' })
    if (path === '/accounts') {
      return reply(200, accounts(await plaid(env, fetcher, '/accounts/get', { access_token: token })))
    }
    if (path === '/sync') {
      const cursor = str(body.cursor, 2000)
      const data = await plaid(env, fetcher, '/transactions/sync', {
        access_token: token,
        count: 500,
        ...(cursor ? { cursor } : {}),
      })
      return reply(200, syncPage(data))
    }

    try {
      await plaid(env, fetcher, '/item/remove', { access_token: token })
    } catch (error) {
      if (!(error instanceof PlaidError) || error.message !== 'ITEM_NOT_FOUND') throw error
    }
    if (!(await storage(id, 'DELETE')).ok) throw new Error('Vault unavailable')
    return reply(200, { removed: true })
  } catch (error) {
    if (error instanceof PlaidError) return reply(error.status, { error: 'plaid', error_code: error.message })
    return reply(502, { error: 'bank_service_unavailable' })
  }
}
