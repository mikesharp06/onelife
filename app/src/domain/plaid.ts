import { getMeta, setMeta, type AccountRow, type IntegrationRow, type OneLifeDB } from '../db/schema'
import { BANK_KEY_META, decryptSecret, encryptSecret } from '../lib/secrets'
import { applyDelta, forgetEnrollment, upsertAccounts, type AccountInput, type TxnInput } from './bank'
import { endBankSession, getBankSession, REAL_BANK_PROXY_URL } from '../lib/bankSession'

/**
 * Plaid bank sync through the OneLife Worker. Production uses opaque connection IDs.
 * Never log amounts, merchants, descriptions or tokens from here.
 */

declare const __BANK_SANDBOX_PROXY_URL__: string
export const BANK_PROXY_URL = __BANK_SANDBOX_PROXY_URL__
export const SOURCE = 'plaid-sandbox'
export const REAL_BANK_SOURCE = 'plaid-live'
export const LINK_TOKEN_KEY = 'onelife.plaidLinkToken' // sessionStorage during Link OAuth
export const AUTO_SYNC_MS = 6 * 3_600_000
const nowIso = () => new Date().toISOString()
export const usesRealBankProxy = (db: OneLifeDB) => db.name === 'onelife' && !!REAL_BANK_PROXY_URL
export const isRealBankConnection = (row: IntegrationRow) => row.provider.startsWith(REAL_BANK_SOURCE + ':')
const isSandboxConnection = (row: IntegrationRow) => row.provider.startsWith(SOURCE + ':')
const connectionId = (row: IntegrationRow) => row.provider.slice(row.provider.indexOf(':') + 1)
const bankSource = (row: IntegrationRow) => row.provider.slice(0, row.provider.indexOf(':'))
const validConnectionId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value)

export class BankError extends Error {
  code: string
  constructor(code: string, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

// ---------- Proxy settings ----------
export async function saveProxySettings(db: OneLifeDB, key: string) {
  if (!BANK_PROXY_URL) throw new BankError('not_configured', 'This build has no Sandbox proxy.')
  if (!/^[0-9a-f]{64}$/.test(key.trim())) throw new BankError('bad_key', 'Enter the 64-character Sandbox app key.')
  await setMeta(db, BANK_KEY_META, await encryptSecret(db, key.trim()))
}

export async function proxyConfigured(db: OneLifeDB) {
  if (usesRealBankProxy(db)) return !!getBankSession()
  return !!BANK_PROXY_URL && !!(await getMeta<string | null>(db, BANK_KEY_META, null))
}

async function call<T>(db: OneLifeDB, path: string, body: Record<string, unknown>): Promise<T> {
  const live = usesRealBankProxy(db)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (live) {
    const session = getBankSession()
    if (!session) throw new BankError('session_required', 'Unlock bank sync in Settings first.')
    headers.authorization = 'Bearer ' + session
  } else {
    const keyCipher = await getMeta<string | null>(db, BANK_KEY_META, null)
    if (!BANK_PROXY_URL || !keyCipher) throw new BankError('not_configured', 'Set up the Sandbox proxy in Settings first.')
    headers['x-onelife-key'] = await decryptSecret(db, keyCipher)
  }
  let res: Response
  try {
    res = await fetch((live ? REAL_BANK_PROXY_URL + '/bank' : BANK_PROXY_URL + '/sandbox') + path, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      headers,
      body: JSON.stringify(body),
    })
  } catch {
    throw new BankError('offline', 'Couldn’t reach the bank proxy. Check your connection.')
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    const code = String(data.error_code ?? data.error ?? res.status)
    if (live && res.status === 401) endBankSession()
    const msg = code === 'key' ? 'The app key doesn’t match the Sandbox proxy.'
      : code === 'session_required' ? 'Your bank session expired. Unlock bank sync in Settings.'
      : code === 'real_banks_disabled' ? 'Real-bank sync is turned off on the Worker.'
      : undefined
    throw new BankError(code, msg)
  }
  return data as T
}

// ---------- Plaid shapes (only the fields we use) ----------
interface PlaidAccount {
  account_id: string
  name: string
  official_name?: string | null
  mask?: string | null
  type: string
  subtype?: string | null
  balances: { available: number | null; current: number | null; iso_currency_code: string | null }
}
interface PlaidTxn {
  transaction_id: string
  account_id: string
  amount: number // Plaid: positive = money out
  date: string
  name: string
  merchant_name?: string | null
  pending: boolean
  personal_finance_category?: { primary?: string } | null
}
interface SyncPage {
  added: PlaidTxn[]
  modified: PlaidTxn[]
  removed: { transaction_id: string }[]
  next_cursor: string
  has_more: boolean
}

export function mapAccount(a: PlaidAccount, institution: string, itemId: string, source = SOURCE): AccountInput {
  return {
    source,
    sourceRef: a.account_id,
    enrollmentId: itemId,
    institution,
    name: a.name || a.official_name || 'Account',
    type: a.type === 'depository' || a.type === 'credit' ? a.type : 'other',
    subtype: a.subtype ?? undefined,
    last4: a.mask ?? undefined,
    currency: a.balances.iso_currency_code ?? 'USD',
    available: a.balances.available ?? undefined,
    ledger: a.balances.current ?? undefined,
    balanceAt: nowIso(),
  }
}

export function mapTxn(t: PlaidTxn): TxnInput & { accountRef: string } {
  const cat = t.personal_finance_category?.primary
  return {
    accountRef: t.account_id,
    sourceRef: t.transaction_id,
    day: t.date,
    amount: -t.amount, // ours: negative = money out
    description: t.name,
    merchant: t.merchant_name ?? undefined,
    category: cat ? cat.toLowerCase().replace(/_/g, ' ') : undefined,
    status: t.pending ? 'pending' : 'posted',
  }
}

// ---------- Connections ----------
async function tokenFor(db: OneLifeDB, row: IntegrationRow) {
  if (!row.tokenCipher) throw new BankError('no_token')
  const token = await decryptSecret(db, row.tokenCipher)
  if (!token.startsWith('access-sandbox-')) throw new BankError('sandbox_only')
  return token
}

async function connectionRequest(db: OneLifeDB, row: IntegrationRow): Promise<Record<string, string>> {
  if (isRealBankConnection(row) && usesRealBankProxy(db)) return { connection_id: connectionId(row) }
  if (isSandboxConnection(row) && !usesRealBankProxy(db)) return { access_token: await tokenFor(db, row) }
  throw new BankError('disconnected', 'This bank connection is disconnected.')
}

export async function restoreRealConnections(db: OneLifeDB) {
  if (!usesRealBankProxy(db)) return
  const { connections } = await call<{ connections: string[] }>(db, '/connections', {})
  if (!Array.isArray(connections) || !connections.every(validConnectionId)) throw new BankError('bad_response')
  await db.transaction('rw', [db.integration, db.account], async () => {
    const available = new Set(connections.map((id) => `${REAL_BANK_SOURCE}:${id}`))
    const local = (await db.integration.toArray()).filter(isRealBankConnection)
    for (const row of local) {
      if (!available.delete(row.provider)) {
        await db.integration.update(row.provider, { status: 'disconnected' })
        await db.account.where('enrollmentId').equals(connectionId(row))
          .filter((account) => account.source === REAL_BANK_SOURCE).modify({ status: 'disconnected' })
      } else if (row.status === 'disconnected') {
        await db.integration.update(row.provider, { status: 'connected' })
      }
    }
    await db.integration.bulkAdd([...available].map((provider) => ({
      provider, status: 'connected', label: 'Bank',
    })))
  })
}

/** A Link token for a new connection, or for re-login (update mode) on an existing one. */
export async function createLinkToken(db: OneLifeDB, redirectUri?: string, providerId?: string) {
  const row = providerId ? await db.integration.get(providerId) : undefined
  if (providerId && !row) throw new BankError('unknown_connection')
  const body: Record<string, unknown> = redirectUri ? { redirect_uri: redirectUri } : {}
  if (row) Object.assign(body, await connectionRequest(db, row))
  const r = await call<{ link_token: string }>(db, '/link-token', body)
  return r.link_token
}

async function fetchAccounts(db: OneLifeDB, row: IntegrationRow, request: Record<string, string>) {
  const r = await call<{ accounts: PlaidAccount[] }>(db, '/accounts', request)
  return r.accounts.map((a) => mapAccount(a, row.label ?? 'Bank', connectionId(row), bankSource(row)))
}

/** Finish Plaid Link using the proxy's opaque ID in production. */
export async function completeLink(db: OneLifeDB, publicToken: string, institution?: string) {
  if (usesRealBankProxy(db)) {
    if (!publicToken.startsWith('public-production-')) throw new BankError('bad_token')
    const r = await call<{ connection_id: string }>(db, '/exchange', { public_token: publicToken })
    if (!validConnectionId(r.connection_id)) throw new BankError('bad_response')
    const provider = `${REAL_BANK_SOURCE}:${r.connection_id}`
    await db.transaction('rw', db.integration, async () => {
      const existing = await db.integration.get(provider)
      await db.integration.put({ ...existing, provider, status: 'connected', label: institution || existing?.label || 'Bank' })
    })
    await syncConnection(db, provider)
    return provider
  }
  if (!publicToken.startsWith('public-sandbox-')) throw new BankError('sandbox_only')
  const r = await call<{ access_token: string; item_id: string }>(db, '/exchange', { public_token: publicToken })
  if (!r.access_token?.startsWith('access-sandbox-')) throw new BankError('sandbox_only')
  const row: IntegrationRow = {
    provider: `${SOURCE}:${r.item_id}`,
    status: 'connected',
    label: institution || 'Bank',
    tokenCipher: await encryptSecret(db, r.access_token),
  }
  await db.integration.put(row)
  await syncConnection(db, row.provider)
  return row.provider
}

/** After re-login in update mode: mark healthy and sync. */
export async function completeRelink(db: OneLifeDB, providerId: string) {
  await db.integration.update(providerId, { status: 'connected' })
  await syncConnection(db, providerId)
}

/** Pull balances and every transaction change since the last cursor. */
async function fetchSyncPages(db: OneLifeDB, request: Record<string, string>, startCursor?: string) {
  const pages: SyncPage[] = []
  let cursor = startCursor
  for (let page = 0; page < 50; page++) {
    const result = await call<SyncPage>(db, '/sync', { ...request, ...(cursor ? { cursor } : {}) })
    pages.push(result)
    cursor = result.next_cursor
    if (!result.has_more) return { pages, cursor }
  }
  throw new BankError('page_limit', 'The bank returned more updates than OneLife can apply in one refresh.')
}

export async function syncConnection(db: OneLifeDB, providerId: string) {
  const row = await db.integration.get(providerId)
  if (!row || row.status === 'disconnected') throw new BankError('unknown_connection')
  const request = await connectionRequest(db, row)
  try {
    const { pages, cursor } = await fetchSyncPages(db, request, row.cursor).catch((error: unknown) => {
      if (error instanceof BankError && error.code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION') {
        return fetchSyncPages(db, request, row.cursor)
      }
      throw error
    })
    const accounts = await fetchAccounts(db, row, request)
    return await db.transaction('rw', [db.integration, db.account, db.txn], async () => {
      const current = await db.integration.get(providerId)
      if (!current || current.status === 'disconnected' || current.tokenCipher !== row.tokenCipher || current.cursor !== row.cursor ||
          current.lastSyncAt !== row.lastSyncAt) return { added: 0 }
      await upsertAccounts(db, accounts)
      let added = 0
      for (const page of pages) {
        const delta = await applyDelta(db, bankSource(row), [...page.added, ...page.modified].map(mapTxn),
          page.removed.map((item) => item.transaction_id))
        added += delta.added
      }
      await db.integration.update(providerId, { cursor, status: 'connected', lastSyncAt: nowIso() })
      return { added }
    })
  } catch (e) {
    const code = e instanceof BankError ? e.code : 'unknown'
    if (code === 'session_required') throw e
    const reauth = code === 'ITEM_LOGIN_REQUIRED' || code === 'PENDING_EXPIRATION'
    // Only the error code is recorded: never amounts, merchants or tokens.
    await db.transaction('rw', db.integration, async () => {
      const current = await db.integration.get(providerId)
      if (!current || current.status === 'disconnected' || current.cursor !== row.cursor || current.lastSyncAt !== row.lastSyncAt ||
          current.tokenCipher !== row.tokenCipher) return
      const errorLog = [...(current.errorLog ?? []), { at: nowIso(), message: code }].slice(-10)
      await db.integration.update(providerId, { status: reauth ? 'needs_reauth' : 'error', errorLog })
    })
    throw e
  }
}

export async function bankConnections(db: OneLifeDB) {
  return (await db.integration.toArray()).filter((r) =>
    isSandboxConnection(r) || isRealBankConnection(r) || r.provider.startsWith('plaid:'))
}

/** Sync every connection; with `staleOnly`, only those not synced in the last 6 hours. */
export async function syncAll(db: OneLifeDB, staleOnly = false) {
  if (!(await proxyConfigured(db))) return { synced: 0, failed: 0 }
  let synced = 0
  let failed = 0
  for (const row of await bankConnections(db)) {
    const available = usesRealBankProxy(db) ? isRealBankConnection(row) : isSandboxConnection(row) && !!row.tokenCipher
    if (!available || row.status === 'needs_reauth' || row.status === 'disconnected') continue
    if (staleOnly && row.lastSyncAt && Date.now() - Date.parse(row.lastSyncAt) < AUTO_SYNC_MS) continue
    try {
      await syncConnection(db, row.provider)
      synced++
    } catch {
      failed++
    }
  }
  return { synced, failed }
}

/** Revoke Plaid's access (best effort), delete the token, then keep or delete the data. */
export async function disconnect(db: OneLifeDB, providerId: string, keepTransactions: boolean) {
  const row = await db.integration.get(providerId)
  if (!row) return { revoked: false }
  let revoked = false
  if (isRealBankConnection(row) && row.status !== 'disconnected') {
    // Keep the local row for retry if server revocation has not succeeded.
    try {
      await call(db, '/remove', await connectionRequest(db, row))
    } catch (error) {
      if (!(error instanceof BankError) || error.code !== 'connection_not_found') throw error
    }
    revoked = true
  } else if (isSandboxConnection(row) && row.tokenCipher) {
    try {
      await call(db, '/remove', { access_token: await tokenFor(db, row) })
      revoked = true
    } catch {
      // Still forget locally. Sandbox connections can be removed from the Plaid dashboard.
    }
  }
  await db.transaction('rw', [db.integration, db.account, db.txn], async () => {
    await db.integration.delete(providerId)
    await forgetEnrollment(db, connectionId(row), keepTransactions, bankSource(row))
  })
  return { revoked }
}

export function accountsByInstitution(accounts: AccountRow[]) {
  const groups = new Map<string, AccountRow[]>()
  for (const a of accounts) groups.set(a.institution, [...(groups.get(a.institution) ?? []), a])
  return groups
}
