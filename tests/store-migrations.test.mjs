import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, migrateLegacy } from '../src/main/store.ts'
import { seal, unseal } from '../src/main/crypto.ts'
import { DEFAULT_SETTINGS, normaliseSettings } from '../src/main/settings.ts'

const A1 = '0x0000000000000000000000000000000000000001'
const A2 = '0x0000000000000000000000000000000000000002'
const MIXED = '0x52908400098527886E0F7030069857D2E4169EE7'
const SOL = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-migrate-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Write an encrypted state file the way an older build would have. */
function writeSealed(dir, key, data) {
  writeFileSync(join(dir, 'state.enc'), JSON.stringify(seal(key, JSON.stringify(data))))
}

function readSealed(dir, key) {
  return JSON.parse(unseal(key, JSON.parse(readFileSync(join(dir, 'state.enc'), 'utf8'))))
}

/* ---- Version 1 plaintext ------------------------------------------------- */

test('version 1: every wallet kind maps to a current one', () => {
  const { data, report } = migrateLegacy({
    wallets: [
      { id: 'a', label: 'Smart', kind: 'smart', address: A1 },
      { id: 'b', label: 'Watch', kind: 'watch', address: A2 },
      { id: 'c', label: 'Phone', kind: 'walletconnect', address: A1 },
      { id: 'd', label: 'Ext', kind: 'extension', address: A2 }
    ]
  })
  assert.deepEqual(
    data.wallets.map((w) => w.kind),
    ['readonly', 'readonly', 'walletconnect', 'browser']
  )
  assert.deepEqual(report.createdAddresses, [A1], 'only addresses the old app created are reported')
  assert.ok(data.wallets[0].note && data.wallets[1].note, 'read-only wallets say why')
  assert.notEqual(data.wallets[0].note, data.wallets[1].note, 'created and tracked addresses are explained differently')
  assert.equal(data.wallets[2].note, null)
  assert.equal(data.wallets[3].note, null)
})

test('version 1: missing optional wallet fields get safe defaults', () => {
  const before = Date.now()
  const { data } = migrateLegacy({ wallets: [{ id: 'x', label: 'Bare', kind: 'extension', address: A1 }] })
  const [w] = data.wallets
  assert.equal(w.family, 'evm', 'version 1 only knew EVM')
  assert.equal(w.connectionId, null, 'old connections must be made again')
  assert.deepEqual(w.chainIds, [])
  assert.deepEqual(w.enabledTokens, [])
  assert.equal(w.archived, false)
  assert.equal(typeof w.color, 'string')
  assert.ok(w.createdAt >= before && w.createdAt <= Date.now())
  assert.equal(w.providerName, null)
  assert.equal(w.providerId, null)
})

test('version 1: fields that were set are kept', () => {
  const { data } = migrateLegacy({
    wallets: [{ id: 'x', label: 'Kept', kind: 'extension', address: A1, chainIds: [1, 10], enabledTokens: ['1:native'], color: '#123456', createdAt: 42, archived: true, providerName: 'Unknown Wallet' }]
  })
  const [w] = data.wallets
  assert.equal(w.id, 'x')
  assert.equal(w.label, 'Kept')
  assert.equal(w.address, A1)
  assert.deepEqual(w.chainIds, [1, 10])
  assert.deepEqual(w.enabledTokens, ['1:native'])
  assert.equal(w.color, '#123456')
  assert.equal(w.createdAt, 42)
  assert.equal(w.archived, true)
  assert.equal(w.providerName, 'Unknown Wallet')
})

test('version 1: the account loses fields that no longer exist and gains an empty address', () => {
  const { data } = migrateLegacy({
    account: { username: 'alice', email: 'a@example.com', goldfeltyId: 'gf_1', createdAt: 5, linked: false, backedUp: true }
  })
  assert.deepEqual(data.account, { username: 'alice', email: 'a@example.com', goldfeltyId: 'gf_1', createdAt: 5, linked: false, address: null })
  assert.equal(migrateLegacy({ account: null }).data.account, null)
})

test('version 1: settings are brought inside the current rules', () => {
  const { data } = migrateLegacy({ settings: { theme: 'neon', currency: 'EUR', confirmBeforeSend: true, autoLockMinutes: 0, priceProviderUrl: 'http://evil.example' } })
  assert.deepEqual(data.settings, normaliseSettings({ currency: 'EUR' }))
  assert.equal(data.settings.confirmBeforeSend, undefined)
})

test('version 1: an empty or near-empty file becomes a fresh, current store', () => {
  for (const legacy of [{}, { wallets: [] }, { settings: null, account: null }]) {
    const { data, report } = migrateLegacy(legacy)
    assert.equal(data.schemaVersion, 2)
    assert.deepEqual(data.settings, DEFAULT_SETTINGS)
    assert.equal(data.account, null)
    assert.equal(data.accountToken, null)
    assert.deepEqual(data.wallets, [])
    assert.deepEqual(data.connections, [])
    assert.deepEqual(data.alerts, [])
    assert.deepEqual(data.history, [])
    assert.deepEqual(data.transfers, [])
    assert.deepEqual(data.balanceCache, {})
    assert.deepEqual(data.priceCache, {})
    assert.deepEqual(report.createdAddresses, [])
  }
})

test('version 1: history, transfers and caches are carried over as they were', () => {
  const history = [{ at: 1, total: 10 }]
  const transfers = [{ id: 't1', counterparty: A2 }]
  const balanceCache = { 'x|1:native': { raw: '1', at: 1 } }
  const priceCache = { 'usd:ethereum': { price: 1, change24h: 0, at: 1 } }
  const { data } = migrateLegacy({ history, transfers, balanceCache, priceCache })
  assert.deepEqual(data.history, history)
  assert.deepEqual(data.transfers, transfers)
  assert.deepEqual(data.balanceCache, balanceCache)
  assert.deepEqual(data.priceCache, priceCache)
})

test('version 1 on disk: opening converts it once, and the plaintext never comes back', (t) => {
  const dir = tempDir(t)
  const key = randomBytes(32)
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ wallets: [{ id: 'a', label: 'Smart', kind: 'smart', address: A1 }] }))
  const store = new Store(dir)
  assert.deepEqual(store.open(key).createdAddresses, [A1])
  store.close()
  assert.equal(existsSync(join(dir, 'state.json')), false)
  assert.equal(readSealed(dir, key).schemaVersion, 2)

  const again = new Store(dir)
  assert.equal(again.open(key), null, 'a second open is not a migration')
  assert.equal(again.wallets.length, 1)
  assert.equal(again.wallets[0].kind, 'readonly')
})

/* ---- Encrypted store from before 1.2, and other older shapes ---------------- */

test('before 1.2: wallets and connections without a family are EVM; others keep theirs', (t) => {
  const dir = tempDir(t)
  const key = randomBytes(32)
  writeSealed(dir, key, {
    schemaVersion: 2,
    settings: { ...DEFAULT_SETTINGS },
    wallets: [
      { id: 'old', label: 'Old', kind: 'browser', address: MIXED, connectionId: null, providerName: null, providerId: null, chainIds: [1], enabledTokens: [], color: '#000', createdAt: 1, archived: false, note: null },
      { id: 'sol', label: 'Sol', kind: 'browser', family: 'solana', address: SOL, connectionId: null, providerName: null, providerId: null, chainIds: [-501], enabledTokens: [], color: '#000', createdAt: 1, archived: false, note: null }
    ],
    connections: [
      { id: 'c-old', kind: 'browser', name: 'X', providerId: 'x', rdns: null, icon: null, accounts: [MIXED], chainIds: [1], connectedAt: 1, active: false, topic: null },
      { id: 'c-sol', kind: 'browser', family: 'solana', name: 'Y', providerId: 'y', rdns: null, icon: null, accounts: [SOL], chainIds: [-501], connectedAt: 1, active: false, topic: null }
    ]
  })
  const store = new Store(dir)
  assert.equal(store.open(key), null)
  assert.deepEqual(store.wallets.map((w) => w.family), ['evm', 'solana'])
  assert.deepEqual(store.connections.map((c) => c.family), ['evm', 'solana'])
  assert.equal(store.walletByAddress(MIXED.toLowerCase())?.id, 'old', 'found case-insensitively as an EVM address')
  assert.equal(store.walletByAddress(SOL.toLowerCase()), undefined, 'Solana addresses are case-sensitive')
  assert.equal(store.walletByAddress(SOL)?.id, 'sol')
})

test('older encrypted files missing newer fields open with defaults for them', (t) => {
  const dir = tempDir(t)
  const key = randomBytes(32)
  // Only what the earliest encrypted build wrote: no alerts, discovery time, connections or token.
  writeSealed(dir, key, { schemaVersion: 2, settings: { currency: 'GBP', autoLockMinutes: 0, legacyFlag: true }, account: null, wallets: [], history: [], transfers: [] })
  const store = new Store(dir)
  store.open(key)
  assert.deepEqual(store.alerts, [])
  assert.equal(store.lastDiscoveryAt, 0)
  assert.equal(store.lastReportAt, 0)
  assert.equal(store.accountToken, null)
  assert.deepEqual(store.connections, [])
  assert.deepEqual(store.cachedPrices(), {})
  assert.equal(store.cachedBalance('w', '1:native'), undefined)
  assert.equal(store.settings.currency, 'GBP')
  assert.equal(store.settings.autoLockMinutes, DEFAULT_SETTINGS.autoLockMinutes, '“never lock” is not carried over')
  assert.equal(store.settings.legacyFlag, undefined)
})

test('settings written loosely by an older build are re-validated on every open', (t) => {
  const dir = tempDir(t)
  const key = randomBytes(32)
  writeSealed(dir, key, {
    schemaVersion: 2,
    settings: { ...DEFAULT_SETTINGS, theme: 'neon', refreshIntervalSeconds: 1, customRpc: { 1: 'http://evil.example' }, enabledChains: [-1, -501], priceProviderUrl: 'ftp://x' },
    wallets: []
  })
  const store = new Store(dir)
  store.open(key)
  assert.equal(store.settings.theme, DEFAULT_SETTINGS.theme)
  assert.ok(store.settings.refreshIntervalSeconds >= 15)
  assert.deepEqual(store.settings.customRpc, {})
  assert.deepEqual(store.settings.enabledChains, DEFAULT_SETTINGS.enabledChains)
  assert.equal(store.settings.priceProviderUrl, DEFAULT_SETTINGS.priceProviderUrl)
})

test('settings missing from an encrypted file come back as the defaults', (t) => {
  const dir = tempDir(t)
  const key = randomBytes(32)
  writeSealed(dir, key, { schemaVersion: 2, wallets: [] })
  const store = new Store(dir)
  store.open(key)
  assert.deepEqual(store.settings, DEFAULT_SETTINGS)
})

test('an upgraded store writes back the current shape, and reopening changes nothing', (t) => {
  const dir = tempDir(t)
  const key = randomBytes(32)
  writeSealed(dir, key, { schemaVersion: 2, settings: { currency: 'CAD' }, wallets: [{ id: 'old', label: 'Old', kind: 'browser', address: A1, chainIds: [1] }] })
  const first = new Store(dir)
  first.open(key)
  first.close()
  const written = readSealed(dir, key)
  assert.equal(written.wallets[0].family, 'evm', 'the default family is saved, not recomputed forever')
  assert.deepEqual(written.alerts, [])
  assert.equal(written.settings.currency, 'CAD')

  const second = new Store(dir)
  second.open(key)
  second.close()
  assert.deepEqual(readSealed(dir, key), written)
})

test('a fresh directory opens empty with the defaults, and no migration report', (t) => {
  const dir = tempDir(t)
  const store = new Store(dir)
  assert.equal(store.open(randomBytes(32)), null)
  assert.deepEqual(store.settings, DEFAULT_SETTINGS)
  assert.deepEqual(store.wallets, [])
  assert.ok(existsSync(join(dir, 'state.enc')))
})

test('the store’s settings never share objects with the defaults', (t) => {
  const store = new Store(tempDir(t))
  store.open(randomBytes(32))
  assert.notEqual(store.settings.customRpc, DEFAULT_SETTINGS.customRpc)
  assert.notEqual(store.settings.enabledChains, DEFAULT_SETTINGS.enabledChains)
})
