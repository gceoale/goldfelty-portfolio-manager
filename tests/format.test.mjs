import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CURRENCIES,
  NO_VALUE,
  compactMoney,
  contrastText,
  currencyDigits,
  currencyLabel,
  currencyLocale,
  dateTime,
  groupedAddress,
  initials,
  isCurrencyCode,
  money,
  percent,
  relativeTime,
  shortAddress,
  signedMoney,
  tokenAmount
} from '../src/renderer/src/lib/format.ts'
import { DEFAULT_SETTINGS, applySettingsPatch, normaliseSettings } from '../src/main/settings.ts'
import { CURRENCY_CODES, currencyOptionLabel } from '../src/renderer/src/lib/settingsPage.ts'

// Intl puts no-break and narrow no-break spaces in some locales; compare them as spaces.
const plain = (s) => s.replace(/[  ]/g, ' ')

const ADDED = ['CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'INR', 'BRL', 'MXN', 'SGD', 'HKD', 'KRW', 'CNY', 'TRY', 'ZAR', 'NZD']

test('the currency list covers the originals and the new CoinGecko currencies, once each', () => {
  const codes = CURRENCIES.map((c) => c.code)
  for (const code of ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', ...ADDED]) assert.ok(codes.includes(code), code)
  assert.equal(new Set(codes).size, codes.length)
  assert.equal(codes.length, 22)
  assert.deepEqual(codes.slice(0, 4), ['USD', 'EUR', 'GBP', 'JPY'])
  const rest = codes.slice(4)
  assert.deepEqual(rest, [...rest].sort(), 'after the first four, alphabetical')
  for (const c of CURRENCIES) {
    assert.match(c.code, /^[A-Z]{3}$/)
    assert.ok(c.name.length > 2, c.code)
    // Every locale and currency pair is one Intl accepts.
    assert.doesNotThrow(() => new Intl.NumberFormat(c.locale, { style: 'currency', currency: c.code }), c.code)
  }
})

test('currency labels and lookups', () => {
  assert.equal(currencyLabel('CHF'), 'CHF · Swiss Franc')
  assert.equal(currencyLabel('USD'), 'USD · US Dollar')
  assert.equal(currencyLabel('XYZ'), 'XYZ')
  assert.equal(currencyLocale('EUR'), 'de-DE')
  assert.equal(currencyLocale('nope'), 'en-US')
  assert.equal(isCurrencyCode('KRW'), true)
  assert.equal(isCurrencyCode('krw'), false)
  assert.equal(isCurrencyCode(undefined), false)
  assert.equal(currencyDigits('JPY'), 0)
  assert.equal(currencyDigits('KRW'), 0)
  assert.equal(currencyDigits('USD'), 2)
  assert.equal(currencyDigits('not a code'), 2)
})

test('money is written the way each currency’s users write it', () => {
  const cases = {
    USD: '$1,234.50',
    EUR: '1.234,50 €',
    GBP: '£1,234.50',
    JPY: '￥1,235',
    KRW: '₩1,235',
    CHF: 'CHF 1’234.50',
    SEK: '1 234,50 kr',
    NOK: '1 234,50 kr',
    DKK: '1.234,50 kr.',
    CZK: '1 234,50 Kč',
    INR: '₹1,234.50',
    BRL: 'R$ 1.234,50',
    HKD: 'HK$1,234.50',
    CNY: '¥1,234.50',
    TRY: '₺1.234,50',
    ZAR: 'R 1 234,50'
  }
  for (const [code, expected] of Object.entries(cases)) {
    // Swiss grouping is an apostrophe; which one depends on the ICU version.
    assert.equal(plain(money(1234.5, code)).replace(/['’]/g, '’'), expected, code)
  }
  assert.equal(money(1234567.891, 'INR'), '₹12,34,567.89', 'lakh grouping')
})

test('JPY and KRW never show decimals; others always show their two', () => {
  for (const code of ['JPY', 'KRW']) {
    assert.doesNotMatch(money(1999.99, code), /[.,]\d{2}\D*$/, code)
    assert.match(money(5, code), /5$/, code)
  }
  for (const c of CURRENCIES.filter((c) => !['JPY', 'KRW'].includes(c.code))) {
    assert.match(plain(money(5, c.code)), /5[.,]00/, c.code)
  }
})

test('dust keeps two significant digits instead of rounding to zero', () => {
  assert.equal(money(0.0042), '$0.0042')
  assert.equal(money(0.0000123), '$0.000012')
  assert.equal(money(0.4, 'JPY'), '￥0.4')
  assert.equal(plain(money(0.004, 'EUR')), '0,004 €')
  assert.equal(money(0.01), '$0.01')
  assert.equal(money(0), '$0.00')
  assert.equal(money(-0), '$0.00', 'no negative zero')
  assert.equal(money(-0.4, 'USD', { maximumFractionDigits: 0 }), '$0', 'rounds to zero, so no sign')
  assert.equal(money(1, 'USD', { minimumFractionDigits: 0, maximumFractionDigits: 0 }), '$1')
  assert.equal(money(1234.56, 'USD', { maximumFractionDigits: 0 }), '$1,235', 'fewer decimals than the currency’s minimum')
})

test('money never prints NaN or Infinity', () => {
  for (const v of [NaN, Infinity, -Infinity]) {
    assert.equal(money(v), NO_VALUE)
    assert.equal(compactMoney(v), NO_VALUE)
    assert.equal(signedMoney(v), NO_VALUE)
    assert.equal(percent(v), NO_VALUE)
    assert.equal(tokenAmount(v), NO_VALUE)
  }
  assert.equal(tokenAmount(NaN, 'ETH'), `${NO_VALUE} ETH`)
})

test('negative money leads with the locale’s minus sign', () => {
  assert.equal(money(-1234.5), '-$1,234.50')
  assert.equal(plain(money(-1234.5, 'EUR')), '-1.234,50 €')
  assert.equal(plain(money(-5, 'CHF')), '-CHF 5.00', 'not CHF-5.00')
  assert.equal(plain(money(-5, 'SEK')), '−5,00 kr')
  assert.equal(money(-1500, 'JPY'), '-￥1,500')
  assert.equal(money(-0.004), '-$0.004')
})

test('signed money uses + and a true minus', () => {
  assert.equal(signedMoney(12), '+$12.00')
  assert.equal(signedMoney(-3.4), '−$3.40')
  assert.equal(signedMoney(0), '$0.00')
  assert.equal(plain(signedMoney(-3.4, 'EUR')), '−3,40 €')
  assert.equal(signedMoney(-1500, 'JPY'), '−￥1,500')
})

test('compact money: full amounts under 10,000, English K/M/B above it', () => {
  assert.equal(compactMoney(9999.99), '$9,999.99')
  assert.equal(compactMoney(12_345), '$12.3K')
  assert.equal(compactMoney(-1_234_567), '-$1.2M')
  assert.equal(compactMoney(2_500_000_000), '$2.5B')
  assert.equal(compactMoney(999_960), '$1M', 'no trailing .0')
  assert.equal(compactMoney(3_000_000), '$3M')
  assert.equal(compactMoney(12_345, 'GBP'), '£12.3k')
  assert.equal(compactMoney(2_500_000_000, 'GBP'), '£2.5bn', 'British English units')
  assert.equal(plain(compactMoney(12_345, 'EUR')), '12,3K €')
  assert.equal(plain(compactMoney(-1_234_567, 'EUR')), '-1,2M €')
  assert.equal(compactMoney(1_234_567, 'JPY'), '￥1.2M', 'not 123.5万')
  assert.equal(compactMoney(1_234_567, 'KRW'), '₩1.2M', 'not 123.5만')
  assert.equal(compactMoney(1_234_567, 'CNY'), '¥1.2M', 'not 123.5万')
  assert.equal(compactMoney(12_345, 'TRY'), '₺12,3K', 'not “B”, which reads as billion')
  assert.equal(plain(compactMoney(2_500_000, 'SEK')), '2,5M kr')
  assert.equal(plain(compactMoney(2_500_000, 'CHF')), 'CHF 2.5M')
  assert.equal(plain(compactMoney(2_500_000, 'BRL')), 'R$ 2,5M')
  assert.equal(compactMoney(1_234_567, 'INR'), '₹12.3L', 'lakh, as Indian English writes it')
  assert.equal(plain(compactMoney(-2_500_000, 'NOK')), '−2,5M kr', 'the locale’s own minus sign')
  for (const c of CURRENCIES) {
    const text = compactMoney(4_560_000, c.code)
    assert.doesNotMatch(text, /[　-鿿가-힯]/, `${c.code}: no CJK units`)
    assert.doesNotMatch(text, /Mio|Mrd|mln|mil|tn|mn/, `${c.code}: English units`)
    assert.match(plain(text), /4[.,]6[Mm]|45[.,]6L/, `${c.code}: ${text}`)
  }
})

test('token amounts: sensible precision, never scientific notation, never a false zero', () => {
  assert.equal(tokenAmount(0), '0')
  assert.equal(tokenAmount(-0), '0')
  assert.equal(tokenAmount(1.5, 'ETH'), '1.5 ETH')
  assert.equal(tokenAmount(0.123456789), '0.123457')
  assert.equal(tokenAmount(12.3456789), '12.3457')
  assert.equal(tokenAmount(12_345.678), '12,345.68')
  assert.equal(tokenAmount(0.00001234567), '0.00001235')
  assert.equal(tokenAmount(1e-7), '0.0000001')
  assert.equal(tokenAmount(1.23456789e-10, 'ETH'), '0.0000000001235 ETH')
  assert.equal(tokenAmount(1e21), '1,000,000,000,000,000,000,000')
  assert.equal(tokenAmount(-2.5), '-2.5')
  for (const v of [1e-7, 1e-12, 5e-18, 1e21, 1e25]) assert.doesNotMatch(tokenAmount(v), /e/i, String(v))
})

test('percentages', () => {
  assert.equal(percent(4.2), '+4.20%')
  assert.equal(percent(-1.234), '−1.23%')
  assert.equal(percent(0), '0.00%')
  assert.equal(percent(-0.001), '0.00%', 'rounds to zero, so no sign')
  assert.equal(percent(0.004), '0.00%')
  assert.equal(percent(12_345.678), '+12,345.68%')
  assert.equal(percent(3, false), '3.00%')
  assert.equal(percent(-3, false), '−3.00%', 'a loss keeps its sign')
})

test('relative time', () => {
  const now = Date.UTC(2026, 11, 9, 12, 0, 0)
  const ago = (ms) => relativeTime(now - ms, now)
  assert.equal(ago(0), 'just now')
  assert.equal(ago(9_000), 'just now')
  assert.equal(ago(-120_000), 'just now', 'a clock slightly ahead')
  assert.equal(ago(45_000), '45s ago')
  assert.equal(ago(90_000), '1m ago')
  assert.equal(ago(59 * 60_000 + 59_000), '59m ago')
  assert.equal(ago(60 * 60_000), '1h ago')
  assert.equal(ago(90 * 60_000), '1h ago', 'counts whole hours')
  assert.equal(ago(23 * 3_600_000 + 59 * 60_000), '23h ago')
  assert.equal(ago(24 * 3_600_000), '1d ago')
  assert.equal(ago(29 * 86_400_000), '29d ago')
  const older = ago(40 * 86_400_000)
  assert.doesNotMatch(older, /ago/)
  assert.doesNotMatch(older, /2026/, 'no year for this year')
  assert.match(ago(400 * 86_400_000), /2025/, 'the year for another year')
  assert.equal(relativeTime(NaN, now), NO_VALUE)
})

test('date and time show the year only when it isn’t this year', () => {
  const now = Date.UTC(2026, 5, 15, 12)
  assert.doesNotMatch(dateTime(now, now), /2026/)
  assert.match(dateTime(Date.UTC(2024, 5, 15, 12), now), /2024/)
  assert.equal(dateTime(NaN), NO_VALUE)
})

test('grouped addresses: 0x only for EVM', () => {
  assert.deepEqual(groupedAddress('0xAbCd1234ef'), ['0x', 'AbCd', '1234', 'ef'])
  assert.deepEqual(groupedAddress('bc1qxy2kgdyg'), ['bc1q', 'xy2k', 'gdyg'])
  assert.deepEqual(groupedAddress('rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh').slice(0, 2), ['rHb9', 'CJAW'])
  assert.deepEqual(groupedAddress('TJYeasTPa6gpEEfYqP5tCh3jvrFVjM1eYs')[0], 'TJYe')
  assert.equal(groupedAddress('7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV').join(''), '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV')
  assert.deepEqual(groupedAddress(''), [])
})

test('small helpers', () => {
  assert.equal(shortAddress('0x52908400098527886E0F7030069857D2E4169EE7'), '0x5290…9EE7')
  assert.equal(shortAddress('short'), 'short')
  assert.equal(initials('ledger nano'), 'LN')
  assert.equal(initials('metamask'), 'ME')
  assert.equal(initials('  '), '?')
  assert.equal(contrastText('#ffffff'), '#14161c')
  assert.equal(contrastText('#fff'), '#14161c', 'three-digit colours')
  assert.equal(contrastText('#000'), '#ffffff')
  assert.equal(contrastText('#1a1a1a'), '#ffffff')
  assert.equal(contrastText('nonsense'), '#fff')
})

test('settings accept every listed currency and nothing else', () => {
  for (const c of CURRENCIES) assert.equal(applySettingsPatch(DEFAULT_SETTINGS, { currency: c.code }).currency, c.code)
  for (const bad of ['usd', 'BTC', 'XYZ', '', 42, null]) {
    assert.equal(applySettingsPatch(DEFAULT_SETTINGS, { currency: bad }).currency, 'USD', String(bad))
  }
  assert.equal(normaliseSettings({ currency: 'SEK' }).currency, 'SEK')
  assert.equal(normaliseSettings({ currency: 'nope' }).currency, 'USD')
})

test('the Settings picker offers exactly the supported currencies, in the same order', () => {
  assert.deepEqual([...CURRENCY_CODES], CURRENCIES.map((c) => c.code))
  for (const code of CURRENCY_CODES) assert.match(currencyOptionLabel(code), new RegExp(`^${code} · \\S`), code)
})
