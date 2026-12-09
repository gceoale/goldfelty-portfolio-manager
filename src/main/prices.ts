import type { Store } from './store.ts'
import type { Settings } from '../shared/types.ts'

export interface PriceQuote {
  price: number
  change24h: number
  /** True when the quote came from cache because the provider was unreachable, or is too old to call current. */
  stale: boolean
}

const MEMORY_TTL_MS = 60_000
const REQUEST_TIMEOUT_MS = 12_000
/** Ids per request. Keeps URLs short and each call cheap against the free tier's limits. */
export const CHUNK_SIZE = 100

/** DefiLlama, used for USD prices only when the built-in CoinGecko source fails. */
const DEFILLAMA_URL = 'https://coins.llama.fi'
const BUILT_IN_HOST = 'api.coingecko.com'
/** A DefiLlama price older than this is shown, but marked stale. */
const FALLBACK_MAX_AGE_MS = 2 * 60 * 60_000
/** A currency rate older than this still converts, but the result is marked stale. */
const RATE_FRESH_MS = 6 * 60 * 60_000
/** Rates derived from the price cache are only used up to this age. */
const RATE_MAX_AGE_MS = 48 * 60 * 60_000
/** A usd and a local-currency cache entry count as a pair if fetched this close together. */
const PAIR_WINDOW_MS = 10 * 60_000

const memory = new Map<string, { price: number; change24h: number; at: number }>()
/** Units of a currency per US dollar, from CoinGecko's exchange rates. */
const rates = new Map<string, { rate: number; at: number }>()
/** Hosts that answered 429, with when they may be asked again. */
const backoff = new Map<string, { until: number; strikes: number }>()
const inflight = new Map<string, Promise<unknown>>()

let fallbackOverride: string | null | undefined

/** For tests only: send fallback requests here (or turn the fallback off with null). */
export function usePriceFallbackForTests(url: string | null | undefined): void {
  fallbackOverride = url
}

/**
 * Where to get USD prices when the main source fails. Only the built-in
 * CoinGecko source falls back: someone who set their own price source chose
 * where their price requests go, so they don't quietly go somewhere else.
 */
export function fallbackSourceFor(settings: Pick<Settings, 'priceProviderUrl'>): string | null {
  if (fallbackOverride !== undefined) return fallbackOverride
  try {
    return new URL(settings.priceProviderUrl).hostname === BUILT_IN_HOST ? DEFILLAMA_URL : null
  } catch {
    return null
  }
}

/**
 * How long to leave a provider alone after a 429. Honours Retry-After (seconds
 * or a date) and otherwise doubles from 30 seconds, never more than 10 minutes.
 */
export function backoffDelay(strikes: number, retryAfter: string | null, now = Date.now()): number {
  const cap = 10 * 60_000
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(cap, Math.max(1_000, seconds * 1000))
    const date = Date.parse(retryAfter)
    if (Number.isFinite(date)) return Math.min(cap, Math.max(1_000, date - now))
  }
  return Math.min(cap, 30_000 * 2 ** Math.max(0, strikes - 1))
}

function coolingDown(host: string): boolean {
  return (backoff.get(host)?.until ?? 0) > Date.now()
}

class RateLimited extends Error {}

/** GET a JSON document. Identical requests already in flight share one response. */
function getJson(url: URL): Promise<unknown> {
  const key = url.href
  const pending = inflight.get(key)
  if (pending) return pending
  const request = (async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const response = await fetch(url, { headers: { accept: 'application/json' }, signal: controller.signal })
      if (response.status === 429) {
        const strikes = (backoff.get(url.host)?.strikes ?? 0) + 1
        backoff.set(url.host, { strikes, until: Date.now() + backoffDelay(strikes, response.headers.get('retry-after')) })
        await response.body?.cancel().catch(() => undefined)
        throw new RateLimited(`${url.host} is rate limiting`)
      }
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
      const body = await response.json()
      backoff.delete(url.host)
      return body
    } finally {
      clearTimeout(timer)
    }
  })()
  inflight.set(key, request)
  request.then(
    () => inflight.delete(key),
    () => inflight.delete(key)
  )
  return request
}

function chunks<T>(items: T[], size = CHUNK_SIZE): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function validPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

interface Fresh {
  price: number
  change24h: number
}

/**
 * CoinGecko, a chunk at a time. `failed` holds ids that could not be asked
 * (provider down, offline, rate limited); ids it answered without a price are
 * in neither list, since another source won't know them either.
 */
async function fromCoinGecko(ids: string[], currency: string, settings: Settings): Promise<{ quotes: Map<string, Fresh>; failed: string[] }> {
  const quotes = new Map<string, Fresh>()
  const failed: string[] = []
  const base = settings.priceProviderUrl.replace(/\/$/, '')
  let broken = false
  for (const chunk of chunks(ids)) {
    const url = new URL(`${base}/simple/price`)
    if (broken || coolingDown(url.host)) {
      failed.push(...chunk)
      continue
    }
    url.searchParams.set('ids', chunk.join(','))
    url.searchParams.set('vs_currencies', currency)
    url.searchParams.set('include_24hr_change', 'true')
    try {
      const payload = (await getJson(url)) as Record<string, Record<string, unknown> | undefined> | null
      for (const id of chunk) {
        const entry = payload?.[id]
        const price = entry?.[currency]
        if (validPrice(price)) quotes.set(id, { price, change24h: finiteOr(entry?.[`${currency}_24h_change`], 0) })
      }
    } catch {
      // Down, offline or rate limited: the rest would fail the same way, and
      // each try could take the full timeout.
      broken = true
      failed.push(...chunk)
    }
  }
  return { quotes, failed }
}

/** USD prices from DefiLlama, keyed by CoinGecko id. Missing ids are simply absent. */
async function fromDefiLlama(base: string, ids: string[]): Promise<Map<string, Fresh & { at: number }>> {
  const out = new Map<string, Fresh & { at: number }>()
  const root = base.replace(/\/$/, '')
  for (const chunk of chunks(ids)) {
    const coins = chunk.map((id) => `coingecko:${encodeURIComponent(id)}`).join(',')
    const priceUrl = new URL(`${root}/prices/current/${coins}`)
    if (coolingDown(priceUrl.host)) break
    const changeUrl = new URL(`${root}/percentage/${coins}`)
    changeUrl.searchParams.set('period', '24h')
    const [prices, changes] = await Promise.allSettled([getJson(priceUrl), getJson(changeUrl)])
    if (prices.status === 'rejected') break
    const priced = (prices.value as { coins?: Record<string, { price?: unknown; timestamp?: unknown } | undefined> } | null)?.coins ?? {}
    const changed = changes.status === 'fulfilled' ? ((changes.value as { coins?: Record<string, unknown> } | null)?.coins ?? {}) : {}
    for (const id of chunk) {
      const entry = priced[`coingecko:${id}`]
      if (!validPrice(entry?.price)) continue
      const at = typeof entry.timestamp === 'number' && entry.timestamp > 0 ? entry.timestamp * 1000 : Date.now()
      out.set(id, { price: entry.price, change24h: finiteOr(changed[`coingecko:${id}`], 0), at })
    }
  }
  return out
}

/**
 * Units of `currency` per US dollar: a recent CoinGecko exchange rate, or
 * failing that one implied by the cache, where the same coin was priced in
 * both currencies at about the same time. Null when neither is known.
 */
async function usdRate(currency: string, settings: Settings, store: Store): Promise<{ rate: number; at: number } | null> {
  const now = Date.now()
  const known = rates.get(currency)
  if (known && now - known.at < RATE_FRESH_MS) return known

  const url = new URL(`${settings.priceProviderUrl.replace(/\/$/, '')}/exchange_rates`)
  if (!coolingDown(url.host)) {
    try {
      const table = ((await getJson(url)) as { rates?: Record<string, { value?: unknown } | undefined> } | null)?.rates
      const local = table?.[currency]?.value
      const usd = table?.usd?.value
      if (validPrice(local) && validPrice(usd) && local > 0 && usd > 0) {
        const fresh = { rate: local / usd, at: now }
        rates.set(currency, fresh)
        return fresh
      }
    } catch {
      // Fall through to the cache.
    }
  }

  const fromCache = impliedRate(currency, store, now)
  if (fromCache && (!known || fromCache.at > known.at)) return fromCache
  return known && now - known.at < RATE_MAX_AGE_MS ? known : fromCache
}

function impliedRate(currency: string, store: Store, now: number): { rate: number; at: number } | null {
  const cache = store.cachedPrices()
  const pairs: Array<{ rate: number; at: number }> = []
  for (const [key, usd] of Object.entries(cache)) {
    if (!key.startsWith('usd:')) continue
    const local = cache[`${currency}:${key.slice(4)}`]
    if (!local || !(usd.price > 0) || !(local.price > 0)) continue
    if (Math.abs(usd.at - local.at) > PAIR_WINDOW_MS) continue
    const at = Math.min(usd.at, local.at)
    if (now - at > RATE_MAX_AGE_MS) continue
    pairs.push({ rate: local.price / usd.price, at })
  }
  if (pairs.length === 0) return null
  // The most recent pairs, and their median, so one odd coin can't skew it.
  const recent = pairs.sort((a, b) => b.at - a.at).slice(0, 9)
  const sorted = recent.map((p) => p.rate).sort((a, b) => a - b)
  const mid = sorted.length >> 1
  const rate = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return { rate, at: recent[recent.length - 1].at }
}

/**
 * Prices for a set of provider ids. Never throws and never invents a price.
 * Large lists go in chunks; a rate-limited provider is left alone for a while.
 * If CoinGecko (the built-in source) fails, USD prices come from DefiLlama, and
 * other currencies are converted from those with a known exchange rate. If all
 * of that fails, the last known price is returned marked `stale`, and the UI
 * says so rather than quietly showing a wrong total.
 */
export async function fetchPrices(
  ids: string[],
  settings: Settings,
  store: Store,
  /** Price in this currency instead of the display currency, e.g. 'usd' for fees. */
  inCurrency?: string
): Promise<Record<string, PriceQuote>> {
  const currency = (inCurrency ?? settings.currency).toLowerCase()
  const unique = [...new Set(ids)].filter(Boolean).sort()
  const out: Record<string, PriceQuote> = {}
  if (unique.length === 0) return out

  const now = Date.now()
  const missing = unique.filter((id) => {
    const hit = memory.get(`${currency}|${id}`)
    if (hit && now - hit.at < MEMORY_TTL_MS) {
      out[id] = { price: hit.price, change24h: hit.change24h, stale: false }
      return false
    }
    return true
  })
  if (missing.length === 0) return out

  const remember = (id: string, { price, change24h }: Fresh): void => {
    out[id] = { price, change24h, stale: false }
    memory.set(`${currency}|${id}`, { price, change24h, at: Date.now() })
  }

  const { quotes, failed } = await fromCoinGecko(missing, currency, settings).catch(() => ({ quotes: new Map<string, Fresh>(), failed: missing }))
  const persist: Record<string, Fresh> = {}
  for (const [id, quote] of quotes) {
    remember(id, quote)
    persist[id] = quote
  }
  if (Object.keys(persist).length > 0) store.cachePrices(persist, currency)

  const fallback = failed.length > 0 ? fallbackSourceFor(settings) : null
  if (fallback) {
    try {
      const usd = await fromDefiLlama(fallback, failed)
      const rate = usd.size > 0 && currency !== 'usd' ? await usdRate(currency, settings, store) : null
      const usdPersist: Record<string, Fresh> = {}
      for (const [id, quote] of usd) {
        const old = Date.now() - quote.at > FALLBACK_MAX_AGE_MS
        if (currency === 'usd') {
          if (old) out[id] = { price: quote.price, change24h: quote.change24h, stale: true }
          else remember(id, quote)
        } else if (rate) {
          // A percentage change is the same in any currency, near enough over a day.
          const converted = { price: quote.price * rate.rate, change24h: quote.change24h }
          if (old || Date.now() - rate.at > RATE_FRESH_MS) out[id] = { ...converted, stale: true }
          else remember(id, converted)
        }
        if (!old) usdPersist[id] = { price: quote.price, change24h: quote.change24h }
      }
      // Real USD prices: worth keeping for fees and for later conversions.
      if (Object.keys(usdPersist).length > 0) store.cachePrices(usdPersist, 'usd')
    } catch {
      // Fall through to the cache below.
    }
  }

  for (const id of missing) if (!out[id]) applyCached(id, currency, out, store)
  return out
}

function applyCached(id: string, currency: string, out: Record<string, PriceQuote>, store: Store): void {
  // Cached prices are kept per currency, so a fallback never shows euros as dollars.
  const cached = store.cachedPrices()[`${currency}:${id}`]
  out[id] = cached
    ? { price: cached.price, change24h: cached.change24h, stale: true }
    : { price: 0, change24h: 0, stale: true }
}

/** Forget remembered quotes and rates, e.g. when the display currency changes. */
export function clearPriceMemory(): void {
  memory.clear()
  rates.clear()
}

/** For tests only: also forget rate-limit backoffs. */
export function resetPricesForTests(): void {
  clearPriceMemory()
  backoff.clear()
  inflight.clear()
}
