import { getMeta, setMeta, type AccountRow, type IntegrationRow, type OneLifeDB } from '../db/schema'
import { BANK_KEY_META, decryptSecret, encryptSecret } from '../lib/secrets'
import { applyDelta, forgetEnrollment, upsertAccounts, type AccountInput, type TxnInput } from './bank'

/**
 * Plaid through the OneLife bank proxy (worker/). The phone holds each connection's access token,
 * encrypted; the proxy adds Plaid's secret and only allows read calls. See decision 015.
 * Never log amounts, merchants, descriptions or tokens from here.
 */

export const SOURCE = 'plaid'
export const PROXY_URL_META = 'bank.proxyUrl'
export const LINK_TOKEN_KEY = 'onelife.plaidLinkToken' // localStorage, only during an OAuth round trip
export const AUTO_SYNC_MS = 6 * 3_600_000
const provider = (itemId: string) => `${SOURCE}:${itemId}`
const nowIso = () => new Date().toISOString()

export class BankError extends Error {
  code: string
  constructor(code: string, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

// ---------- Proxy settings ----------
export async function saveProxySettings(db: OneLifeDB, url: string, key: string) {
  const clean = url.trim().replace(/\/+$/, '')
  if (!/^https:\/\/[^\s/]+(\/.*)?$/.test(clean)) throw new BankError('bad_url', 'The address must start with https://')
  if (key.trim().length < 16) throw new BankError('bad_key', 'The app key looks too short.')
  await setMeta(db, PROXY_URL_META, clean)
  await setMeta(db, BANK_KEY_META, await encryptSecret(db, key.trim()))
}

export async function proxyConfigured(db: OneLifeDB) {
  return !!(await getMeta<string | null>(db, PROXY_URL_META, null)) && !!(await getMeta<string | null>(db, BANK_KEY_META, null))
}

async function call<T>(db: OneLifeDB, path: string, body: Record<string, unknown>): Promise<T> {
  const url = await getMeta<string | null>(db, PROXY_URL_META, null)
  const keyCipher = await getMeta<string | null>(db, BANK_KEY_META, null)
  if (!url || !keyCipher) throw new BankError('not_configured', 'Set up the bank proxy in Settings first.')
  let res: Response
  try {
    res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-onelife-key': await decryptSecret(db, keyCipher) },
      body: JSON.stringify(body),
    })
  } catch {
    throw new BankError('offline', 'Couldn’t reach the bank proxy. Check your connection.')
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    const code = String(data.error_code ?? data.error ?? res.status)
    const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    const msg =
      code === 'key' ? 'The app key doesn’t match the proxy.'
      : (text(data.display_message) ?? (text(data.error_message) ? `${code}: ${text(data.error_message)}` : undefined))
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

export function mapAccount(a: PlaidAccount, institution: string, itemId: string): AccountInput {
  return {
    source: SOURCE,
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
  return decryptSecret(db, row.tokenCipher)
}

/** A Link token for a new connection, or for re-login (update mode) on an existing one. */
export async function createLinkToken(db: OneLifeDB, redirectUri?: string, providerId?: string) {
  const row = providerId ? await db.integration.get(providerId) : undefined
  const body: Record<string, unknown> = redirectUri ? { redirect_uri: redirectUri } : {}
  if (row) body.access_token = await tokenFor(db, row)
  const r = await call<{ link_token: string }>(db, '/link-token', body)
  return r.link_token
}

async function refreshAccounts(db: OneLifeDB, row: IntegrationRow, token: string) {
  const itemId = row.provider.slice(SOURCE.length + 1)
  const r = await call<{ accounts: PlaidAccount[] }>(db, '/accounts', { access_token: token })
  await upsertAccounts(db, r.accounts.map((a) => mapAccount(a, row.label ?? 'Bank', itemId)))
}

/** Finish Plaid Link: exchange the one-time token, store the access token encrypted, first sync. */
export async function completeLink(db: OneLifeDB, publicToken: string, institution?: string) {
  const r = await call<{ access_token: string; item_id: string }>(db, '/exchange', { public_token: publicToken })
  const row: IntegrationRow = {
    provider: provider(r.item_id),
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
export async function syncConnection(db: OneLifeDB, providerId: string) {
  const row = await db.integration.get(providerId)
  if (!row) throw new BankError('unknown_connection')
  const token = await tokenFor(db, row)
  try {
    let cursor = row.cursor
    let added = 0
    for (let page = 0; page < 50; page++) {
      const r = await call<SyncPage>(db, '/sync', { access_token: token, ...(cursor ? { cursor } : {}) })
      const res = await applyDelta(db, SOURCE, [...r.added, ...r.modified].map(mapTxn), r.removed.map((x) => x.transaction_id))
      added += res.added
      cursor = r.next_cursor
      // Save progress after each page so an interrupted sync resumes instead of restarting.
      await db.integration.update(providerId, { cursor })
      if (!r.has_more) break
    }
    await refreshAccounts(db, row, token)
    await db.integration.update(providerId, { status: 'connected', lastSyncAt: nowIso() })
    return { added }
  } catch (e) {
    const code = e instanceof BankError ? e.code : 'unknown'
    const reauth = code === 'ITEM_LOGIN_REQUIRED' || code === 'PENDING_EXPIRATION'
    // Only the error code is recorded: never amounts, merchants or tokens.
    const errorLog = [...(row.errorLog ?? []), { at: nowIso(), message: code }].slice(-10)
    await db.integration.update(providerId, { status: reauth ? 'needs_reauth' : 'error', errorLog })
    throw e
  }
}

export async function bankConnections(db: OneLifeDB) {
  return (await db.integration.toArray()).filter((r) => r.provider.startsWith(`${SOURCE}:`))
}

/** Sync every connection; with `staleOnly`, only those not synced in the last 6 hours. */
export async function syncAll(db: OneLifeDB, staleOnly = false) {
  if (!(await proxyConfigured(db))) return { synced: 0, failed: 0 }
  let synced = 0
  let failed = 0
  for (const row of await bankConnections(db)) {
    if (row.status === 'needs_reauth') continue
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
  try {
    await call(db, '/remove', { access_token: await tokenFor(db, row) })
    revoked = true
  } catch {
    // Still forget locally; the user can remove it at my.plaid.com too.
  }
  await db.integration.delete(providerId)
  await forgetEnrollment(db, providerId.slice(SOURCE.length + 1), keepTransactions)
  return { revoked }
}

export function accountsByInstitution(accounts: AccountRow[]) {
  const groups = new Map<string, AccountRow[]>()
  for (const a of accounts) groups.set(a.institution, [...(groups.get(a.institution) ?? []), a])
  return groups
}
