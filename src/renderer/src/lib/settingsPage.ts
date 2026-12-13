import type { Settings } from '@shared/types.ts'

/**
 * Plain helpers for the Settings page: its section index, the choices its
 * pickers offer, and how they read. Kept free of React and the DOM so they
 * can be tested on their own.
 */

/** The page's sections, in the order they appear. Ids are also the anchors. */
export const SETTINGS_SECTIONS = [
  { id: 'wallets', label: 'Wallets' },
  { id: 'account', label: 'Account' },
  { id: 'security', label: 'Security' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'alerts', label: 'Price alerts' },
  { id: 'networks', label: 'Networks' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'fees', label: 'Fees and terms' },
  { id: 'data', label: 'Data' },
  { id: 'updates', label: 'Updates' },
  { id: 'about', label: 'About' }
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']

/** The DOM id of a section, namespaced so it can’t clash with anything else on the page. */
export const sectionAnchor = (id: SettingsSectionId): string => `settings-${id}`

/**
 * Which section the reader is in: the last one whose top has scrolled past
 * `line` (a little below the toolbar). At the very bottom of the page the last
 * section wins, since short ones there may never reach the line.
 */
export function currentSection<T extends string>(tops: ReadonlyArray<{ id: T; top: number }>, line: number, atBottom: boolean): T | null {
  if (tops.length === 0) return null
  if (atBottom) return tops[tops.length - 1].id
  let current = tops[0].id
  for (const s of tops) {
    if (s.top <= line) current = s.id
    else break
  }
  return current
}

/**
 * The display currencies the picker offers, in the order it lists them. To add
 * one, add its code here (and to `Settings['currency']` and the main process’s
 * list, which decide what is accepted). Labels come from the runtime.
 */
export const CURRENCY_CODES: ReadonlyArray<Settings['currency']> = [
  'USD', 'EUR', 'GBP', 'JPY',
  'AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'HKD', 'INR', 'KRW', 'MXN', 'NOK', 'NZD', 'PLN', 'SEK', 'SGD', 'TRY', 'ZAR'
]

/** "USD · US Dollar". Falls back to the bare code where the runtime has no name for it. */
export function currencyOptionLabel(code: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'currency' }).of(code)
    return name && name !== code ? `${code} · ${name}` : code
  } catch {
    return code
  }
}

/** The preset choices plus whatever is set now, so a picker never shows a value it doesn’t list. */
export function withCurrent(presets: readonly number[], current: number): number[] {
  const all = Number.isFinite(current) ? [...presets, current] : [...presets]
  return [...new Set(all)].sort((a, b) => a - b)
}

/** "30 seconds", "1 minute", "2 hours", "90 seconds". */
export function formatDuration(seconds: number): string {
  const unit = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
  if (seconds >= 3600 && seconds % 3600 === 0) return unit(seconds / 3600, 'hour')
  if (seconds >= 60 && seconds % 60 === 0) return unit(seconds / 60, 'minute')
  return unit(seconds, 'second')
}

/** Minutes. The main process accepts 1 to 120. */
export const AUTO_LOCK_PRESETS = [1, 5, 10, 15, 30, 60, 120] as const

/** Seconds. The main process accepts 15 to 3600. */
export const REFRESH_PRESETS = [30, 60, 120, 300, 600, 1800, 3600] as const

/** Where prices come from unless the user says otherwise. Matches DEFAULT_SETTINGS in src/main/settings.ts. */
export const DEFAULT_PRICE_SOURCE = 'https://api.coingecko.com/api/v3'

/** "api.coingecko.com" for a URL, or the text as given when it isn’t one. */
export function endpointHost(raw: string): string {
  try {
    return new URL(raw).host
  } catch {
    return raw
  }
}

/** The fee’s range of rates, lowest to highest: "0.3–0.5%". Rates are in basis points. */
export function feeRangeLabel(tiers: ReadonlyArray<{ bps: number }>): string {
  const rates = tiers.map((t) => t.bps).filter((bps) => Number.isFinite(bps) && bps >= 0)
  if (rates.length === 0) return '0%'
  const pct = (bps: number): string => String(Number((bps / 100).toFixed(2)))
  const low = Math.min(...rates)
  const high = Math.max(...rates)
  return low === high ? `${pct(high)}%` : `${pct(low)}–${pct(high)}%`
}

/** "macOS", "Windows", "Linux", for the About section. */
export function platformName(platform: string | undefined): string {
  switch (platform) {
    case 'darwin':
      return 'macOS'
    case 'win32':
      return 'Windows'
    case 'linux':
      return 'Linux'
    default:
      return platform ?? ''
  }
}

/** "Version 1.3.0 · macOS · arm64", leaving out whatever isn’t known yet. */
export function aboutLine(status: { version?: string; platform?: string; arch?: string } | null | undefined): string {
  const parts = [status?.version ? `Version ${status.version}` : '', platformName(status?.platform), status?.arch ?? '']
  return parts.filter(Boolean).join(' · ')
}
