import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  fuzzyMatch,
  rank,
  highlightRuns,
  arrangeWallets,
  hiddenWallets,
  isWalletSort,
  stepForKey,
  stepIndex,
  shortcutLabel,
  isPaletteShortcut,
  updateBadge
} from '../src/renderer/src/lib/navigation.ts'

/* ---- fuzzy search ---- */

test('fuzzyMatch finds in-order letters, case-insensitively, and rejects the rest', () => {
  assert.ok(fuzzyMatch('ovr', 'Overview'))
  assert.ok(fuzzyMatch('OVERVIEW', 'overview'))
  assert.equal(fuzzyMatch('xyz', 'Overview'), null)
  assert.equal(fuzzyMatch('wo', 'Overview'), null, 'order matters')
  assert.deepEqual(fuzzyMatch('', 'Anything'), { score: 0, indices: [] })
})

test('fuzzyMatch reports the matched positions', () => {
  assert.deepEqual(fuzzyMatch('set', 'Settings').indices, [0, 1, 2])
  assert.deepEqual(fuzzyMatch('ing', 'Settings').indices, [4, 5, 6])
  // Word starts are preferred over the first letter that happens to fit.
  assert.deepEqual(fuzzyMatch('cw', 'Connect a wallet').indices, [0, 10])
  // Spaces in the query are ignored.
  assert.deepEqual(fuzzyMatch('send eth', 'Send ETH').indices, [0, 1, 2, 3, 5, 6, 7])
})

test('fuzzyMatch prefers a word start only when the rest still fits after it', () => {
  // "l" at the start of "ledger" leaves room for "d": take the word start.
  assert.deepEqual(fuzzyMatch('ld', 'Wallet ledger').indices, [7, 9])
  // It would leave nowhere for "t", so take the earlier "l" instead.
  assert.deepEqual(fuzzyMatch('lt', 'Wallet ledger').indices, [2, 5])
})

test('fuzzyMatch takes the substring that starts a word over an earlier one', () => {
  assert.deepEqual(fuzzyMatch('lock', 'Unlock or Lock').indices, [10, 11, 12, 13])
  assert.deepEqual(fuzzyMatch('lock', 'Unlocked').indices, [2, 3, 4, 5])
})

test('fuzzyMatch scores prefixes over word starts over scattered letters', () => {
  const prefix = fuzzyMatch('lock', 'Lock Goldfelty').score
  const word = fuzzyMatch('lock', 'Unlock or Lock').score
  const inner = fuzzyMatch('lock', 'Unlocked').score
  const scattered = fuzzyMatch('lock', 'Ledger cold backup kit').score
  assert.ok(prefix > word, 'prefix beats word start')
  assert.ok(word > inner, 'word start beats mid-word')
  assert.ok(inner > scattered, 'a run beats scattered letters')
})

test('rank orders by score, keeps ties in order, and lets keywords find entries', () => {
  const items = [
    { title: 'Overview', keywords: ['home', 'portfolio'] },
    { title: 'Send', keywords: ['transfer'] },
    { title: 'Receive', keywords: ['deposit', 'address'] },
    { title: 'Settings', keywords: ['preferences'] }
  ]
  assert.deepEqual(
    rank(items, '').map((r) => r.item.title),
    ['Overview', 'Send', 'Receive', 'Settings'],
    'empty query keeps everything, in order'
  )
  assert.deepEqual(
    rank(items, 'se').map((r) => r.item.title),
    ['Send', 'Settings'],
    'prefix matches, shorter titles ahead; Receive has no “s” before an “e”'
  )
  assert.deepEqual(
    rank(items, 'rv').map((r) => r.item.title),
    ['Overview', 'Receive'],
    'scattered letters still match'
  )
  const byKeyword = rank(items, 'deposit')
  assert.equal(byKeyword.length, 1)
  assert.equal(byKeyword[0].item.title, 'Receive')
  assert.deepEqual(byKeyword[0].indices, [], 'a keyword match highlights nothing in the title')
  // A wallet found by its address.
  const wallets = [{ title: 'Main', keywords: ['0x52908400098527886E0F7030069857D2E4169EE7'] }, { title: 'Savings' }]
  assert.equal(rank(wallets, '0x5290')[0].item.title, 'Main')
  assert.equal(rank(wallets, 'zzz').length, 0)
})

test('a title match outranks an equally good keyword match', () => {
  const items = [
    { title: 'Activity', keywords: ['lock'] },
    { title: 'Lock Goldfelty' }
  ]
  assert.equal(rank(items, 'lock')[0].item.title, 'Lock Goldfelty')
})

test('highlightRuns splits text into matched and unmatched runs', () => {
  assert.deepEqual(highlightRuns('Send ETH', []), [{ text: 'Send ETH', hit: false }])
  assert.deepEqual(highlightRuns('Settings', [0, 1, 2]), [
    { text: 'Set', hit: true },
    { text: 'tings', hit: false }
  ])
  assert.deepEqual(highlightRuns('abc', [1]), [
    { text: 'a', hit: false },
    { text: 'b', hit: true },
    { text: 'c', hit: false }
  ])
  // The runs always add back up to the text.
  const text = 'Connect a wallet'
  assert.equal(highlightRuns(text, fuzzyMatch('cnw', text).indices).map((r) => r.text).join(''), text)
})

/* ---- wallet ordering ---- */

const W = (id, label, extra = {}) => ({ id, label, kind: 'browser', providerName: 'MetaMask', archived: false, ...extra })
const wallets = [
  W('a', 'Spending', { providerName: 'MetaMask' }),
  W('b', 'Cold', { kind: 'hardware', providerName: 'Ledger' }),
  W('c', 'alpha', { providerName: 'Rabby' }),
  W('d', 'Watching', { kind: 'readonly', providerName: null }),
  W('e', 'Old', { archived: true }),
  W('f', 'Phone', { kind: 'walletconnect', providerName: null }),
  W('g', 'Big watch', { kind: 'readonly', providerName: null })
]
const values = new Map([
  ['a', 500],
  ['b', 9000],
  ['c', 500],
  ['d', 10],
  ['e', 99999],
  ['f', 0],
  ['g', 20000]
])

test('arrangeWallets by value: largest first, ties in stored order, read-only last, hidden left out', () => {
  const groups = arrangeWallets(wallets, values, 'value')
  assert.deepEqual(
    groups.map((g) => [g.key, g.label, g.wallets.map((w) => w.id)]),
    [
      ['all', null, ['b', 'a', 'c', 'f']],
      ['readonly', 'Read-only', ['g', 'd']]
    ]
  )
  assert.equal(groups[0].total, 10000)
  assert.equal(groups[1].total, 20010)
})

test('arrangeWallets by name: A to Z, ignoring case', () => {
  const groups = arrangeWallets(wallets, values, 'name')
  assert.deepEqual(groups[0].wallets.map((w) => w.label), ['alpha', 'Cold', 'Phone', 'Spending'])
  assert.deepEqual(groups[1].wallets.map((w) => w.label), ['Big watch', 'Watching'])
})

test('arrangeWallets by app: a group per app, biggest group first, falling back to the kind of wallet', () => {
  const groups = arrangeWallets(wallets, values, 'app')
  assert.deepEqual(
    groups.map((g) => [g.label, g.wallets.map((w) => w.id), g.total]),
    [
      ['Ledger', ['b'], 9000],
      ['MetaMask', ['a'], 500],
      ['Rabby', ['c'], 500],
      ['Phone wallets', ['f'], 0],
      ['Read-only', ['g', 'd'], 20010]
    ]
  )
})

test('arrangeWallets copes with no wallets, missing values and only read-only ones', () => {
  assert.deepEqual(arrangeWallets([], new Map(), 'value'), [])
  assert.deepEqual(arrangeWallets([W('x', 'Gone', { archived: true })], new Map(), 'value'), [])
  const onlyWatch = arrangeWallets([W('w', 'Watch', { kind: 'readonly' })], new Map(), 'value')
  assert.deepEqual(onlyWatch.map((g) => g.key), ['readonly'])
  assert.equal(onlyWatch[0].total, 0)
  // Doesn't reorder the caller's array.
  const input = [W('1', 'B'), W('2', 'A')]
  arrangeWallets(input, new Map(), 'name')
  assert.deepEqual(input.map((w) => w.id), ['1', '2'])
})

test('hiddenWallets lists archived wallets A to Z', () => {
  const list = [W('1', 'zeta', { archived: true }), W('2', 'Live'), W('3', 'Alpha', { archived: true })]
  assert.deepEqual(hiddenWallets(list).map((w) => w.id), ['3', '1'])
  assert.deepEqual(hiddenWallets([W('2', 'Live')]), [])
})

test('isWalletSort accepts only known sorts', () => {
  for (const s of ['value', 'name', 'app']) assert.equal(isWalletSort(s), true)
  for (const s of ['VALUE', '', null, undefined, 3, 'date']) assert.equal(isWalletSort(s), false)
})

/* ---- keyboard ---- */

test('stepForKey maps list keys, and leaves modified keys alone', () => {
  assert.equal(stepForKey({ key: 'ArrowDown' }), 'next')
  assert.equal(stepForKey({ key: 'ArrowUp' }), 'prev')
  assert.equal(stepForKey({ key: 'PageDown' }), 'page-down')
  assert.equal(stepForKey({ key: 'PageUp' }), 'page-up')
  assert.equal(stepForKey({ key: 'Home' }), null, 'Home belongs to a text field unless asked')
  assert.equal(stepForKey({ key: 'Home' }, { homeEnd: true }), 'first')
  assert.equal(stepForKey({ key: 'End' }, { homeEnd: true }), 'last')
  assert.equal(stepForKey({ key: 'n', ctrlKey: true }), null)
  assert.equal(stepForKey({ key: 'n', ctrlKey: true }, { emacs: true }), 'next')
  assert.equal(stepForKey({ key: 'p', ctrlKey: true }, { emacs: true }), 'prev')
  assert.equal(stepForKey({ key: 'ArrowDown', metaKey: true }), null)
  assert.equal(stepForKey({ key: 'ArrowDown', shiftKey: true }), null)
  assert.equal(stepForKey({ key: 'a' }), null)
})

test('stepIndex wraps up and down, and stops page jumps at the ends', () => {
  assert.equal(stepIndex(0, 5, 'next'), 1)
  assert.equal(stepIndex(4, 5, 'next'), 0)
  assert.equal(stepIndex(0, 5, 'prev'), 4)
  assert.equal(stepIndex(-1, 5, 'next'), 0)
  assert.equal(stepIndex(-1, 5, 'prev'), 4)
  assert.equal(stepIndex(2, 5, 'first'), 0)
  assert.equal(stepIndex(2, 5, 'last'), 4)
  assert.equal(stepIndex(1, 20, 'page-down'), 9)
  assert.equal(stepIndex(15, 20, 'page-down'), 19)
  assert.equal(stepIndex(3, 20, 'page-up'), 0)
  assert.equal(stepIndex(9, 3, 'next'), 0, 'an index past the end (the list shrank) is clamped first')
  assert.equal(stepIndex(0, 0, 'next'), -1)
})

test('shortcutLabel and isPaletteShortcut follow the platform', () => {
  assert.equal(shortcutLabel('k', 'darwin'), '⌘K')
  assert.equal(shortcutLabel('1', 'win32'), 'Ctrl+1')
  assert.equal(shortcutLabel(',', 'linux'), 'Ctrl+,')
  assert.equal(shortcutLabel('L', undefined), 'Ctrl+L')

  assert.equal(isPaletteShortcut({ key: 'k', metaKey: true }, 'darwin'), true)
  assert.equal(isPaletteShortcut({ key: 'K', metaKey: true }, 'darwin'), true, 'caps lock')
  assert.equal(isPaletteShortcut({ key: 'k', ctrlKey: true }, 'darwin'), false)
  assert.equal(isPaletteShortcut({ key: 'k', ctrlKey: true }, 'win32'), true)
  assert.equal(isPaletteShortcut({ key: 'k', ctrlKey: true }, 'linux'), true)
  assert.equal(isPaletteShortcut({ key: 'k', metaKey: true }, 'linux'), false)
  assert.equal(isPaletteShortcut({ key: 'k', ctrlKey: true, shiftKey: true }, 'linux'), false)
  assert.equal(isPaletteShortcut({ key: 'k' }, 'darwin'), false)
  assert.equal(isPaletteShortcut({ key: 'l', metaKey: true }, 'darwin'), false)
})

/* ---- update indicator ---- */

const U = (extra) => ({ state: 'idle', current: '1.3.0', latest: null, progress: null, kind: 'mac', message: null, releaseUrl: null, ...extra })

test('updateBadge stays quiet when there is nothing to do', () => {
  assert.equal(updateBadge(null), null)
  for (const state of ['idle', 'checking', 'up-to-date', 'error']) assert.equal(updateBadge(U({ state, latest: '1.4.0' })), null, state)
  // Dev builds are always "manual"; that's not news.
  assert.equal(updateBadge(U({ state: 'manual', kind: 'dev', message: 'Running from source' })), null)
  assert.equal(updateBadge(U({ state: 'manual', latest: null, message: 'x' })), null)
  assert.equal(updateBadge(U({ state: 'manual', latest: '1.3.0', message: 'x' })), null)
})

test('updateBadge describes each step of an update', () => {
  const available = updateBadge(U({ state: 'available', latest: '1.4.0' }))
  assert.equal(available.action, 'download')
  assert.equal(available.title, 'Download version 1.4.0')

  const downloading = updateBadge(U({ state: 'downloading', latest: '1.4.0', progress: 0.426 }))
  assert.equal(downloading.action, null)
  assert.equal(downloading.label, 'Downloading update 43%')
  assert.equal(downloading.progress, 0.426)
  assert.equal(updateBadge(U({ state: 'downloading', progress: 1.7 })).progress, 1, 'progress is clamped')
  assert.equal(updateBadge(U({ state: 'downloading' })).label, 'Downloading update')

  const ready = updateBadge(U({ state: 'ready', latest: '1.4.0' }))
  assert.deepEqual([ready.tone, ready.label, ready.action, ready.title], ['ready', 'Restart to update', 'install', 'Install version 1.4.0 and restart'])

  const finish = updateBadge(U({ state: 'ready', latest: '1.4.0', message: 'Finish installing in the window that opened, then restart Goldfelty.' }))
  assert.equal(finish.action, 'settings')
  assert.equal(finish.title, 'Finish installing in the window that opened, then restart Goldfelty.')

  assert.equal(updateBadge(U({ state: 'installing' })).action, null)

  const manual = updateBadge(U({ state: 'manual', latest: '1.4.0', releaseUrl: 'https://example.invalid/r', message: 'No AppImage download.' }))
  assert.deepEqual([manual.label, manual.action, manual.title], ['Version 1.4.0 available', 'release', 'No AppImage download.'])
  assert.equal(updateBadge(U({ state: 'manual', latest: '1.4.0' })).action, 'settings')
})
