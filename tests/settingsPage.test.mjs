import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AUTO_LOCK_PRESETS,
  CURRENCY_CODES,
  DEFAULT_PRICE_SOURCE,
  REFRESH_PRESETS,
  SETTINGS_SECTIONS,
  aboutLine,
  currencyOptionLabel,
  currentSection,
  endpointHost,
  feeRangeLabel,
  formatDuration,
  platformName,
  sectionAnchor,
  withCurrent
} from '../src/renderer/src/lib/settingsPage.ts'
import { AUTO_LOCK_LIMITS, DEFAULT_SETTINGS, REFRESH_LIMITS, applySettingsPatch } from '../src/main/settings.ts'
import { FEE_TIERS } from '../src/shared/fees.ts'

test('sections have unique ids and anchors', () => {
  const ids = SETTINGS_SECTIONS.map((s) => s.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(sectionAnchor('networks'), 'settings-networks')
  for (const s of SETTINGS_SECTIONS) assert.ok(s.label.length > 0)
})

test('current section follows the scroll line', () => {
  const tops = [
    { id: 'a', top: -400 },
    { id: 'b', top: 40 },
    { id: 'c', top: 300 }
  ]
  assert.equal(currentSection(tops, 90, false), 'b')
  assert.equal(currentSection(tops, 20, false), 'a')
  // Before anything reaches the line, the first section is current.
  assert.equal(currentSection([{ id: 'a', top: 200 }, { id: 'b', top: 600 }], 90, false), 'a')
  // At the bottom of the page the last section wins, even if it never reached the line.
  assert.equal(currentSection(tops, 90, true), 'c')
  assert.equal(currentSection([], 90, false), null)
})

test('every currency the picker offers is one the app accepts', () => {
  assert.ok(CURRENCY_CODES.length > 0)
  assert.equal(new Set(CURRENCY_CODES).size, CURRENCY_CODES.length)
  for (const code of CURRENCY_CODES) {
    assert.equal(applySettingsPatch(DEFAULT_SETTINGS, { currency: code }).currency, code)
  }
  assert.ok(CURRENCY_CODES.includes(DEFAULT_SETTINGS.currency))
})

test('currency labels name the currency, or fall back to the code', () => {
  assert.equal(currencyOptionLabel('USD'), 'USD · US Dollar')
  assert.match(currencyOptionLabel('EUR'), /^EUR · Euro$/)
  assert.equal(currencyOptionLabel('not a code'), 'not a code')
})

test('pickers always list the value in use', () => {
  assert.deepEqual(withCurrent([1, 5, 10], 7), [1, 5, 7, 10])
  assert.deepEqual(withCurrent([1, 5, 10], 5), [1, 5, 10])
  assert.deepEqual(withCurrent([1, 5, 10], Number.NaN), [1, 5, 10])
})

test('presets sit inside the limits the main process enforces', () => {
  for (const m of AUTO_LOCK_PRESETS) assert.ok(m >= AUTO_LOCK_LIMITS.min && m <= AUTO_LOCK_LIMITS.max, `${m} minutes`)
  for (const s of REFRESH_PRESETS) assert.ok(s >= REFRESH_LIMITS.min && s <= REFRESH_LIMITS.max, `${s} seconds`)
  assert.ok(AUTO_LOCK_PRESETS.includes(DEFAULT_SETTINGS.autoLockMinutes))
  assert.ok(REFRESH_PRESETS.includes(DEFAULT_SETTINGS.refreshIntervalSeconds))
})

test('durations read naturally', () => {
  assert.equal(formatDuration(30), '30 seconds')
  assert.equal(formatDuration(60), '1 minute')
  assert.equal(formatDuration(90), '90 seconds')
  assert.equal(formatDuration(600), '10 minutes')
  assert.equal(formatDuration(3600), '1 hour')
  assert.equal(formatDuration(7200), '2 hours')
  assert.equal(formatDuration(1), '1 second')
})

test('the default price source matches the main process', () => {
  assert.equal(DEFAULT_PRICE_SOURCE, DEFAULT_SETTINGS.priceProviderUrl)
  assert.equal(endpointHost(DEFAULT_PRICE_SOURCE), 'api.coingecko.com')
  assert.equal(endpointHost('not a url'), 'not a url')
})

test('the fee range is lowest to highest and matches the schedule', () => {
  assert.equal(feeRangeLabel(FEE_TIERS), '0.3–0.5%')
  assert.equal(feeRangeLabel([{ bps: 50 }]), '0.5%')
  assert.equal(feeRangeLabel([]), '0%')
})

test('about line names the platform and leaves out what is unknown', () => {
  assert.equal(platformName('darwin'), 'macOS')
  assert.equal(platformName('win32'), 'Windows')
  assert.equal(platformName('linux'), 'Linux')
  assert.equal(platformName('freebsd'), 'freebsd')
  assert.equal(aboutLine({ version: '1.3.0', platform: 'darwin', arch: 'arm64' }), 'Version 1.3.0 · macOS · arm64')
  assert.equal(aboutLine(null), '')
  assert.equal(aboutLine({ version: '1.3.0' }), 'Version 1.3.0')
})
