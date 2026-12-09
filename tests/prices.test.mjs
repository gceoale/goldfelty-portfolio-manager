import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { Store } from '../src/main/store.ts'
import { DEFAULT_SETTINGS } from '../src/main/settings.ts'
import {
  CHUNK_SIZE,
  backoffDelay,
  fallbackSourceFor,
  fetchPrices,
  resetPricesForTests,
  usePriceFallbackForTests
} from '../src/main/prices.ts'

const USD = { ethereum: 2_000, bitcoin: 100_000, solana: 150, tether: 1 }
// Units of each currency per BTC, as CoinGecko's /exchange_rates reports them.
const BTC_RATES = { usd: 100_000, eur: 90_000, gbp: 80_000 }

/* ---- Mock CoinGecko ------------------------------------------------------------------- */

const gecko = { mode: 'ok', retryAfter: '30', rates: true, requests: [] }
const geckoServer = createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  gecko.requests.push(url)
  const json = (status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
  }
  if (url.pathname === '/exchange_rates') {
    if (!gecko.rates || gecko.mode === '429') return json(gecko.mode === '429' ? 429 : 500, {})
    return json(200, { rates: Object.fromEntries(Object.entries(BTC_RATES).map(([k, value]) => [k, { value }])) })
  }
  if (gecko.mode === '429') return json(429, { status: { error_code: 429 } }, gecko.retryAfter ? { 'retry-after': gecko.retryAfter } : {})
  if (gecko.mode === '500') return json(500, {})
  const cur = url.searchParams.get('vs_currencies')
  const factor = BTC_RATES[cur] / BTC_RATES.usd
  const ids = (url.searchParams.get('ids') ?? '').split(',')
  json(200, Object.fromEntries(ids.filter((id) => USD[id] || id.startsWith('coin-')).map((id) => [id, { [cur]: (USD[id] ?? 1) * factor, [`${cur}_24h_change`]: 2.5 }])))
})

/* ---- Mock DefiLlama ------------------------------------------------------------------- */

const llama = { mode: 'ok', changes: true, timestamp: null, requests: [] }
const llamaServer = createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  llama.requests.push(url)
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (llama.mode === '500') return json(500, {})
  const [, kind, ...rest] = url.pathname.split('/')
  const coins = decodeURIComponent(rest.at(-1)).split(',')
  const known = coins.filter((c) => USD[c.replace('coingecko:', '')])
  const ts = llama.timestamp ?? Math.floor(Date.now() / 1000)
  if (kind === 'prices') return json(200, { coins: Object.fromEntries(known.map((c) => [c, { price: USD[c.slice(10)], symbol: 'X', timestamp: ts, confidence: 0.99 }])) })
  if (kind === 'percentage') return llama.changes ? json(200, { coins: Object.fromEntries(known.map((c) => [c, -1.5])) }) : json(500, {})
  json(404, {})
})

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)))
const geckoUrl = await listen(geckoServer)
const llamaUrl = await listen(llamaServer)
test.after(() => {
  usePriceFallbackForTests(undefined)
  for (const s of [geckoServer, llamaServer]) {
    s.closeAllConnections()
    s.close()
  }
})

const SETTINGS = { ...DEFAULT_SETTINGS, currency: 'USD', priceProviderUrl: geckoUrl }

function openStore(t) {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-prices-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir)
  store.open(randomBytes(32))
  return store
}

beforeEach(() => {
  resetPricesForTests()
  usePriceFallbackForTests(llamaUrl)
  Object.assign(gecko, { mode: 'ok', retryAfter: '30', rates: true, requests: [] })
  Object.assign(llama, { mode: 'ok', changes: true, timestamp: null, requests: [] })
})

const priceCalls = () => gecko.requests.filter((u) => u.pathname === '/simple/price')

/* ---- Tests ---------------------------------------------------------------------------- */

test('large id lists go to CoinGecko in chunks, and every id is priced', async (t) => {
  const store = openStore(t)
  const ids = Array.from({ length: 2 * CHUNK_SIZE + 17 }, (_, i) => `coin-${i}`)
  const quotes = await fetchPrices([...ids, 'ethereum'], SETTINGS, store)
  const calls = priceCalls()
  assert.equal(calls.length, 3)
  for (const call of calls) assert.ok(call.searchParams.get('ids').split(',').length <= CHUNK_SIZE)
  assert.equal(Object.keys(quotes).length, ids.length + 1)
  assert.deepEqual(quotes.ethereum, { price: 2_000, change24h: 2.5, stale: false })
  assert.equal(llama.requests.length, 0, 'no fallback when CoinGecko answers')
  assert.equal(store.cachedPrices()['usd:ethereum'].price, 2_000)
})

test('a 429 falls back to DefiLlama for USD and leaves CoinGecko alone for a while', async (t) => {
  const store = openStore(t)
  gecko.mode = '429'
  const quotes = await fetchPrices(['ethereum', 'bitcoin'], SETTINGS, store)
  assert.deepEqual(quotes.ethereum, { price: 2_000, change24h: -1.5, stale: false })
  assert.deepEqual(quotes.bitcoin, { price: 100_000, change24h: -1.5, stale: false })
  assert.equal(priceCalls().length, 1)
  assert.ok(llama.requests.some((u) => u.pathname.startsWith('/prices/current/') && u.pathname.includes('coingecko:ethereum')))
  assert.equal(store.cachedPrices()['usd:bitcoin'].price, 100_000, 'real USD prices are cached')

  // Within the back-off, CoinGecko isn't asked at all, even once it would answer.
  gecko.mode = 'ok'
  const more = await fetchPrices(['solana'], SETTINGS, store)
  assert.equal(more.solana.price, 150)
  assert.equal(priceCalls().length, 1)
})

test('a failing chunk stops the rest, rather than waiting on each in turn', async (t) => {
  const store = openStore(t)
  gecko.mode = '500'
  const ids = Array.from({ length: 2 * CHUNK_SIZE }, (_, i) => `coin-${i}`)
  await fetchPrices([...ids, 'ethereum'], SETTINGS, store)
  assert.equal(priceCalls().length, 1)
})

test('ids CoinGecko answered without a price are not sent to the fallback', async (t) => {
  const store = openStore(t)
  const quotes = await fetchPrices(['ethereum', 'unknown-coin'], SETTINGS, store)
  assert.deepEqual(quotes['unknown-coin'], { price: 0, change24h: 0, stale: true })
  assert.equal(llama.requests.length, 0)
})

test('missing 24h changes from DefiLlama do not lose the price', async (t) => {
  const store = openStore(t)
  gecko.mode = '500'
  llama.changes = false
  const quotes = await fetchPrices(['ethereum'], SETTINGS, store)
  assert.deepEqual(quotes.ethereum, { price: 2_000, change24h: 0, stale: false })
})

test('an old DefiLlama price is shown but marked stale, and not cached as current', async (t) => {
  const store = openStore(t)
  gecko.mode = '500'
  llama.timestamp = Math.floor(Date.now() / 1000) - 5 * 3600
  const quotes = await fetchPrices(['ethereum'], SETTINGS, store)
  assert.deepEqual(quotes.ethereum, { price: 2_000, change24h: -1.5, stale: true })
  assert.equal(store.cachedPrices()['usd:ethereum'], undefined)
})

test('other currencies convert DefiLlama’s USD price with CoinGecko’s exchange rate', async (t) => {
  const store = openStore(t)
  gecko.mode = '500'
  gecko.rates = true
  const quotes = await fetchPrices(['ethereum'], { ...SETTINGS, currency: 'EUR' }, store)
  assert.equal(quotes.ethereum.stale, false)
  assert.ok(Math.abs(quotes.ethereum.price - 1_800) < 1e-9, `got ${quotes.ethereum.price}`)
  assert.equal(store.cachedPrices()['eur:ethereum'], undefined, 'converted prices are not cached as CoinGecko’s')
  assert.equal(store.cachedPrices()['usd:ethereum'].price, 2_000)
})

test('when CoinGecko is rate limited, the rate comes from the cache’s own price pairs', async (t) => {
  const store = openStore(t)
  // An earlier session priced these in both currencies at about the same time.
  store.cachePrices({ bitcoin: { price: 100_000, change24h: 0 }, tether: { price: 1, change24h: 0 } }, 'usd')
  store.cachePrices({ bitcoin: { price: 80_000, change24h: 0 }, tether: { price: 0.8, change24h: 0 } }, 'gbp')
  gecko.mode = '429'
  const quotes = await fetchPrices(['ethereum'], { ...SETTINGS, currency: 'GBP' }, store)
  assert.equal(gecko.requests.filter((u) => u.pathname === '/exchange_rates').length, 0, 'no exchange-rate call during the back-off')
  assert.ok(Math.abs(quotes.ethereum.price - 1_600) < 1e-9, `got ${quotes.ethereum.price}`)
  assert.equal(quotes.ethereum.stale, false)
})

test('with no rate to convert by, other currencies keep the stale cache rather than guess', async (t) => {
  const store = openStore(t)
  store.cachePrices({ ethereum: { price: 1_700, change24h: 1 } }, 'eur')
  gecko.mode = '500'
  gecko.rates = false
  const quotes = await fetchPrices(['ethereum', 'solana'], { ...SETTINGS, currency: 'EUR' }, store)
  assert.deepEqual(quotes.ethereum, { price: 1_700, change24h: 1, stale: true })
  assert.deepEqual(quotes.solana, { price: 0, change24h: 0, stale: true })
})

test('with both providers down, the last known price comes back marked stale', async (t) => {
  const store = openStore(t)
  store.cachePrices({ ethereum: { price: 1_900, change24h: 3 } }, 'usd')
  gecko.mode = '500'
  llama.mode = '500'
  const quotes = await fetchPrices(['ethereum', 'bitcoin'], SETTINGS, store)
  assert.deepEqual(quotes.ethereum, { price: 1_900, change24h: 3, stale: true })
  assert.deepEqual(quotes.bitcoin, { price: 0, change24h: 0, stale: true })
})

test('fees can ask for USD while the display currency is something else', async (t) => {
  const store = openStore(t)
  const eur = await fetchPrices(['ethereum'], { ...SETTINGS, currency: 'EUR' }, store)
  const usd = await fetchPrices(['ethereum'], { ...SETTINGS, currency: 'EUR' }, store, 'usd')
  assert.equal(eur.ethereum.price, 1_800)
  assert.equal(usd.ethereum.price, 2_000)
})

test('simultaneous identical requests share one call', async (t) => {
  const store = openStore(t)
  await Promise.all([fetchPrices(['ethereum'], SETTINGS, store), fetchPrices(['ethereum'], SETTINGS, store)])
  assert.equal(priceCalls().length, 1)
})

test('only the built-in CoinGecko source falls back to DefiLlama', () => {
  usePriceFallbackForTests(undefined)
  assert.equal(fallbackSourceFor({ priceProviderUrl: 'https://api.coingecko.com/api/v3' }), 'https://coins.llama.fi')
  assert.equal(fallbackSourceFor({ priceProviderUrl: 'https://api.coingecko.com/api/v3/' }), 'https://coins.llama.fi')
  assert.equal(fallbackSourceFor({ priceProviderUrl: 'https://prices.example.com/api' }), null)
  assert.equal(fallbackSourceFor({ priceProviderUrl: 'not a url' }), null)
})

test('back-off honours Retry-After and otherwise doubles, within limits', () => {
  assert.equal(backoffDelay(1, '45'), 45_000)
  assert.equal(backoffDelay(1, '0'), 1_000)
  assert.equal(backoffDelay(1, '99999'), 600_000)
  const now = Date.UTC(2026, 0, 1)
  assert.equal(backoffDelay(1, new Date(now + 20_000).toUTCString(), now), 20_000)
  assert.equal(backoffDelay(1, null), 30_000)
  assert.equal(backoffDelay(2, null), 60_000)
  assert.equal(backoffDelay(3, 'nonsense'), 120_000)
  assert.equal(backoffDelay(50, null), 600_000)
})
