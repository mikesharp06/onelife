import { describe, expect, it } from 'vitest'
import { derToRaw, verifyAssertion } from '../src/lib/lock'
import { toB64url } from '../src/lib/encoding'

// Build a synthetic WebAuthn assertion the way an authenticator would, then verify it.
function rawToDer(raw: Uint8Array) {
  const int = (b: Uint8Array) => {
    let v = Array.from(b)
    while (v.length > 1 && v[0] === 0) v = v.slice(1)
    if (v[0] & 0x80) v = [0, ...v]
    return [0x02, v.length, ...v]
  }
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))]
  return new Uint8Array([0x30, body.length, ...body])
}

async function makeAssertion(opts: { flags?: number; origin?: string; type?: string; rpId?: string } = {}) {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', keys.publicKey))
  const challenge = crypto.getRandomValues(new Uint8Array(32))
  const origin = 'https://onelife-example.github.io'
  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({
      type: opts.type ?? 'webauthn.get',
      challenge: toB64url(challenge),
      origin: opts.origin ?? origin,
    }),
  )
  const authenticatorData = new Uint8Array(37)
  const rpId = opts.rpId ?? new URL(origin).hostname
  authenticatorData.set(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId))))
  authenticatorData[32] = opts.flags ?? 0x05 // UP + UV
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON))
  const signed = new Uint8Array([...authenticatorData, ...hash])
  const raw = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, signed),
  )
  return {
    publicKeySpki: spki,
    authenticatorData,
    clientDataJSON,
    signature: rawToDer(raw),
    expectedChallenge: challenge,
    expectedOrigin: origin,
  }
}

describe('passkey lock verification', () => {
  it('accepts a valid, user-verified assertion', async () => {
    expect(await verifyAssertion(await makeAssertion())).toBe(true)
  })

  it('rejects when the user was not verified (no Face ID / passcode)', async () => {
    expect(await verifyAssertion(await makeAssertion({ flags: 0x01 }))).toBe(false)
  })

  it('rejects a different origin or ceremony type', async () => {
    expect(await verifyAssertion(await makeAssertion({ origin: 'https://evil.example' }))).toBe(
      false,
    )
    expect(await verifyAssertion(await makeAssertion({ type: 'webauthn.create' }))).toBe(false)
    expect(await verifyAssertion(await makeAssertion({ rpId: 'another.example' }))).toBe(false)
  })

  it('rejects a replayed challenge', async () => {
    const a = await makeAssertion()
    expect(await verifyAssertion({ ...a, expectedChallenge: new Uint8Array(32) })).toBe(false)
  })

  it('rejects a tampered signature', async () => {
    const a = await makeAssertion()
    a.authenticatorData[33] ^= 0xff
    expect(await verifyAssertion(a)).toBe(false)
  })

  it('converts DER signatures with leading-zero padding', () => {
    const raw = new Uint8Array(64).fill(0x80)
    expect(Array.from(derToRaw(rawToDer(raw)))).toEqual(Array.from(raw))
  })
})
