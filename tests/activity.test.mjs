import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NO_FILTER,
  REMOVED_WALLETS,
  activitySummary,
  dayLabel,
  filterTransfers,
  groupByDay,
  isFiltering,
  isStalePending,
  watchWindowMs
} from '../src/renderer/src/lib/activity.ts'

const NOW = new Date(2026, 5, 15, 12, 0).getTime()
const HOUR = 3_600_000

let n = 0
function record(patch = {}) {
  n++
  return {
    id: `t${n}`,
    direction: 'out',
    walletId: 'w1',
    chainId: 1,
    symbol: 'ETH',
    amount: 1,
    value: 3000,
    counterparty: '0x1111111111111111111111111111111111111111',
    hash: `0x${String(n).padStart(64, 'a')}`,
    at: NOW - n * 60_000,
    status: 'confirmed',
    kind: 'transfer',
    warning: null,
    ...patch
  }
}

const names = {
  wallet: (id) => ({ w1: 'Rabby', w2: 'Ledger' })[id] ?? null,
  chain: (id) => ({ 1: 'Ethereum', 8453: 'Base' })[id] ?? `Chain ${id}`
}

test('isFiltering is false only for the empty filter', () => {
  assert.equal(isFiltering(NO_FILTER), false)
  assert.equal(isFiltering({ ...NO_FILTER, query: '   ' }), false)
  assert.equal(isFiltering({ ...NO_FILTER, query: 'usdc' }), true)
  assert.equal(isFiltering({ ...NO_FILTER, wallet: 'w1' }), true)
  assert.equal(isFiltering({ ...NO_FILTER, network: '1' }), true)
  assert.equal(isFiltering({ ...NO_FILTER, status: 'failed' }), true)
  assert.equal(isFiltering({ ...NO_FILTER, kind: 'fee' }), true)
})

test('search matches address, hash, asset, wallet and network, all terms required', () => {
  const usdcBase = record({ symbol: 'USDC', chainId: 8453, counterparty: '0xAbCdEf0000000000000000000000000000000001' })
  const ethMain = record({ hash: '0xdeadbeef' + '0'.repeat(56) })
  const onLedger = record({ walletId: 'w2', symbol: 'DAI' })
  const rows = [usdcBase, ethMain, onLedger]
  const ids = (query) => filterTransfers(rows, { ...NO_FILTER, query }, names).map((t) => t.id)

  assert.deepEqual(ids('usdc'), [usdcBase.id])
  assert.deepEqual(ids('USDC base'), [usdcBase.id])
  assert.deepEqual(ids('usdc ethereum'), [])
  assert.deepEqual(ids('0xabcdef'), [usdcBase.id], 'addresses match case-insensitively')
  assert.deepEqual(ids('deadbeef'), [ethMain.id])
  assert.deepEqual(ids('ledger'), [onLedger.id])
  assert.deepEqual(ids(''), rows.map((t) => t.id))
})

test('filters by wallet, removed wallets, network, status, mismatch and kind', () => {
  const a = record({ walletId: 'w1', chainId: 1, status: 'pending' })
  const b = record({ walletId: 'w2', chainId: 8453, status: 'failed' })
  const gone = record({ walletId: 'w9', status: 'confirmed', warning: 'It went to a different address than the one you entered.' })
  const fee = record({ kind: 'fee' })
  const legacy = record({ kind: undefined })
  const rows = [a, b, gone, fee, legacy]
  const ids = (patch) => filterTransfers(rows, { ...NO_FILTER, ...patch }, names).map((t) => t.id)

  assert.deepEqual(ids({ wallet: 'w2' }), [b.id])
  assert.deepEqual(ids({ wallet: REMOVED_WALLETS }), [gone.id])
  assert.deepEqual(ids({ network: '8453' }), [b.id])
  assert.deepEqual(ids({ status: 'pending' }), [a.id])
  assert.deepEqual(ids({ status: 'failed' }), [b.id])
  assert.deepEqual(ids({ status: 'flagged' }), [gone.id])
  assert.deepEqual(ids({ kind: 'fee' }), [fee.id])
  assert.ok(ids({ kind: 'transfer' }).includes(legacy.id), 'records without a kind count as transfers')
  assert.ok(!ids({ kind: 'transfer' }).includes(fee.id))
  assert.deepEqual(ids({ query: 'removed wallet' }), [gone.id])
})

test('groupByDay sorts newest first and splits on local calendar days', () => {
  const today = new Date(2026, 5, 15, 9, 0).getTime()
  const lateYesterday = new Date(2026, 5, 14, 23, 59).getTime()
  const earlyYesterday = new Date(2026, 5, 14, 0, 1).getTime()
  const lastYear = new Date(2025, 11, 31, 18, 0).getTime()
  const rows = [record({ at: earlyYesterday }), record({ at: lastYear }), record({ at: today }), record({ at: lateYesterday })]
  const groups = groupByDay(rows, NOW)

  assert.deepEqual(
    groups.map((g) => g.key),
    ['2026-06-15', '2026-06-14', '2025-12-31']
  )
  assert.equal(groups[0].label, 'Today')
  assert.equal(groups[1].label, 'Yesterday')
  assert.deepEqual(
    groups[1].rows.map((t) => t.at),
    [lateYesterday, earlyYesterday]
  )
  assert.match(groups[2].label, /2025/, 'other years show the year')
  assert.doesNotMatch(dayLabel(new Date(2026, 0, 3).getTime(), NOW), /2026/, 'this year leaves it out')
  assert.equal(rows[0].at, earlyYesterday, 'input order is left alone')
})

test('groupByDay handles 500 rows quickly', () => {
  const rows = Array.from({ length: 500 }, (_, i) => record({ at: NOW - i * 2 * HOUR }))
  const started = performance.now()
  const groups = groupByDay(filterTransfers(rows, { ...NO_FILTER, query: 'eth rabby' }, names), NOW)
  assert.ok(performance.now() - started < 200)
  assert.equal(
    groups.reduce((sum, g) => sum + g.rows.length, 0),
    500
  )
})

test('activitySummary counts pending, failed and mismatched', () => {
  const rows = [
    record({ status: 'pending' }),
    record({ status: 'pending', warning: 'Its contents differ from the transfer you approved here.' }),
    record({ status: 'failed' }),
    record({ status: 'confirmed' })
  ]
  assert.deepEqual(activitySummary(rows), { pending: 2, failed: 1, flagged: 1 })
  assert.deepEqual(activitySummary([]), { pending: 0, failed: 0, flagged: 0 })
})

test('a pending transfer goes stale once Goldfelty stops watching it', () => {
  assert.equal(watchWindowMs('evm'), 15 * 60_000)
  assert.equal(watchWindowMs('utxo'), 3 * HOUR)
  assert.equal(watchWindowMs(null), 15 * 60_000)

  const recent = record({ status: 'pending', at: NOW - 10 * 60_000 })
  const old = record({ status: 'pending', at: NOW - HOUR })
  const done = record({ status: 'confirmed', at: NOW - 10 * HOUR })

  assert.equal(isStalePending(recent, 'evm', NOW), false)
  assert.equal(isStalePending(old, 'evm', NOW), true)
  assert.equal(isStalePending(old, 'utxo', NOW), false, 'Bitcoin is watched for longer')
  assert.equal(isStalePending(record({ status: 'pending', at: NOW - 4 * HOUR }), 'utxo', NOW), true)
  assert.equal(isStalePending(done, 'evm', NOW), false)
})
