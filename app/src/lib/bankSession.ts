declare const __BANK_REAL_PROXY_URL__: string

export const REAL_BANK_PROXY_URL = __BANK_REAL_PROXY_URL__
const sessionStorageKey = 'onelife.bankSession:' + REAL_BANK_PROXY_URL
const listeners = new Set<() => void>()
let expiryTimer: ReturnType<typeof setTimeout> | undefined

interface Session {
  session: string
  expires_at: number
}

export function getBankSession(): string {
  const saved = sessionStorage.getItem(sessionStorageKey)
  if (!saved) return ''
  try {
    const data = JSON.parse(saved) as Partial<Session>
    if (typeof data.session === 'string' && typeof data.expires_at === 'number' &&
        Date.now() < data.expires_at * 1000) return data.session
  } catch {
    // Discard malformed stored sessions on the next sign-in.
  }
  return ''
}

export function subscribeBankSession(listener: () => void) {
  listeners.add(listener)
  // On an OAuth return this script may have reloaded. Re-arm the expiry notification.
  if (!expiryTimer && getBankSession()) {
    const { expires_at } = JSON.parse(sessionStorage.getItem(sessionStorageKey)!) as Session
    expiryTimer = setTimeout(endBankSession, Math.max(0, expires_at * 1000 - Date.now()))
  }
  return () => { listeners.delete(listener) }
}

export function endBankSession() {
  clearTimeout(expiryTimer)
  expiryTimer = undefined
  sessionStorage.removeItem(sessionStorageKey)
  for (const listener of listeners) listener()
}

export async function startBankSession(key: string) {
  if (!REAL_BANK_PROXY_URL) throw new Error('This build has real-bank sync turned off.')
  key = key.trim()
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Enter the 64-character owner key.')
  const response = await fetch(REAL_BANK_PROXY_URL + '/bank/session', {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'x-onelife-key': key },
  })
  if (response.status === 503) throw new Error('Real-bank sync is turned off on the Worker.')
  if (!response.ok) throw new Error('The bank proxy could not verify the owner key.')
  const session = await response.json() as Partial<Session>
  if (typeof session.session !== 'string' || typeof session.expires_at !== 'number' ||
      !Number.isFinite(session.expires_at) || session.expires_at * 1000 <= Date.now() ||
      session.expires_at * 1000 > Date.now() + 31 * 60_000) {
    throw new Error('The bank proxy returned an invalid session.')
  }
  sessionStorage.setItem(sessionStorageKey, JSON.stringify(session))
  clearTimeout(expiryTimer)
  expiryTimer = setTimeout(endBankSession, session.expires_at * 1000 - Date.now())
  for (const listener of listeners) listener()
}
