import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SORT,
  canSendFrom,
  degradedNotes,
  freshness,
  isSmall,
  isOutdated,
  joinNames,
  nextSort,
  parseSort,
  sortHoldings,
  sourceKey,
  today,
  valueChange24h
} from '../src/renderer/src/lib/overview.ts'

const holding = (symbol, value, price, change24h, extra = {}) => ({
  symbol,
  name: symbol,
  color: '#000000',
  amount: price > 0 ? value / price : 1,
  value,
  priceId: symbol.toLowerCase(),
  price,
  change24h,
  sources: [],
  ...extra
})

const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} ≈ ${b}`)

test('24h change in value comes from the price move alone', () => {
  // Worth 110 now after a 10% rise: it was worth 100 yesterday.
  close(valueChange24h({ value: 110, price: 11, change24h: 10 }), 10)
  // Worth 90 after a 10% fall: it was worth 100.
  close(valueChange24h({ value: 90, price: 9, change24h: -10 }), -10)
  assert.equal(valueChange24h({ value: 50, price: 0, change24h: 5 }), 0, 'no price, no change')
  assert.equal(valueChange24h({ value: 50, price: 1, change24h: Number.NaN }), 0)
  assert.equal(valueChange24h({ value: 50, price: 1, change24h: -100 }), 0, 'a nonsense quote is ignored')
})

test('today sums the moves, measures them against yesterday and ranks the movers', () => {
  const t = today([holding('ETH', 110, 11, 10), holding('BTC', 180, 9, -10), holding('USDC', 50, 1, 0), holding('ODD', 0, 0, 0, { amount: 5 })])
  close(t.change, -10)
  close(t.changePct, (-10 / 350) * 100)
  assert.equal(t.priced, 3)
  assert.deepEqual(
    t.movers.map((m) => m.symbol),
    ['BTC', 'ETH'],
    'biggest move by value first, whichever way; flat holdings are not movers'
  )

  const up = today([holding('ETH', 220, 11, 10), holding('SOL', 90, 9, -10)])
  close(up.change, 10)
  close(up.changePct, (10 / 300) * 100)
  assert.equal(up.movers[0].symbol, 'ETH')

  const none = today([holding('ODD', 0, 0, 0)])
  assert.equal(none.priced, 0)
  assert.equal(none.changePct, 0)
  assert.deepEqual(none.movers, [])
})

test('sorting: numbers biggest first, assets A to Z, unknown prices always last', () => {
  const list = [holding('eth', 100, 2000, 1), holding('BTC', 300, 60000, -2), holding('ZZZ', 0, 0, 0, { amount: 9 }), holding('Arb', 20, 1, 5)]
  const syms = (s) => sortHoldings(list, s).map((h) => h.symbol)
  assert.deepEqual(syms(DEFAULT_SORT), ['BTC', 'eth', 'Arb', 'ZZZ'])
  assert.deepEqual(syms({ key: 'value', dir: 'asc' }), ['Arb', 'eth', 'BTC', 'ZZZ'], 'an unknown value is not the smallest')
  assert.deepEqual(syms({ key: 'asset', dir: 'asc' }), ['Arb', 'BTC', 'eth', 'ZZZ'])
  assert.deepEqual(syms({ key: 'price', dir: 'desc' }), ['BTC', 'eth', 'Arb', 'ZZZ'])
  assert.deepEqual(syms({ key: 'price', dir: 'asc' }), ['Arb', 'eth', 'BTC', 'ZZZ'])
  assert.deepEqual(syms({ key: 'change', dir: 'asc' }), ['BTC', 'Arb', 'eth', 'ZZZ'])
  assert.deepEqual(syms({ key: 'amount', dir: 'desc' })[0], 'Arb')
  assert.equal(list[0].symbol, 'eth', 'the input is left alone')
})

test('a column click flips the same column and starts a new one the natural way', () => {
  assert.deepEqual(nextSort(DEFAULT_SORT, 'value'), { key: 'value', dir: 'asc' })
  assert.deepEqual(nextSort(DEFAULT_SORT, 'asset'), { key: 'asset', dir: 'asc' })
  assert.deepEqual(nextSort({ key: 'asset', dir: 'asc' }, 'price'), { key: 'price', dir: 'desc' })
})

test('a saved sort is trusted only when it makes sense', () => {
  assert.deepEqual(parseSort('{"key":"price","dir":"asc"}'), { key: 'price', dir: 'asc' })
  assert.deepEqual(parseSort(null), DEFAULT_SORT)
  assert.deepEqual(parseSort('nope'), DEFAULT_SORT)
  assert.deepEqual(parseSort('{"key":"share","dir":"asc"}'), DEFAULT_SORT)
  assert.deepEqual(parseSort('{"key":"value","dir":"up"}'), DEFAULT_SORT)
})

test('freshness names the cached balances, their networks and the assets without a price', () => {
  const f = freshness({
    balances: [
      { walletId: 'w1', tokenKey: '1:ETH', chainId: 1, symbol: 'ETH', raw: '1', amount: 1, value: 1, stale: true },
      { walletId: 'w1', tokenKey: '8453:ETH', chainId: 8453, symbol: 'ETH', raw: '1', amount: 1, value: 1, stale: false },
      { walletId: 'w2', tokenKey: '1:USDC', chainId: 1, symbol: 'USDC', raw: '1', amount: 1, value: 1, stale: true }
    ],
    holdings: [holding('ETH', 10, 10, 0), holding('NEW', 0, 0, 0, { amount: 3 }), holding('NOPRICE', 0, 0, 0, { priceId: null, amount: 3 })]
  })
  assert.ok(f.staleSources.has(sourceKey('w1', '1:ETH')))
  assert.ok(!f.staleSources.has(sourceKey('w1', '8453:ETH')))
  assert.deepEqual(f.staleChainIds, [1])
  assert.deepEqual(f.unpriced, ['NEW'], 'only tokens that should have a price')
})

test('figures count as outdated after three missed refreshes, never under five minutes', () => {
  const now = 10_000_000
  assert.equal(isOutdated(now - 4 * 60_000, now, 60), false)
  assert.equal(isOutdated(now - 6 * 60_000, now, 60), true)
  assert.equal(isOutdated(now - 6 * 60_000, now, 300), false, '3 × 5 minutes')
  assert.equal(isOutdated(now - 16 * 60_000, now, 300), true)
  assert.equal(isOutdated(0, now, 60), false, 'no time known, no claim')
})

test('names join the way a sentence would', () => {
  assert.equal(joinNames([]), '')
  assert.equal(joinNames(['Ethereum']), 'Ethereum')
  assert.equal(joinNames(['Ethereum', 'Base']), 'Ethereum and Base')
  assert.equal(joinNames(['Ethereum', 'Base', 'Solana']), 'Ethereum, Base and Solana')
  assert.equal(joinNames(['Ethereum', 'Base', 'Solana', 'Tron']), 'Ethereum, Base and 2 more')
})

test('small balances: worth under one unit, unless the price is only missing for now', () => {
  assert.equal(isSmall({ value: 0.5, price: 1, priceId: 'usdc' }), true)
  assert.equal(isSmall({ value: 1, price: 1, priceId: 'usdc' }), false)
  assert.equal(isSmall({ value: 0, price: 0, priceId: 'eth' }), false, 'a price outage must not hide a holding')
  assert.equal(isSmall({ value: 0, price: 0, priceId: null }), true, 'tokens with no price source stay dust')
})

test('a send is offered only from a wallet that can sign, on a network that can send', () => {
  assert.equal(canSendFrom({ kind: 'browser', archived: false }, { canSend: true }), true)
  assert.equal(canSendFrom({ kind: 'readonly', archived: false }, { canSend: true }), false)
  assert.equal(canSendFrom({ kind: 'hardware', archived: true }, { canSend: true }), false)
  assert.equal(canSendFrom({ kind: 'walletconnect', archived: false }, { canSend: false }), false)
  assert.equal(canSendFrom(undefined, { canSend: true }), false)
  assert.equal(canSendFrom({ kind: 'frame', archived: false }, undefined), false)
})

test('degraded figures are explained by network and by asset', () => {
  const names = { 1: 'Ethereum', 8453: 'Base' }
  const name = (id) => names[id]
  assert.deepEqual(degradedNotes({ staleSources: new Set(), staleChainIds: [], unpriced: [] }, name), [])
  assert.deepEqual(degradedNotes({ staleSources: new Set(), staleChainIds: [1, 8453], unpriced: ['ARB'] }, name), [
    'Ethereum and Base didn’t answer, so balances there are the last ones Goldfelty saw.',
    'No price for ARB right now, so it isn’t counted in the total.'
  ])
  assert.deepEqual(degradedNotes({ staleSources: new Set(), staleChainIds: [], unpriced: ['ARB', 'OP'] }, name), [
    'No price for ARB and OP right now, so they aren’t counted in the total.'
  ])
})
