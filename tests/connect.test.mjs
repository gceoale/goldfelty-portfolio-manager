import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WALLET_REGISTRY, FRAME_ID } from '../src/shared/walletRegistry.ts'
import {
  normalise,
  searchEntries,
  scoreEntry,
  adviceFor,
  hardwareSteps,
  hardwareStepFor,
  formatRemaining,
  pinPosition,
  pinPositionLabel
} from '../src/renderer/src/components/connectHelp.ts'

// The sheet's own list, roughly: registry extensions, then the other ways in.
const entries = [
  ...WALLET_REGISTRY.filter((w) => w.id !== FRAME_ID).map((w) => ({
    name: w.name,
    kind: 'browser',
    aliases: w.aliases,
    families: w.families ?? ['evm'],
    keywords: ['browser', 'extension']
  })),
  { name: 'Ledger', kind: 'hardware', aliases: ['Ledger Nano X', 'Ledger Stax'], families: ['evm'], keywords: ['hardware', 'usb'] },
  { name: 'Trezor', kind: 'hardware', aliases: ['Trezor Safe 3', 'Trezor Model T'], families: ['evm'], keywords: ['hardware', 'usb'] },
  { name: 'Frame', kind: 'frame', aliases: ['gridplus', 'lattice'], families: ['evm'], keywords: ['desktop'] },
  { name: 'Phone wallet', kind: 'phone', aliases: ['walletconnect', 'wallet connect'], families: ['evm'], keywords: ['phone', 'mobile', 'qr'] },
  { name: 'Exodus', kind: 'track', keywords: ['track', 'watch', 'address'] },
  { name: 'Another wallet', kind: 'track', aliases: ['track an address'], keywords: ['track', 'watch', 'address'] }
]
const names = (q) => searchEntries(q, entries).map((e) => e.name)

test('normalise drops case, accents and punctuation', () => {
  assert.equal(normalise('  MetaMask–Flask!  '), 'metamask flask')
  assert.equal(normalise('Zerion Wallét'), 'zerion wallet')
  assert.equal(normalise(''), '')
})

test('an empty search keeps everything, in order', () => {
  assert.deepEqual(names('   '), entries.map((e) => e.name))
})

test('search finds wallets by name, prefix, spacing and alias', () => {
  assert.equal(names('metamask')[0], 'MetaMask')
  assert.equal(names('meta mask')[0], 'MetaMask')
  assert.equal(names('META')[0], 'MetaMask')
  assert.equal(names('phan')[0], 'Phantom')
  assert.equal(names('coinbase')[0], 'Coinbase Wallet')
  assert.equal(names('walletconnect')[0], 'Phone wallet')
  assert.equal(names('gridplus')[0], 'Frame')
  assert.equal(names('nano x')[0], 'Ledger')
  assert.equal(names('safe 3')[0], 'Trezor')
})

test('search finds the other ways in by what they are', () => {
  assert.deepEqual(names('usb').sort(), ['Ledger', 'Trezor'])
  assert.ok(names('qr').includes('Phone wallet'))
  assert.ok(names('track').includes('Another wallet'))
})

test('a chain name finds the wallets that do it', () => {
  const sol = names('solana')
  assert.ok(sol.includes('Phantom'))
  assert.ok(sol.includes('MetaMask'))
  assert.ok(!sol.includes('Rabby'), 'Rabby is Ethereum only')
  // Two letters is too short to mean a chain.
  assert.ok(!names('so').includes('MetaMask'))
})

test('nonsense finds nothing', () => {
  assert.deepEqual(names('zzqx'), [])
})

test('wallets found in the browser rank above equal matches', () => {
  const list = [
    { name: 'Rabby', kind: 'browser' },
    { name: 'Rabby', kind: 'browser', detected: true }
  ]
  assert.equal(searchEntries('rab', list)[0].detected, true)
  assert.ok(scoreEntry('rab', list[1]) > scoreEntry('rab', list[0]))
})

test('a failed browser connection suggests the next step', () => {
  const missing = adviceFor('browser', 'NOT_INSTALLED', 'Rabby isn’t installed in that browser.', true)
  assert.deepEqual(missing.actions, ['install', 'retry', 'copy-link'])
  assert.match(missing.next, /Install it/)
  assert.deepEqual(adviceFor('browser', 'NOT_INSTALLED', 'x', false).actions, ['retry', 'copy-link'])

  const noTab = adviceFor('browser', 'TIMEOUT', 'Your browser didn’t open the Goldfelty connector in time. Try again.')
  assert.deepEqual(noTab.actions, ['retry', 'copy-link'])
  const noAnswer = adviceFor('browser', 'TIMEOUT', 'Rabby did not answer. Check the browser for a pending prompt.')
  assert.deepEqual(noAnswer.actions, ['retry'])
  assert.match(noAnswer.next, /toolbar/)

  for (const code of ['BRIDGE_CLOSED', 'BRIDGE_STOPPED', 'PAGE_CLOSED', 'NOT_FOUND']) {
    assert.deepEqual(adviceFor('browser', code, 'x').actions, ['retry', 'copy-link'], code)
  }
  assert.match(adviceFor('browser', '-32002', 'Request already pending').next, /toolbar/)
})

test('a declined connection says nothing was connected', () => {
  for (const [code, message] of [
    ['4001', 'Declined in Rabby.'],
    [undefined, 'User rejected the request.'],
    ['WALLET_ERROR', 'The user denied account access']
  ]) {
    const a = adviceFor('browser', code, message)
    assert.match(a.next, /Nothing was connected/)
    assert.deepEqual(a.actions, ['retry'])
  }
  assert.match(adviceFor('frame', '4001', 'Frame declined.').next, /Nothing was connected/)
})

test('Frame errors offer Frame’s site when Frame isn’t running', () => {
  assert.deepEqual(adviceFor('frame', 'FRAME_UNAVAILABLE', 'Frame isn’t running.').actions, ['retry', 'get-frame'])
  assert.match(adviceFor('frame', 'NO_ACCOUNTS', 'Frame didn’t share any accounts.').next, /choose an account/)
  assert.deepEqual(adviceFor('frame', 'TIMEOUT', 'Frame did not answer.'), { next: null, actions: ['retry'] })
})

test('hardware errors point at the step to check', () => {
  assert.equal(hardwareSteps('ledger').length, 3)
  assert.equal(hardwareSteps('trezor').length, 3)
  assert.match(hardwareSteps('ledger')[2], /Ethereum app/)
  assert.match(hardwareSteps('trezor')[2], /Trezor Suite/)

  assert.equal(hardwareStepFor('ledger', 'NO_DEVICE'), 0)
  assert.equal(hardwareStepFor('ledger', 'LOCKED'), 1)
  assert.equal(hardwareStepFor('ledger', 'APP_NOT_OPEN'), 2)
  assert.equal(hardwareStepFor('trezor', 'BAD_PIN'), 1)
  assert.equal(hardwareStepFor('trezor', undefined, 'Your Trezor reported a problem: Device is used in another window'), 2)
  assert.equal(hardwareStepFor('trezor', 'APP_NOT_OPEN'), null)
  assert.equal(hardwareStepFor('ledger', '4001', 'You declined it on your Ledger.'), null)
})

test('formatRemaining counts down in m:ss and stops at zero', () => {
  assert.equal(formatRemaining(5 * 60_000), '5:00')
  assert.equal(formatRemaining(61_000), '1:01')
  assert.equal(formatRemaining(59_001), '1:00')
  assert.equal(formatRemaining(9_000), '0:09')
  assert.equal(formatRemaining(0), '0:00')
  assert.equal(formatRemaining(-5_000), '0:00')
})

test('the PIN pad takes positions 1 to 9 only', () => {
  for (let n = 1; n <= 9; n++) assert.equal(pinPosition(String(n)), n)
  for (const key of ['0', '10', 'a', 'Enter', ' ', '']) assert.equal(pinPosition(key), null)
  assert.equal(pinPositionLabel(7), 'Top left')
  assert.equal(pinPositionLabel(5), 'Centre')
  assert.equal(pinPositionLabel(3), 'Bottom right')
  assert.equal(pinPositionLabel(4), 'Middle left')
  assert.equal(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9].map(pinPositionLabel)).size, 9)
})
