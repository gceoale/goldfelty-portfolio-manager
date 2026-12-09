import type { Settings } from './types.ts'

/**
 * The display currencies Goldfelty offers. Every one is a CoinGecko
 * `vs_currency`, so prices come back in it directly, without converting
 * through USD on our side.
 *
 * Both processes read this list: the main process to accept a setting, the
 * renderer to format money and fill the currency picker.
 */

export type CurrencyCode = Settings['currency']

export interface CurrencyInfo {
  code: CurrencyCode
  /** English name, as the picker shows it. */
  name: string
  /** The locale whose number style people who use this currency expect. */
  locale: string
}

// A Record keyed by the union, so the compiler insists every currency in
// Settings['currency'] is described here, and nothing else is.
const INFO: Record<CurrencyCode, Omit<CurrencyInfo, 'code'>> = {
  USD: { name: 'US Dollar', locale: 'en-US' },
  EUR: { name: 'Euro', locale: 'de-DE' },
  GBP: { name: 'British Pound', locale: 'en-GB' },
  JPY: { name: 'Japanese Yen', locale: 'ja-JP' },
  AUD: { name: 'Australian Dollar', locale: 'en-AU' },
  BRL: { name: 'Brazilian Real', locale: 'pt-BR' },
  CAD: { name: 'Canadian Dollar', locale: 'en-CA' },
  CHF: { name: 'Swiss Franc', locale: 'de-CH' },
  CNY: { name: 'Chinese Yuan', locale: 'zh-CN' },
  CZK: { name: 'Czech Koruna', locale: 'cs-CZ' },
  DKK: { name: 'Danish Krone', locale: 'da-DK' },
  HKD: { name: 'Hong Kong Dollar', locale: 'en-HK' },
  INR: { name: 'Indian Rupee', locale: 'en-IN' },
  KRW: { name: 'South Korean Won', locale: 'ko-KR' },
  MXN: { name: 'Mexican Peso', locale: 'es-MX' },
  NOK: { name: 'Norwegian Krone', locale: 'nb-NO' },
  NZD: { name: 'New Zealand Dollar', locale: 'en-NZ' },
  PLN: { name: 'Polish Zloty', locale: 'pl-PL' },
  SEK: { name: 'Swedish Krona', locale: 'sv-SE' },
  SGD: { name: 'Singapore Dollar', locale: 'en-SG' },
  TRY: { name: 'Turkish Lira', locale: 'tr-TR' },
  ZAR: { name: 'South African Rand', locale: 'en-ZA' }
}

/**
 * Every supported currency, in picker order: the four most used first, then
 * the rest alphabetically by code.
 */
export const CURRENCIES: ReadonlyArray<CurrencyInfo> = (Object.keys(INFO) as CurrencyCode[]).map((code) => ({ code, ...INFO[code] }))

export const CURRENCY_BY_CODE: ReadonlyMap<string, CurrencyInfo> = new Map(CURRENCIES.map((c) => [c.code, c]))

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && CURRENCY_BY_CODE.has(value)
}

/** "CHF · Swiss Franc", for a picker. An unknown code is shown as itself. */
export function currencyLabel(code: string): string {
  const info = CURRENCY_BY_CODE.get(code)
  return info ? `${info.code} · ${info.name}` : code
}
