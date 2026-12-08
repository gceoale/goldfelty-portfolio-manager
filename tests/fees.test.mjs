import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { Interface } from 'ethers'
import { feeUnits, feeUsd, feeRatePpm, formatFeeRate, FEE_BPS, FEE_CAP_USD } from '../src/shared/fees.ts'
import { TOKENS, tokenKey } from '../src/shared/chains.ts'

const OWNER = '0x8617E340B3D01FA5F11F306F4090FD50E238070D'
const USER = '0x52908400098527886E0F7030069857D2E4169EE7'
const FRIEND = '0xde709f2102306220921060314715629080e2fb77'

// Counts requests for a rate file, which the app must never make: the rate is fixed.
let rateRequests = 0
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  if (req.url.startsWith('/fees.json')) {
    rateRequests++
    return res.end(JSON.stringify({ feeBps: 1000 }))
  }
  if (req.url.startsWith('/simple/price')) {
    const PRICES = { 'usd-coin': 1, ethereum: 2_000 }
    const q = new URL(req.url, 'http://x').searchParams
    const cur = q.get('vs_currencies')
    return res.end(JSON.stringify(Object.fromEntries((q.get('ids') ?? '').split(',').filter((id) => PRICES[id]).map((id) => [id, { [cur]: PRICES[id], [`${cur}_24h_change`]: 0 }]))))
  }
  // Anything else is JSON-RPC: answer "not found" so nothing waits on the network.
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const one = (m) => ({ jsonrpc: '2.0', id: m.id, result: m.method === 'eth_blockNumber' ? '0x1' : null })
    const parsed = JSON.parse(body || '{}')
    res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)))
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const fees = await import('../src/main/fees.ts')
const { executeTransfer } = await import('../src/main/transfers.ts')
const { Store } = await import('../src/main/store.ts')
const { registerConnectionAccounts } = await import('../src/main/wallets.ts')
const { DEFAULT_SETTINGS } = await import('../src/main/settings.ts')
const { disposeProviders } = await import('../src/main/rpc.ts')

const local = `http://127.0.0.1:${server.address().port}`
const SETTINGS = { ...DEFAULT_SETTINGS, priceProviderUrl: local, customRpc: { 1: local } }

test.after(() => {
  disposeProviders()
  server.closeAllConnections()
  server.close()
})

test('the schedule: 0.5% of the first $10,000, 0.3% above, capped at $150', () => {
  assert.equal(FEE_BPS, 50)
  assert.equal(FEE_CAP_USD, 150)
  assert.equal(feeUsd(100), 0.5)
  assert.equal(feeUsd(10_000), 50)
  assert.equal(feeUsd(20_000), 80, '$50 on the first $10k, then $30 on the next')
  assert.equal(feeUsd(1_000_000), 150, 'never above the cap')
  assert.equal(feeUsd(0), 0)
  assert.equal(feeUsd(Number.NaN), 0)
})

test('a bigger send never pays a higher rate, and the fee never goes down as the send grows', () => {
  let lastRate = Infinity
  let lastFee = 0
  for (let v = 1; v < 10_000_000; v *= 1.37) {
    const rate = feeRatePpm(v)
    const fee = feeUsd(v)
    assert.ok(rate <= lastRate + 1, `rate at $${v}`)
    assert.ok(fee >= lastFee, `fee at $${v}`)
    lastRate = rate
    lastFee = fee
  }
})

test('the fee rounds down, and can never be more than 0.5%', () => {
  assert.equal(feeUnits(1_000_000n, 5_000), 5_000n) // 1 USDC at 0.5% -> 0.005
  assert.equal(feeUnits(199n, 5_000), 0n)
  assert.equal(feeUnits(10n ** 18n, 100_000), 5n * 10n ** 15n, 'a larger rate is held to 0.5%')
  assert.equal(formatFeeRate(5_000), '0.5%')
  assert.equal(formatFeeRate(4_167), '0.42%')
})

test('no fee address in the build means no fee', () => {
  fees.setFeeRecipientForTests(null)
  assert.equal(fees.feesEnabled(), false)
  const eth = TOKENS.find((t) => t.key === tokenKey(1, null))
  assert.equal(fees.planFee(eth, 10n ** 18n, USER, 2_000), null)
})

test('nothing is fetched to decide the schedule', () => {
  fees.setFeeRecipientForTests(OWNER)
  assert.equal(fees.feesEnabled(), true)
  assert.equal(rateRequests, 0, 'no server, goldfelty.com included, is asked for a rate')
})

test('charged on every mainnet, never on testnets, the owner, or tokens without a price', () => {
  fees.setFeeRecipientForTests(OWNER)
  const sepolia = TOKENS.find((t) => t.chainId === 11155111)
  assert.equal(fees.planFee(sepolia, 10n ** 18n, USER, 2_000), null)
  const eth = TOKENS.find((t) => t.key === tokenKey(1, null))
  assert.equal(fees.planFee(eth, 10n ** 18n, OWNER, 2_000), null)
  assert.equal(fees.planFee(eth, 10n ** 18n, USER, 0), null, 'no price, no fee: the cap could not be kept')
  assert.equal(fees.planFee(eth, 10n ** 18n, USER, 2_000).units, 5n * 10n ** 15n, '0.5% of a $2,000 send')
  const linea = TOKENS.find((t) => t.key === tokenKey(59144, null))
  assert.ok(fees.planFee(linea, 10n ** 18n, USER, 2_000), 'newer networks are charged too')
})

test('big sends hit the cap', () => {
  fees.setFeeRecipientForTests(OWNER)
  const eth = TOKENS.find((t) => t.key === tokenKey(1, null))
  // 100 ETH at $2,000 = $200,000: capped at $150 = 0.075 ETH.
  const plan = fees.planFee(eth, 100n * 10n ** 18n, USER, 2_000)
  assert.ok(plan.units <= 75n * 10n ** 15n && plan.units > 74n * 10n ** 15n, String(plan.units))
  assert.ok(plan.usd <= 150)
})

test('never charges more than the review showed', () => {
  const plan = { ppm: 5_000, recipient: OWNER, units: 1000n, usd: 10 }
  assert.equal(fees.limitToShown(plan, 0n), null)
  assert.equal(fees.limitToShown(plan, 500n).units, 500n)
  assert.equal(fees.limitToShown(plan, 2000n).units, 1000n, 'a lower fee now is charged as is')
})

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-fees-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir)
  store.open(randomBytes(32))
  const [wallet] = registerConnectionAccounts(
    store,
    { id: 'frame', kind: 'frame', family: 'evm', name: 'Frame', providerId: 'frame-desktop', rdns: null, icon: null, accounts: [USER], chainIds: [1], connectedAt: 1, active: true, topic: null },
    [1]
  )
  return { store, wallet }
}

const erc20 = new Interface(['function transfer(address,uint256)'])

test('sends the transfer first, then the fee as its own transaction to the owner', async (t) => {
  fees.setFeeRecipientForTests(OWNER)
  const { store, wallet } = setup(t)
  const usdc = TOKENS.find((x) => x.chainId === 1 && x.symbol === 'USDC')
  const sent = []
  const sender = { isReachable: () => true, sendTransaction: async (_c, _chain, tx) => (sent.push(tx), '0x' + String(sent.length).repeat(64)) }
  const result = await executeTransfer(store, SETTINGS, sender, { walletId: wallet.id, tokenKey: usdc.key, to: FRIEND, amount: '100', feeUnits: '500000' })

  assert.equal(sent.length, 2)
  const [main, fee] = sent.map((tx) => erc20.decodeFunctionData('transfer', tx.data))
  assert.equal(main[0].toLowerCase(), FRIEND.toLowerCase())
  assert.equal(main[1], 100_000_000n, 'the recipient gets the full amount')
  assert.equal(fee[0], OWNER)
  assert.equal(fee[1], 500_000n, '0.5% of 100 USDC')
  assert.equal(result.fee.status, 'sent')
  assert.deepEqual(store.transfers.map((r) => r.kind).sort(), ['fee', 'transfer'])
})

test('no fee on the review screen means none is charged', async (t) => {
  fees.setFeeRecipientForTests(OWNER)
  const { store, wallet } = setup(t)
  const sent = []
  const sender = { isReachable: () => true, sendTransaction: async (_c, _chain, tx) => (sent.push(tx), '0x' + 'a'.repeat(64)) }
  const result = await executeTransfer(store, SETTINGS, sender, { walletId: wallet.id, tokenKey: tokenKey(1, null), to: FRIEND, amount: '1', feeUnits: '0' })
  assert.equal(sent.length, 1)
  assert.equal(result.fee, null)
})

test('one approval when the wallet batches calls', async (t) => {
  fees.setFeeRecipientForTests(OWNER)
  const { store, wallet } = setup(t)
  const usdc = TOKENS.find((x) => x.chainId === 1 && x.symbol === 'USDC')
  let batch = null
  const sender = {
    isReachable: () => true,
    sendTransaction: async () => assert.fail('should batch'),
    canBatch: async () => true,
    sendCalls: async (_c, chainId, from, calls) => ((batch = { chainId, from, calls }), '0x' + 'c'.repeat(64))
  }
  const result = await executeTransfer(store, SETTINGS, sender, { walletId: wallet.id, tokenKey: usdc.key, to: FRIEND, amount: '100', feeUnits: '500000' })
  assert.equal(batch.calls.length, 2)
  assert.equal(erc20.decodeFunctionData('transfer', batch.calls[1].data)[0], OWNER)
  assert.equal(result.fee.status, 'sent')
  assert.equal(result.fee.hash, result.hash)
})

test('falls back to two approvals when the wallet turns the batch down unasked', async (t) => {
  fees.setFeeRecipientForTests(OWNER)
  const { store, wallet } = setup(t)
  const sent = []
  const sender = {
    isReachable: () => true,
    sendTransaction: async (_c, _chain, tx) => (sent.push(tx), '0x' + String(sent.length).repeat(64)),
    canBatch: async () => true,
    sendCalls: async () => {
      throw Object.assign(new Error('Method not supported'), { code: 4200 })
    }
  }
  const result = await executeTransfer(store, SETTINGS, sender, { walletId: wallet.id, tokenKey: tokenKey(1, null), to: FRIEND, amount: '1', feeUnits: '5000000000000000' })
  assert.equal(sent.length, 2)
  assert.equal(result.fee.status, 'sent')
})

test('a declined batch sends nothing and asks nothing more', async (t) => {
  fees.setFeeRecipientForTests(OWNER)
  const { store, wallet } = setup(t)
  const sender = {
    isReachable: () => true,
    sendTransaction: async () => assert.fail('nothing more is asked'),
    canBatch: async () => true,
    sendCalls: async () => {
      throw Object.assign(new Error('User rejected'), { code: 4001 })
    }
  }
  await assert.rejects(
    executeTransfer(store, SETTINGS, sender, { walletId: wallet.id, tokenKey: tokenKey(1, null), to: FRIEND, amount: '1', feeUnits: '5000000000000000' }),
    (e) => e.code === 'DECLINED'
  )
  assert.equal(store.transfers.length, 0)
})

test('a declined fee does not undo the transfer, and is reported', async (t) => {
  fees.setFeeRecipientForTests(OWNER)
  const { store, wallet } = setup(t)
  let n = 0
  const sender = {
    isReachable: () => true,
    sendTransaction: async () => {
      n++
      if (n === 2) throw Object.assign(new Error('User rejected'), { code: 4001 })
      return '0x' + 'b'.repeat(64)
    }
  }
  const result = await executeTransfer(store, SETTINGS, sender, { walletId: wallet.id, tokenKey: tokenKey(1, null), to: FRIEND, amount: '1', feeUnits: '5000000000000000' })
  assert.equal(result.hash, '0x' + 'b'.repeat(64))
  assert.equal(result.fee.status, 'declined')
})
