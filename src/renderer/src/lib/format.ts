import { CURRENCY_BY_CODE } from '../../../shared/currencies.ts'

export { CURRENCIES, currencyLabel, isCurrencyCode } from '../../../shared/currencies.ts'
export type { CurrencyCode, CurrencyInfo } from '../../../shared/currencies.ts'

/** Shown in place of a number that isn’t one (NaN, Infinity). */
export const NO_VALUE = '—'

/** The locale a currency is written in: 1.234,56 € for euros, ₹12,34,567.00 for rupees. */
export function currencyLocale(currency: string): string {
  return CURRENCY_BY_CODE.get(currency)?.locale ?? 'en-US'
}

// Intl.NumberFormat is slow to build and these run for every row of every table.
const formatters = new Map<string, Intl.NumberFormat>()
function formatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let fmt = formatters.get(key)
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, options)
    formatters.set(key, fmt)
  }
  return fmt
}

/** Minor-unit digits: 2 for most currencies, 0 for JPY and KRW. */
export function currencyDigits(currency: string): number {
  try {
    return formatter('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

/** -0 prints as "-0.00"; nobody means that. */
const unsigned0 = (value: number): number => (value === 0 ? 0 : value)

/** The locale’s minus sign: "-" mostly, "−" in Swedish and Norwegian. */
function minusSign(locale: string): string {
  return formatter(locale, {}).formatToParts(-1).find((p) => p.type === 'minusSign')?.value ?? '-'
}

/**
 * A money amount in the currency’s own style and minor units: $1,234.56,
 * 1.234,56 €, ￥1,235. Amounts too small to show in minor units (dust) keep
 * two significant digits rather than rounding to zero: $0.0042. A negative
 * amount always leads with its minus sign (-CHF 5.00, not CHF-5.00), and an
 * amount that rounds to zero has none.
 */
export function money(value: number, currency = 'USD', options: Intl.NumberFormatOptions = {}): string {
  if (!Number.isFinite(value)) return NO_VALUE
  const abs = Math.abs(value)
  const minor = currencyDigits(currency)
  const dust = abs > 0 && abs < 10 ** -minor
  const digits: Intl.NumberFormatOptions = dust
    ? { minimumSignificantDigits: 1, maximumSignificantDigits: 2 }
    : { minimumFractionDigits: minor, maximumFractionDigits: minor }
  const merged: Intl.NumberFormatOptions = { style: 'currency', currency, ...digits, ...options }
  // A caller asking for fewer decimals than the currency’s minimum (say, whole
  // dollars) gets them, rather than a RangeError from Intl.
  const { minimumFractionDigits: min, maximumFractionDigits: max } = merged
  if (min !== undefined && max !== undefined && min > max) merged.minimumFractionDigits = max
  const locale = currencyLocale(currency)
  const text = formatter(locale, merged).format(abs)
  return value < 0 && /[1-9]/.test(text) ? `${minusSign(locale)}${text}` : text
}

// One decimal at most, and none when it would be zero: $1M, not $1.0M.
// (trailingZeroDisplay is newer than the TypeScript lib this project targets.)
const COMPACT = { maximumFractionDigits: 1, trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions

/**
 * Short money for tight spaces: $12.3K, $4.5M, 1,2M €. Under 10,000 this is
 * just `money`. Abbreviations are always English: K, M, B (k, m, bn in
 * British English; lakh and crore for rupees), since the interface is in
 * English: German “Mio.”,
 * Japanese 万 or Turkish “B” (thousand) would read wrongly here. The
 * currency symbol, its position and the decimal mark stay the currency’s own.
 */
export function compactMoney(value: number, currency = 'USD'): string {
  if (!Number.isFinite(value)) return NO_VALUE
  if (Math.abs(value) < 10_000) return money(value, currency)
  const locale = currencyLocale(currency)
  if (locale.startsWith('en-')) return formatter(locale, { ...COMPACT, style: 'currency', currency, notation: 'compact' }).format(value)

  // Number and suffix from English, everything else from the currency’s locale.
  // Where the symbol goes, and what separates it from the number.
  const layout = formatter(locale, { style: 'currency', currency }).formatToParts(1)
  const symbolIndex = layout.findIndex((p) => p.type === 'currency')
  const symbolFirst = symbolIndex < layout.findIndex((p) => p.type === 'integer')
  const between = layout[symbolFirst ? symbolIndex + 1 : symbolIndex - 1]
  const gap = between?.type === 'literal' ? between.value : ''
  const symbol = layout[symbolIndex]?.value ?? currency
  // The locale’s decimal mark and group separator. Plain numbers, not
  // currency, since yen and won have no decimals to take a mark from. Five
  // integer digits, so even locales that skip grouping for 1234 show theirs.
  const marks = formatter(locale, { minimumFractionDigits: 1 }).formatToParts(12345.5)
  const mark = (type: string, fallback: string): string => marks.find((p) => p.type === type)?.value ?? fallback

  const english = formatter('en-US', { ...COMPACT, notation: 'compact' }).formatToParts(Math.abs(value))
  const amount = english
    .map((p) => (p.type === 'decimal' ? mark('decimal', '.') : p.type === 'group' ? mark('group', ',') : p.value))
    .join('')
  const sign = value < 0 ? minusSign(locale) : ''
  return symbolFirst ? `${sign}${symbol}${gap}${amount}` : `${sign}${amount}${gap}${symbol}`
}

/** A change in money with an explicit sign: +$12.00, −$3.40, $0.00. */
export function signedMoney(value: number, currency = 'USD'): string {
  if (!Number.isFinite(value)) return NO_VALUE
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${money(Math.abs(value), currency)}`
}

/**
 * Token amounts need more precision than fiat, but not eighteen decimals of
 * it. Always plain digits, never 1e-7: tiny amounts keep four significant
 * digits (0.00000001234), so a real balance never shows as 0.
 */
export function tokenAmount(amount: number, symbol?: string): string {
  if (!Number.isFinite(amount)) return symbol ? `${NO_VALUE} ${symbol}` : NO_VALUE
  const abs = Math.abs(amount)
  let options: Intl.NumberFormatOptions
  if (abs === 0) options = { maximumFractionDigits: 0 }
  else if (abs < 0.0001) options = { maximumSignificantDigits: 4 }
  else if (abs < 1) options = { maximumFractionDigits: 6 }
  else if (abs < 1000) options = { maximumFractionDigits: 4 }
  else options = { maximumFractionDigits: 2 }
  const text = formatter('en-US', options).format(unsigned0(amount))
  return symbol ? `${text} ${symbol}` : text
}

/**
 * A percentage to two decimals, with + on gains and a true minus (−) on
 * losses so it lines up with `signedMoney`: +4.20%, −0.35%, 0.00%.
 */
export function percent(value: number, withSign = true): string {
  if (!Number.isFinite(value)) return NO_VALUE
  const text = formatter('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(value))
  // Whatever rounds to zero is shown unsigned, not as “−0.00%”.
  const zero = /^0(\.0+)?$/.test(text)
  const sign = zero ? '' : value < 0 ? '−' : withSign && value > 0 ? '+' : ''
  return `${sign}${text}%`
}

export function shortAddress(address: string, lead = 6, tail = 4): string {
  if (!address || address.length <= lead + tail + 2) return address
  return `${address.slice(0, lead)}…${address.slice(-tail)}`
}

export function initials(text: string): string {
  const cleaned = text.trim()
  if (!cleaned) return '?'
  const parts = cleaned.split(/[\s_-]+/).filter(Boolean)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/**
 * How long ago, briefly: “just now”, “45s ago”, “12m ago”, “3h ago”,
 * “6d ago”, then the date (“Mar 4”, or “Mar 4, 2025” in another year).
 * Times slightly in the future (clocks disagree) count as just now.
 */
export function relativeTime(timestamp: number, now = Date.now()): string {
  if (!Number.isFinite(timestamp)) return NO_VALUE
  const seconds = Math.floor((now - timestamp) / 1000)
  if (seconds < 10) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  const d = new Date(timestamp)
  const otherYear = d.getFullYear() !== new Date(now).getFullYear()
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(otherYear ? { year: 'numeric' } : {}) })
}

/** “Mar 4, 3:07 PM”, with the year when it isn’t this year. */
export function dateTime(timestamp: number, now = Date.now()): string {
  if (!Number.isFinite(timestamp)) return NO_VALUE
  const d = new Date(timestamp)
  const otherYear = d.getFullYear() !== new Date(now).getFullYear()
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(otherYear ? { year: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit'
  })
}

/** Deterministic readable text colour for a coloured circle. */
export function contrastText(hex: string): string {
  let value = hex.replace('#', '')
  if (value.length === 3) value = value.replace(/./g, (c) => c + c)
  if (value.length < 6) return '#fff'
  const r = parseInt(value.slice(0, 2), 16)
  const g = parseInt(value.slice(2, 4), 16)
  const b = parseInt(value.slice(4, 6), 16)
  if ([r, g, b].some(Number.isNaN)) return '#fff'
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.62 ? '#14161c' : '#ffffff'
}

/**
 * An address in groups of four, which is how people actually compare them.
 * EVM addresses keep their 0x as a group of its own; Bitcoin, Solana and
 * the rest are grouped as they are.
 */
export function groupedAddress(address: string): string[] {
  const evm = /^0x/i.test(address)
  const body = evm ? address.slice(2) : address
  const groups = evm ? [address.slice(0, 2)] : []
  for (let i = 0; i < body.length; i += 4) groups.push(body.slice(i, i + 4))
  return groups
}
