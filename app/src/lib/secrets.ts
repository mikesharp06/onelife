import { getMeta, setMeta, type OneLifeDB } from '../db/schema'
import { fromB64url, toB64url } from './encoding'

// Integration secrets are encrypted with a non-extractable AES-GCM key in this browser.
// Scripts with access to this IndexedDB can still use the key to decrypt secrets.
const KEY_META = 'secrets.key'

async function getKey(database: OneLifeDB): Promise<CryptoKey> {
  const existing = await getMeta<CryptoKey | null>(database, KEY_META, null)
  if (existing) return existing
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  await setMeta(database, KEY_META, key)
  return key
}

export async function encryptSecret(database: OneLifeDB, plain: string): Promise<string> {
  const key = await getKey(database)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plain),
  )
  return `${toB64url(iv)}.${toB64url(ct)}`
}

export async function decryptSecret(database: OneLifeDB, cipher: string): Promise<string> {
  const key = await getKey(database)
  const [iv, ct] = cipher.split('.')
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64url(iv) },
    key,
    fromB64url(ct),
  )
  return new TextDecoder().decode(pt)
}

/** The bank proxy's app key, encrypted like a token. */
export const BANK_KEY_META = 'bank.keyCipher'

export const DEVICE_META_KEYS = new Set([KEY_META, BANK_KEY_META, 'bank.proxyUrl'])
