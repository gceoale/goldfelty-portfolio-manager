import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkPassword, groupWallets, kindLabel, walletSummary, MIN_SETUP_SCORE } from '../src/renderer/src/lib/onboarding.ts'
import { scorePassword, MIN_PASSWORD_SCORE } from '../src/main/crypto.ts'

test('setup asks for the same password strength the main process enforces', () => {
  assert.equal(MIN_SETUP_SCORE, MIN_PASSWORD_SCORE)
})

test('password hint: the rule before typing, a check while scoring, the strength after', () => {
  assert.match(checkPassword('', '', null).hint, /At least 10 characters/)
  assert.equal(checkPassword('abc', '', null).hint, 'Checking…')

  const weak = checkPassword('short', '', scorePassword('short'))
  assert.equal(weak.strongEnough, false)
  assert.equal(weak.hint, 'Too weak. Use at least 10 characters.')

  // A common password is the first thing to fix, even though it's also short of symbols.
  const common = checkPassword('password1', '', scorePassword('password1'))
  assert.equal(common.hint, 'Too weak. This password is too common.')

  const fair = checkPassword('river-stone-lamp', '', scorePassword('river-stone-lamp'))
  assert.equal(fair.strongEnough, true)
  assert.match(fair.hint, /^Fair\. To make it stronger: add an uppercase letter\.$/)

  const best = 'River-Stone-Lamp-42'
  assert.equal(checkPassword(best, '', scorePassword(best)).hint, 'Excellent.')
})

test('a score for an older value counts as no score yet', () => {
  // `strength` is passed only when it was computed for `pw`; an empty field ignores any score.
  const r = checkPassword('', '', scorePassword('River-Stone-Lamp-42'))
  assert.equal(r.strongEnough, false)
  assert.match(r.hint, /At least 10 characters/)
})

test('mismatch shows only once the confirmation can no longer become a match', () => {
  const pw = 'River-Stone-Lamp-42'
  const s = scorePassword(pw)
  assert.equal(checkPassword(pw, 'River', s).mismatch, null, 'still typing toward it')
  assert.equal(checkPassword(pw, 'Rivet', s).mismatch, 'The passwords don’t match.')
  assert.equal(checkPassword(pw, pw + 'x', s).mismatch, 'The passwords don’t match.')
  const same = checkPassword(pw, pw, s)
  assert.equal(same.mismatch, null)
  assert.equal(same.matches, true)
  assert.equal(same.canContinue, true)
})

test('matching but weak passwords cannot continue', () => {
  const r = checkPassword('short', 'short', scorePassword('short'))
  assert.equal(r.matches, true)
  assert.equal(r.canContinue, false)
})

const wallet = (over) => ({
  id: over.id,
  label: over.label ?? over.id,
  address: over.address ?? '0x52908400098527886E0F7030069857D2E4169EE7',
  kind: over.kind ?? 'browser',
  family: 'evm',
  color: '#000',
  connectionId: over.connectionId ?? null,
  providerName: over.providerName ?? null,
  createdAt: over.createdAt ?? 0,
  archived: over.archived ?? false
})

test('wallets group by app or device, tracked addresses one each, in the order added', () => {
  const ws = [
    wallet({ id: 'r1', kind: 'readonly', label: 'vitalik.eth', createdAt: 3 }),
    wallet({ id: 'm2', connectionId: 'c1', providerName: 'MetaMask', createdAt: 2 }),
    wallet({ id: 'm1', connectionId: 'c1', providerName: 'MetaMask', createdAt: 1 }),
    wallet({ id: 'l1', kind: 'hardware', connectionId: 'c2', providerName: 'Ledger', createdAt: 4 }),
    wallet({ id: 'r2', kind: 'readonly', label: 'Savings', createdAt: 5 }),
    wallet({ id: 'gone', connectionId: 'c3', providerName: 'Rabby', createdAt: 6, archived: true })
  ]
  const groups = groupWallets(ws)
  assert.deepEqual(
    groups.map((g) => [g.name, g.kind, g.wallets.map((w) => w.id)]),
    [
      ['MetaMask', 'browser', ['m1', 'm2']],
      ['vitalik.eth', 'readonly', ['r1']],
      ['Ledger', 'hardware', ['l1']],
      ['Savings', 'readonly', ['r2']]
    ]
  )
  assert.equal(walletSummary(ws), '3 accounts connected and 2 addresses tracked')
})

test('wallet summary wording', () => {
  assert.equal(walletSummary([]), null)
  assert.equal(walletSummary([wallet({ id: 'a', archived: true })]), null)
  assert.equal(walletSummary([wallet({ id: 'a' })]), '1 account connected')
  assert.equal(walletSummary([wallet({ id: 'a', kind: 'readonly' })]), '1 address tracked')
})

test('every way in has a label', () => {
  assert.equal(kindLabel('browser'), 'Browser extension')
  assert.equal(kindLabel('hardware'), 'Hardware wallet, USB')
  assert.equal(kindLabel('walletconnect'), 'Phone, WalletConnect')
  assert.equal(kindLabel('frame'), 'Frame')
  assert.equal(kindLabel('readonly'), 'Tracked, read-only')
})
