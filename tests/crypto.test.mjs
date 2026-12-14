import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  deriveKey,
  deriveKeyFor,
  encryptWithKey,
  decryptWithKey,
  newSalt,
  scorePassword,
  WrongPasswordError,
  CorruptVaultError,
  CorruptDataError,
  seal,
  unseal,
  KDF_PARAMS
} from '../src/main/crypto.ts'

// Onboarding derives a key per attempt, so keep the test params cheap.
// The lowest cost a vault file may declare; anything cheaper is refused.
const FAST = { N: 32768, r: 8, p: 1, keyLength: 32 }

async function blobFor(password, plaintext) {
  const salt = newSalt()
  const kdf = { name: 'scrypt', ...FAST, salt: salt.toString('base64') }
  const key = await deriveKey(password, salt, FAST)
  return { blob: encryptWithKey(key, plaintext, kdf), kdf }
}

test('round-trips a payload through encrypt and decrypt', async () => {
  const secret = 'gravity drift ocean ...'
  const { blob, kdf } = await blobFor('correct horse battery staple', secret)
  const key = await deriveKeyFor('correct horse battery staple', kdf)
  assert.equal(decryptWithKey(key, blob), secret)
})

test('rejects the wrong password without revealing anything', async () => {
  const { blob, kdf } = await blobFor('right-password-1!', 'seed words here')
  const wrongKey = await deriveKeyFor('wrong-password-1!', kdf)
  assert.throws(() => decryptWithKey(wrongKey, blob), WrongPasswordError)
})

test('detects a tampered ciphertext as corruption, not a bad password', async () => {
  const { blob, kdf } = await blobFor('right-password-1!', 'seed words here')
  const bytes = Buffer.from(blob.ciphertext, 'base64')
  bytes[0] ^= 0xff
  const tampered = { ...blob, ciphertext: bytes.toString('base64') }
  const key = await deriveKeyFor('right-password-1!', kdf)
  assert.throws(() => decryptWithKey(key, tampered), CorruptVaultError)
})

test('derives a distinct key for each salt', async () => {
  const a = await deriveKey('same-password', newSalt(), FAST)
  const b = await deriveKey('same-password', newSalt(), FAST)
  assert.notEqual(a.toString('hex'), b.toString('hex'))
})

test('normalises unicode so a password types the same on every platform', async () => {
  // "é" as one codepoint vs. e + combining accent.
  const salt = newSalt()
  const composed = await deriveKey('café-Passw0rd!', salt, FAST)
  const decomposed = await deriveKey('café-Passw0rd!', salt, FAST)
  assert.equal(composed.toString('hex'), decomposed.toString('hex'))
})

test('scores passwords against the onboarding bar', () => {
  assert.equal(scorePassword('password').score, 0)
  assert.equal(scorePassword('short1!A').score, 0)
  assert.ok(scorePassword('Tr0ubad0ur&Bits').score >= 2)
  assert.equal(scorePassword('Tr0ubad0ur&Bits-Are-Long').label, 'Excellent')
  assert.ok(scorePassword('alllowercase').problems.length > 0)
})

test('ships production KDF parameters that are actually expensive', () => {
  assert.ok(KDF_PARAMS.N >= 1 << 16, 'scrypt N must stay high enough to matter')
  assert.equal(KDF_PARAMS.keyLength, 32)
})

test('refuses a GCM tag cut short, or an IV of the wrong length', async () => {
  const { blob, kdf } = await blobFor('correct horse', 'secret')
  const key = await deriveKeyFor('correct horse', kdf)
  assert.equal(decryptWithKey(key, blob), 'secret')
  const shortTag = { ...blob, authTag: Buffer.from(blob.authTag, 'base64').subarray(0, 4).toString('base64') }
  assert.throws(() => decryptWithKey(key, shortTag), CorruptVaultError)
  assert.throws(() => decryptWithKey(key, { ...blob, iv: Buffer.alloc(16).toString('base64') }), CorruptVaultError)
  assert.throws(() => decryptWithKey(key, { ...blob, iv: undefined }), CorruptVaultError)

  const dataKey = Buffer.alloc(32, 7)
  const sealed = seal(dataKey, 'holdings')
  assert.equal(unseal(dataKey, sealed), 'holdings')
  const cut = { ...sealed, authTag: Buffer.from(sealed.authTag, 'base64').subarray(0, 8).toString('base64') }
  assert.throws(() => unseal(dataKey, cut), CorruptDataError)
  assert.throws(() => unseal(dataKey, { ...sealed, ciphertext: 5 }), CorruptDataError)
})

test('every seal uses a fresh IV', () => {
  const key = Buffer.alloc(32, 1)
  const ivs = new Set(Array.from({ length: 200 }, () => seal(key, 'same').iv))
  assert.equal(ivs.size, 200)
})
