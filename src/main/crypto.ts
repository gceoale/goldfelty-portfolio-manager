import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual
} from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number }
) => Promise<Buffer>

/**
 * scrypt parameters. N = 2^17 puts a single guess at roughly 150 ms and 128 MB
 * on a modern laptop, which is the point: it is the only thing standing between
 * a stolen vault file and the seed phrase inside it.
 */
export const KDF_PARAMS = { N: 131072, r: 8, p: 1, keyLength: 32 } as const
const MAXMEM = 256 * 1024 * 1024
/** AES-256-GCM, with the standard 96-bit IV and full 128-bit tag. */
const IV_BYTES = 12
const TAG_BYTES = 16

export interface KdfDescriptor {
  name: 'scrypt'
  N: number
  r: number
  p: number
  keyLength: number
  salt: string
}

export interface EncryptedBlob {
  version: 1
  kdf: KdfDescriptor
  cipher: 'aes-256-gcm'
  iv: string
  authTag: string
  ciphertext: string
  checksum: string
}

export function newSalt(): Buffer {
  return randomBytes(32)
}

export async function deriveKey(password: string, salt: Buffer, params = KDF_PARAMS): Promise<Buffer> {
  return scrypt(password.normalize('NFKC'), salt, params.keyLength, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: MAXMEM
  })
}

/**
 * KDF parameters come from the vault file, so they are checked before use. A
 * file edited to N=2 would otherwise turn every later password change into
 * a near-free guess for whoever edited it, and a huge N would hang the app.
 */
export function assertSaneKdf(kdf: KdfDescriptor): void {
  const salt = Buffer.from(String(kdf?.salt ?? ''), 'base64')
  const ok =
    kdf?.name === 'scrypt' &&
    Number.isInteger(kdf.N) && kdf.N >= 2 ** 15 && kdf.N <= 2 ** 20 && (kdf.N & (kdf.N - 1)) === 0 &&
    kdf.r === 8 &&
    Number.isInteger(kdf.p) && kdf.p >= 1 && kdf.p <= 4 &&
    kdf.keyLength === 32 &&
    salt.length >= 16
  if (!ok) throw new CorruptVaultError()
}

export async function deriveKeyFor(password: string, kdf: KdfDescriptor): Promise<Buffer> {
  assertSaneKdf(kdf)
  return scrypt(password.normalize('NFKC'), Buffer.from(kdf.salt, 'base64'), kdf.keyLength, {
    N: kdf.N,
    r: kdf.r,
    p: kdf.p,
    maxmem: MAXMEM
  })
}

export function encryptWithKey(key: Buffer, plaintext: string, kdf: KdfDescriptor): EncryptedBlob {
  // A fresh random 96-bit IV per write. Each key encrypts few enough files
  // over its life that a repeat is not a practical concern.
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES })
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return {
    version: 1,
    kdf,
    cipher: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    checksum: sha256(ciphertext)
  }
}

export class WrongPasswordError extends Error {
  code = 'WRONG_PASSWORD'
  constructor() {
    super('Incorrect password.')
  }
}

export class CorruptVaultError extends Error {
  code = 'CORRUPT_VAULT'
  constructor() {
    super('The vault file is damaged and could not be read.')
  }
}

/**
 * The IV and tag exactly as this file writes them, or null. Without a fixed
 * tag length, some Node versions accept a GCM tag cut down to 4 bytes, which
 * would make a forged file far easier to get accepted.
 */
function gcmParts(blob: { iv?: unknown; authTag?: unknown; ciphertext?: unknown }): { iv: Buffer; tag: Buffer; ciphertext: Buffer } | null {
  if (typeof blob?.iv !== 'string' || typeof blob.authTag !== 'string' || typeof blob.ciphertext !== 'string') return null
  const iv = Buffer.from(blob.iv, 'base64')
  const tag = Buffer.from(blob.authTag, 'base64')
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null
  return { iv, tag, ciphertext: Buffer.from(blob.ciphertext, 'base64') }
}

export function decryptWithKey(key: Buffer, blob: EncryptedBlob): string {
  const parts = gcmParts(blob)
  if (!parts || blob.cipher !== 'aes-256-gcm') throw new CorruptVaultError()
  const { iv, tag, ciphertext } = parts
  if (blob.checksum !== sha256(ciphertext)) throw new CorruptVaultError()
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES })
  decipher.setAuthTag(tag)
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    // A GCM tag mismatch means either a wrong key or tampering; the checksum
    // above already ruled out accidental corruption, so report a bad password.
    throw new WrongPasswordError()
  }
}

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

/** Overwrite key material in place so it does not linger in the heap. */
export function wipe(buf: Buffer | null | undefined): void {
  if (buf && buf.length) buf.fill(0)
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4
  label: 'Too weak' | 'Weak' | 'Fair' | 'Strong' | 'Excellent'
  problems: string[]
}

const COMMON = new Set([
  'password', 'password1', '12345678', '123456789', 'qwertyui', 'letmein1',
  'iloveyou', 'admin123', 'welcome1', 'passw0rd', 'goldfelty', 'bitcoin1'
])

export function scorePassword(password: string): PasswordStrength {
  const problems: string[] = []
  if (password.length < 10) problems.push('Use at least 10 characters.')
  if (!/[a-z]/.test(password)) problems.push('Add a lowercase letter.')
  if (!/[A-Z]/.test(password)) problems.push('Add an uppercase letter.')
  if (!/[0-9]/.test(password)) problems.push('Add a number.')
  if (!/[^A-Za-z0-9]/.test(password)) problems.push('Add a symbol.')
  if (COMMON.has(password.toLowerCase())) problems.push('This password is too common.')
  if (/^(.)\1+$/.test(password)) problems.push('Do not repeat a single character.')

  let score = 0
  if (password.length >= 10) score++
  if (password.length >= 16) score++
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++
  if (/[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password)) score++
  if (COMMON.has(password.toLowerCase()) || password.length < 10) score = 0

  const labels = ['Too weak', 'Weak', 'Fair', 'Strong', 'Excellent'] as const
  return { score: score as 0 | 1 | 2 | 3 | 4, label: labels[score], problems }
}

/** Minimum bar enforced at onboarding and when changing the password. */
export const MIN_PASSWORD_SCORE = 2

/**
 * Sealing for data files encrypted under a key that already exists, as
 * opposed to one stretched from a password. The local store uses this with
 * the data key the vault hands over on unlock.
 */
export interface SealedBlob {
  version: 1
  cipher: 'aes-256-gcm'
  iv: string
  authTag: string
  ciphertext: string
}

export class CorruptDataError extends Error {
  code = 'CORRUPT_DATA'
  constructor() {
    super('Goldfelty’s data file is damaged and could not be read.')
  }
}

export function seal(key: Buffer, plaintext: string): SealedBlob {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES })
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return {
    version: 1,
    cipher: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64')
  }
}

export function unseal(key: Buffer, blob: SealedBlob): string {
  const parts = gcmParts(blob)
  if (!parts || blob.cipher !== 'aes-256-gcm') throw new CorruptDataError()
  const decipher = createDecipheriv('aes-256-gcm', key, parts.iv, { authTagLength: TAG_BYTES })
  decipher.setAuthTag(parts.tag)
  try {
    return Buffer.concat([decipher.update(parts.ciphertext), decipher.final()]).toString('utf8')
  } catch {
    // The key comes from the vault, so a tag failure here means the file was
    // altered or damaged, not that anybody typed something wrong.
    throw new CorruptDataError()
  }
}
