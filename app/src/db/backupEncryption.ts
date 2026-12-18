import { fromB64url, toB64url } from '../lib/encoding'

// Version 1 uses PBKDF2-HMAC-SHA256 with 600,000 iterations and AES-256-GCM.
export const MIN_BACKUP_PASSPHRASE = 16
const encoder = new TextEncoder()
const context = encoder.encode('onelife:encrypted-backup:1')

export interface EncryptedBackup {
  app: 'onelife'
  encrypted: 1
  salt: string
  iv: string
  ciphertext: string
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, usage: KeyUsage) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

export async function encryptBackup(text: string, passphrase: string): Promise<EncryptedBackup> {
  if (passphrase.trim().length < MIN_BACKUP_PASSPHRASE) {
    throw new Error(`Use a passphrase of at least ${MIN_BACKUP_PASSPHRASE} characters.`)
  }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, 'encrypt')
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context },
    key,
    encoder.encode(text),
  )
  return { app: 'onelife', encrypted: 1, salt: toB64url(salt), iv: toB64url(iv), ciphertext: toB64url(ciphertext) }
}

export async function decryptBackup(file: Partial<EncryptedBackup>, passphrase: string) {
  if (file.encrypted !== 1) throw new Error('This encrypted backup uses an unsupported format.')
  try {
    if (typeof file.salt !== 'string' || typeof file.iv !== 'string' || typeof file.ciphertext !== 'string') {
      throw new Error()
    }
    const salt = fromB64url(file.salt)
    const iv = fromB64url(file.iv)
    const ciphertext = fromB64url(file.ciphertext)
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) throw new Error()
    const key = await deriveKey(passphrase, salt, 'decrypt')
    const cleartext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: context },
      key,
      ciphertext,
    )
    return new TextDecoder().decode(cleartext)
  } catch {
    throw new Error('Couldn’t unlock the backup. Check the passphrase or try another copy.')
  }
}
