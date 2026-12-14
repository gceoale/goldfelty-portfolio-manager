import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AUTO_LOCK_LIMITS,
  DEFAULT_SETTINGS,
  REFRESH_LIMITS,
  SettingsError,
  applySettingsPatch,
  isAllowedEndpoint,
  normaliseSettings
} from '../src/main/settings.ts'
import { CHAINS, CHAIN_BY_ID, DEFAULT_CHAIN_IDS } from '../src/shared/chains.ts'
import { CURRENCIES, isCurrencyCode } from '../src/shared/currencies.ts'

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS).sort()
const EVM_IDS = CHAINS.filter((c) => c.family === 'evm').map((c) => c.id)
const NON_EVM_IDS = CHAINS.filter((c) => c.family !== 'evm').map((c) => c.id)

/** Every field present, of the right type, and inside the rules. */
function assertSane(s) {
  assert.deepEqual(Object.keys(s).sort(), SETTING_KEYS, 'exactly the known keys')
  assert.ok(['dark', 'light', 'system'].includes(s.theme))
  assert.ok(isCurrencyCode(s.currency), s.currency)
  assert.ok(Number.isInteger(s.autoLockMinutes) && s.autoLockMinutes >= AUTO_LOCK_LIMITS.min && s.autoLockMinutes <= AUTO_LOCK_LIMITS.max)
  assert.ok(Number.isInteger(s.refreshIntervalSeconds) && s.refreshIntervalSeconds >= REFRESH_LIMITS.min && s.refreshIntervalSeconds <= REFRESH_LIMITS.max)
  assert.equal(typeof s.hideBalances, 'boolean')
  assert.equal(typeof s.hideSmallBalances, 'boolean')
  assert.equal(typeof s.shareTotals, 'boolean')
  assert.ok(isAllowedEndpoint(s.priceProviderUrl))
  assert.ok(s.customRpc && typeof s.customRpc === 'object' && !Array.isArray(s.customRpc))
  for (const [id, url] of Object.entries(s.customRpc)) {
    assert.ok(CHAIN_BY_ID.has(Number(id)), `custom endpoint for unknown chain ${id}`)
    assert.ok(isAllowedEndpoint(url), url)
  }
  assert.ok(Array.isArray(s.enabledChains) && s.enabledChains.length > 0)
  assert.equal(new Set(s.enabledChains).size, s.enabledChains.length, 'no duplicates')
  for (const id of s.enabledChains) assert.equal(CHAIN_BY_ID.get(id)?.family, 'evm', `enabled chain ${id}`)
  assert.equal(typeof s.walletConnectProjectId, 'string')
  assert.ok(s.walletConnectProjectId === '' || /^[0-9a-f]{32}$/.test(s.walletConnectProjectId))
}

/* ---- Defaults ------------------------------------------------------------- */

test('the defaults obey their own rules', () => {
  assertSane(DEFAULT_SETTINGS)
  assert.equal(DEFAULT_SETTINGS.shareTotals, false, 'nothing is shared unless the user turns it on')
  assert.deepEqual(DEFAULT_SETTINGS.customRpc, {})
  assert.deepEqual(DEFAULT_SETTINGS.enabledChains, DEFAULT_CHAIN_IDS)
  assert.ok(DEFAULT_SETTINGS.priceProviderUrl.startsWith('https://'))
})

test('anything that isn’t an object normalises to the defaults', () => {
  for (const raw of [undefined, null, 0, 1, '', 'settings', true, false, () => 1]) {
    assert.deepEqual(normaliseSettings(raw), DEFAULT_SETTINGS, String(raw))
  }
  assert.deepEqual(normaliseSettings({}), DEFAULT_SETTINGS)
  assert.deepEqual(normaliseSettings([]), DEFAULT_SETTINGS)
})

test('normalised settings never share objects with the defaults', () => {
  for (const raw of [{}, undefined, null, { theme: 'dark' }]) {
    const out = normaliseSettings(raw)
    assert.notEqual(out.customRpc, DEFAULT_SETTINGS.customRpc)
    assert.notEqual(out.enabledChains, DEFAULT_SETTINGS.enabledChains)
  }
})

/* ---- Unknown keys --------------------------------------------------------- */

test('unknown keys are dropped, on disk and from the renderer', () => {
  const raw = { currency: 'EUR', confirmBeforeSend: true, feeBps: 1000, accountToken: 'x', theme: 'dark' }
  const normalised = normaliseSettings(raw)
  assert.deepEqual(Object.keys(normalised).sort(), SETTING_KEYS)
  assert.equal(normalised.currency, 'EUR')
  assert.equal(normalised.theme, 'dark')

  const patched = applySettingsPatch(DEFAULT_SETTINGS, raw)
  assert.deepEqual(Object.keys(patched).sort(), SETTING_KEYS)
  assert.equal(patched.feeBps, undefined)
})

test('a __proto__ key can’t pollute anything', () => {
  const raw = JSON.parse('{"__proto__": {"polluted": true, "theme": "dark"}, "constructor": {"prototype": {"polluted": true}}}')
  const normalised = normaliseSettings(raw)
  const patched = applySettingsPatch(DEFAULT_SETTINGS, raw)
  assert.equal({}.polluted, undefined)
  assert.equal(normalised.polluted, undefined)
  assert.equal(patched.polluted, undefined)
  assert.equal(normalised.theme, DEFAULT_SETTINGS.theme)
  assertSane(normalised)
  assertSane(patched)
})

/* ---- Bad types ------------------------------------------------------------ */

test('a value of the wrong type falls back to the default for that field only', () => {
  const s = normaliseSettings({
    theme: 'neon',
    currency: 'XYZ',
    hideBalances: 'true',
    hideSmallBalances: 1,
    shareTotals: 'yes',
    autoLockMinutes: 'soon',
    refreshIntervalSeconds: {},
    priceProviderUrl: 42,
    customRpc: 'https://eth.example.com',
    enabledChains: '1,8453',
    walletConnectProjectId: 'not-hex',
    // and one good value, which survives the rest
    currencyIgnored: 'EUR'
  })
  assertSane(s)
  assert.equal(s.theme, DEFAULT_SETTINGS.theme)
  assert.equal(s.currency, DEFAULT_SETTINGS.currency)
  assert.equal(s.hideBalances, false, 'a string "true" is not a boolean')
  assert.equal(s.hideSmallBalances, false)
  assert.equal(s.shareTotals, false, 'sharing stays off unless it was a real true')
  assert.equal(s.autoLockMinutes, DEFAULT_SETTINGS.autoLockMinutes)
  assert.equal(s.refreshIntervalSeconds, DEFAULT_SETTINGS.refreshIntervalSeconds)
  assert.equal(s.priceProviderUrl, DEFAULT_SETTINGS.priceProviderUrl)
  assert.deepEqual(s.customRpc, {})
  assert.deepEqual(s.enabledChains, DEFAULT_SETTINGS.enabledChains)
  assert.equal(s.walletConnectProjectId, '')
})

test('one bad field doesn’t cost the good ones', () => {
  const s = normaliseSettings({ theme: 'light', currency: 'JPY', priceProviderUrl: 'http://evil.example', walletConnectProjectId: 'zz', hideBalances: true })
  assert.equal(s.theme, 'light')
  assert.equal(s.currency, 'JPY')
  assert.equal(s.hideBalances, true)
  assert.equal(s.priceProviderUrl, DEFAULT_SETTINGS.priceProviderUrl)
})

test('a patch that isn’t an object changes nothing', () => {
  for (const patch of [undefined, null, 'theme=dark', 7, true]) {
    assert.equal(applySettingsPatch(DEFAULT_SETTINGS, patch), DEFAULT_SETTINGS)
  }
})

test('applying a patch never mutates the current settings', () => {
  const current = structuredClone(DEFAULT_SETTINGS)
  const before = structuredClone(current)
  applySettingsPatch(current, { theme: 'dark', customRpc: { 1: 'https://eth.example.com' }, enabledChains: [1] })
  assert.deepEqual(current, before)
})

/* ---- Numbers ------------------------------------------------------------- */

test('numbers are rounded and clamped into range', () => {
  const at = (key, value) => applySettingsPatch(DEFAULT_SETTINGS, { [key]: value })[key]
  assert.equal(at('autoLockMinutes', 15), 15)
  assert.equal(at('autoLockMinutes', '30'), 30, 'numeric strings are read as numbers')
  assert.equal(at('autoLockMinutes', 2.6), 3)
  assert.equal(at('autoLockMinutes', -5), AUTO_LOCK_LIMITS.min)
  assert.equal(at('autoLockMinutes', 1e9), AUTO_LOCK_LIMITS.max)
  assert.equal(at('autoLockMinutes', Number.POSITIVE_INFINITY), DEFAULT_SETTINGS.autoLockMinutes)
  assert.equal(at('autoLockMinutes', Number.NaN), DEFAULT_SETTINGS.autoLockMinutes)
  assert.equal(at('refreshIntervalSeconds', 1), REFRESH_LIMITS.min)
  assert.equal(at('refreshIntervalSeconds', 10 ** 7), REFRESH_LIMITS.max)
  assert.equal(at('refreshIntervalSeconds', 120), 120)
})

test('“never lock” (0) from version 1 becomes the default, not one minute', () => {
  assert.equal(normaliseSettings({ autoLockMinutes: 0 }).autoLockMinutes, DEFAULT_SETTINGS.autoLockMinutes)
  assert.equal(normaliseSettings({ autoLockMinutes: '0' }).autoLockMinutes, DEFAULT_SETTINGS.autoLockMinutes)
  assert.equal(applySettingsPatch(DEFAULT_SETTINGS, { autoLockMinutes: 0 }).autoLockMinutes, AUTO_LOCK_LIMITS.min, 'from the renderer, 0 is the shortest lock')
})

/* ---- Endpoints ------------------------------------------------------------ */

test('endpoints: https anywhere, http only on this computer, never credentials', () => {
  for (const ok of ['https://rpc.example.com', 'https://rpc.example.com:8443/path?x=1', 'http://127.0.0.1:8545', 'http://localhost', 'http://[::1]:8545']) {
    assert.equal(isAllowedEndpoint(ok), true, ok)
  }
  for (const bad of [
    '',
    'rpc.example.com',
    'http://rpc.example.com',
    'http://127.0.0.2',
    'http://localhost.example.com',
    'http://0.0.0.0:8545',
    'ws://127.0.0.1:8546',
    'wss://rpc.example.com',
    'ftp://rpc.example.com',
    'file:///etc/passwd',
    'data:text/plain,hi',
    'javascript:alert(1)',
    'https://user@rpc.example.com',
    'https://:pw@rpc.example.com',
    'https://user:pw@rpc.example.com'
  ]) {
    assert.equal(isAllowedEndpoint(bad), false, bad)
  }
})

test('a bad price source from the renderer is refused out loud; an empty one restores the default', () => {
  assert.throws(() => applySettingsPatch(DEFAULT_SETTINGS, { priceProviderUrl: 'http://prices.example' }), SettingsError)
  const custom = applySettingsPatch(DEFAULT_SETTINGS, { priceProviderUrl: '  https://prices.example/api  ' })
  assert.equal(custom.priceProviderUrl, 'https://prices.example/api', 'trimmed')
  assert.equal(applySettingsPatch(custom, { priceProviderUrl: '' }).priceProviderUrl, DEFAULT_SETTINGS.priceProviderUrl)
  assert.equal(applySettingsPatch(custom, { priceProviderUrl: null }).priceProviderUrl, DEFAULT_SETTINGS.priceProviderUrl)
})

test('custom RPCs: known chains only, safe URLs only, empty removes', () => {
  const evm = EVM_IDS[0]
  const s = applySettingsPatch(DEFAULT_SETTINGS, { customRpc: { [evm]: 'https://rpc.example.com', 99999999999: 'https://x.example.com', abc: 'https://y.example.com' } })
  assert.deepEqual(s.customRpc, { [evm]: 'https://rpc.example.com' })
  assert.deepEqual(applySettingsPatch(s, { customRpc: { [evm]: '' } }).customRpc, {})
  assert.deepEqual(applySettingsPatch(s, { customRpc: { [evm]: null } }).customRpc, {})
  assert.throws(() => applySettingsPatch(s, { customRpc: { [evm]: 'http://rpc.example.com' } }), SettingsError)
  assert.throws(() => applySettingsPatch(s, { customRpc: { [evm]: 'https://u:p@rpc.example.com' } }), SettingsError)
  // Not an object: ignored rather than wiping what's there.
  assert.deepEqual(applySettingsPatch(s, { customRpc: null }).customRpc, s.customRpc)
  assert.deepEqual(applySettingsPatch(s, { customRpc: 'https://rpc.example.com' }).customRpc, s.customRpc)
})

test('an unsafe RPC left in an old file is dropped on load', () => {
  const s = normaliseSettings({ customRpc: { [EVM_IDS[0]]: 'javascript:alert(1)' } })
  assert.deepEqual(s.customRpc, {})
  assertSane(s)
})

/* ---- Networks -------------------------------------------------------------- */

test('enabled networks: EVM only, no duplicates, never empty', () => {
  const [a, b] = EVM_IDS
  const s = applySettingsPatch(DEFAULT_SETTINGS, { enabledChains: [a, String(b), a, ...NON_EVM_IDS, 99999999999, 'x', null] })
  assert.deepEqual(s.enabledChains, [a, b])
  assert.throws(() => applySettingsPatch(DEFAULT_SETTINGS, { enabledChains: [] }), SettingsError)
  assert.throws(() => applySettingsPatch(DEFAULT_SETTINGS, { enabledChains: NON_EVM_IDS }), SettingsError, 'only non-EVM ids is the same as none')
  assert.deepEqual(applySettingsPatch(DEFAULT_SETTINGS, { enabledChains: 'all' }).enabledChains, DEFAULT_SETTINGS.enabledChains)
  assert.deepEqual(normaliseSettings({ enabledChains: [] }).enabledChains, DEFAULT_SETTINGS.enabledChains, 'an empty list on disk falls back to the defaults')
})

/* ---- WalletConnect -------------------------------------------------------- */

test('a WalletConnect project id is 32 hex characters, stored lowercase', () => {
  const id = 'ABCDEF0123456789abcdef0123456789'
  assert.equal(applySettingsPatch(DEFAULT_SETTINGS, { walletConnectProjectId: ` ${id} ` }).walletConnectProjectId, id.toLowerCase())
  assert.equal(applySettingsPatch(DEFAULT_SETTINGS, { walletConnectProjectId: '' }).walletConnectProjectId, '')
  for (const bad of ['abc', id + '0', id.slice(1) + 'g']) {
    assert.throws(() => applySettingsPatch(DEFAULT_SETTINGS, { walletConnectProjectId: bad }), SettingsError, bad)
  }
})

/* ---- Round trip --------------------------------------------------------- */

test('normalising is idempotent, and survives JSON', () => {
  const messy = { theme: 'light', autoLockMinutes: 0, enabledChains: [EVM_IDS[0], EVM_IDS[0]], customRpc: { [EVM_IDS[0]]: 'https://rpc.example.com' }, extra: 1 }
  const once = normaliseSettings(messy)
  assertSane(once)
  assert.deepEqual(normaliseSettings(once), once)
  assert.deepEqual(normaliseSettings(JSON.parse(JSON.stringify(once))), once)
})

/* ---- Currencies ------------------------------------------------------------ */

test('every offered currency is accepted, and nothing else is', () => {
  assert.ok(CURRENCIES.length > 0)
  for (const { code } of CURRENCIES) {
    assert.equal(applySettingsPatch(DEFAULT_SETTINGS, { currency: code }).currency, code)
    assert.equal(normaliseSettings({ currency: code }).currency, code)
  }
  for (const bad of ['usd', 'eur', ' EUR', 'XYZ', 'BTC', '', null, 1, {}, ['EUR']]) {
    assert.equal(applySettingsPatch(DEFAULT_SETTINGS, { currency: bad }).currency, DEFAULT_SETTINGS.currency, String(bad))
  }
})
