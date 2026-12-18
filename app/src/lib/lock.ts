import type { OneLifeDB } from '../db/schema'
import { fromB64url, toB64url } from './encoding'

/**
 * Face ID app lock using a passkey that is created and verified entirely on this device.
 * There's no server: the public key is kept in IndexedDB and assertions are verified with WebCrypto.
 * This is a privacy screen for someone holding your unlocked phone, not protection against an
 * attacker with full access to the device; iOS device encryption protects the data at rest.
 */

const ES256 = -7

export async function lockSupported(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) return false
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
  } catch {
    return false
  }
}

export async function setUpLock(database: OneLifeDB): Promise<void> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { name: 'OneLife' }, // rp.id defaults to this site's hostname
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: 'onelife',
        displayName: 'OneLife',
      },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [{ type: 'public-key', alg: ES256 }],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'required',
      },
      attestation: 'none',
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null
  if (!cred) throw new Error('Passkey setup was cancelled.')
  const res = cred.response as AuthenticatorAttestationResponse
  const spki = res.getPublicKey()
  if (!spki || res.getPublicKeyAlgorithm() !== ES256) {
    throw new Error('This device returned an unsupported passkey type.')
  }
  await database.lock.put({
    id: 'primary',
    credentialId: toB64url(cred.rawId),
    publicKey: toB64url(spki),
    alg: ES256,
    createdAt: new Date().toISOString(),
  })
}

/** Ask for Face ID / Touch ID / passcode and verify the result locally. */
export async function unlock(database: OneLifeDB): Promise<boolean> {
  const row = await database.lock.get('primary')
  if (!row) return true
  const challenge = crypto.getRandomValues(new Uint8Array(32))
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [{ type: 'public-key', id: fromB64url(row.credentialId) }],
      userVerification: 'required',
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null
  if (!cred) return false
  const res = cred.response as AuthenticatorAssertionResponse
  const ok = await verifyAssertion({
    publicKeySpki: fromB64url(row.publicKey),
    authenticatorData: new Uint8Array(res.authenticatorData),
    clientDataJSON: new Uint8Array(res.clientDataJSON),
    signature: new Uint8Array(res.signature),
    expectedChallenge: challenge,
    expectedOrigin: location.origin,
  })
  if (ok) await database.lock.update('primary', { lastUsedAt: new Date().toISOString() })
  return ok
}

export async function removeLock(database: OneLifeDB) {
  await database.lock.delete('primary')
}

export interface AssertionInput {
  publicKeySpki: Uint8Array<ArrayBuffer>
  authenticatorData: Uint8Array<ArrayBuffer>
  clientDataJSON: Uint8Array<ArrayBuffer>
  signature: Uint8Array<ArrayBuffer> // DER-encoded ECDSA
  expectedChallenge: Uint8Array
  expectedOrigin: string
}

/** Verify a WebAuthn ES256 assertion: client data, user-verified flag, and signature. */
export async function verifyAssertion(a: AssertionInput): Promise<boolean> {
  let client: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean }
  try {
    client = JSON.parse(new TextDecoder().decode(a.clientDataJSON))
  } catch {
    return false
  }
  if (client.type !== 'webauthn.get') return false
  if (client.challenge !== toB64url(a.expectedChallenge)) return false
  if (client.origin !== a.expectedOrigin || client.crossOrigin) return false
  if (a.authenticatorData.length < 37) return false
  const rpId = new URL(a.expectedOrigin).hostname
  const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)))
  if (!rpIdHash.every((byte, index) => byte === a.authenticatorData[index])) return false
  const flags = a.authenticatorData[32]
  const userPresent = (flags & 0x01) !== 0
  const userVerified = (flags & 0x04) !== 0
  if (!userPresent || !userVerified) return false

  const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', a.clientDataJSON))
  const signed = new Uint8Array(a.authenticatorData.length + clientHash.length)
  signed.set(a.authenticatorData)
  signed.set(clientHash, a.authenticatorData.length)

  let raw: Uint8Array<ArrayBuffer>
  try {
    raw = derToRaw(a.signature)
  } catch {
    return false
  }
  const key = await crypto.subtle.importKey(
    'spki',
    a.publicKeySpki,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  )
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw, signed)
}

/** Convert a DER ECDSA signature to the 64-byte r||s form WebCrypto expects. */
export function derToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> {
  let i = 0
  if (der[i++] !== 0x30) throw new Error('bad DER')
  if (der[i] & 0x80) i += 1 + (der[i] & 0x7f)
  else i += 1
  const readInt = () => {
    if (der[i++] !== 0x02) throw new Error('bad DER int')
    const len = der[i++]
    let v = der.slice(i, i + len)
    i += len
    while (v.length > 32 && v[0] === 0) v = v.slice(1)
    if (v.length > 32) throw new Error('bad DER int length')
    const out = new Uint8Array(32)
    out.set(v, 32 - v.length)
    return out
  }
  const r = readInt()
  const s = readInt()
  const raw = new Uint8Array(64)
  raw.set(r)
  raw.set(s, 32)
  return raw
}
