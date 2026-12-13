import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { Interface, getAddress, hexlify } from 'ethers'
import { CHAINS, TOKEN_BY_KEY, getChain, tokenKey } from '../src/shared/chains.ts'
import { chunksOf, rpcBatch, useOnlyCustomEndpointsForTests } from '../src/main/rpc.ts'
import { MULTICALL3, READS_PER_AGGREGATE, forgetMulticallState, multicallUsable, rpcReads } from '../src/main/multicall.ts'
import { mapLimit } from '../src/main/limit.ts'
import { loadPortfolio, tokensOnChain } from '../src/main/portfolio.ts'
import { Store } from '../src/main/store.ts'
import { registerConnectionAccounts } from '../src/main/wallets.ts'

/*
 * The portfolio engine against a local JSON-RPC node: Multicall3 folding and
 * its fallback, endpoint failover, bounded concurrency, and what counts as a
 * degraded refresh. Nothing here reaches a public network.
 */

useOnlyCustomEndpointsForTests(true)

const erc20 = new Interface(['function balanceOf(address owner) view returns (uint256)'])
const mc = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
  'function getEthBalance(address addr) view returns (uint256 balance)'
])
const BALANCE_OF = erc20.getFunction('balanceOf').selector
const GET_ETH_BALANCE = mc.getFunction('getEthBalance').selector

const address = (n) => getAddress(`0x${n.toString(16).padStart(40, '0')}`)
const hex = (n) => `0x${BigInt(n).toString(16)}`

/**
 * A pretend EVM node serving every network at /<chainId>. `node.native` and
 * `node.tokens` hold balances; `node.noMulticall` lists networks without the
 * contract; `node.down` lists networks that answer 500; `node.limited`
 * networks refuse every call for a rate limit. Counts what it was asked.
 */
async function evmNode(t) {
  const node = {
    native: new Map(), // `${chainId}|${holder}` -> bigint
    tokens: new Map(), // `${chainId}|${token}|${holder}` -> bigint
    noMulticall: new Set(),
    down: new Set(),
    limited: new Set(),
    prices: {}, // priceId -> usd
    requests: 0,
    methods: new Map(),
    aggregates: 0,
    /** Requests under way, by path; and the most paths that were busy at once. */
    busy: new Map(),
    maxBusyPaths: 0
  }
  const count = (method) => node.methods.set(method, (node.methods.get(method) ?? 0) + 1)
  const nativeOf = (chainId, holder) => node.native.get(`${chainId}|${getAddress(holder)}`) ?? 0n
  const tokenOf = (chainId, token, holder) => node.tokens.get(`${chainId}|${getAddress(token)}|${getAddress(holder)}`) ?? 0n

  const read = (chainId, to, data) => {
    if (data.startsWith(GET_ETH_BALANCE) && getAddress(to) === MULTICALL3) {
      const [holder] = mc.decodeFunctionData('getEthBalance', data)
      return { success: true, returnData: mc.encodeFunctionResult('getEthBalance', [nativeOf(chainId, holder)]) }
    }
    if (data.startsWith(BALANCE_OF)) {
      const [holder] = erc20.decodeFunctionData('balanceOf', data)
      return { success: true, returnData: erc20.encodeFunctionResult('balanceOf', [tokenOf(chainId, to, holder)]) }
    }
    return { success: false, returnData: '0x' }
  }

  const answer = (chainId, m) => {
    count(m.method)
    if (m.method === 'eth_getBalance') return { result: hex(nativeOf(chainId, m.params[0])) }
    if (m.method === 'eth_getTransactionCount') return { result: '0x0' }
    if (m.method === 'eth_blockNumber') return { result: '0x10' }
    if (m.method === 'eth_call') {
      const { to, data } = m.params[0]
      if (getAddress(to) === MULTICALL3 && data.startsWith(mc.getFunction('aggregate3').selector)) {
        if (node.noMulticall.has(chainId)) return { result: '0x' }
        node.aggregates++
        const [calls] = mc.decodeFunctionData('aggregate3', data)
        const out = calls.map(([target, , callData]) => {
          const r = read(chainId, target, hexlify(callData))
          return [r.success, r.returnData]
        })
        return { result: mc.encodeFunctionResult('aggregate3', [out]) }
      }
      const r = read(chainId, to, data)
      return r.success ? { result: r.returnData } : { error: { code: -32000, message: 'execution reverted' } }
    }
    return { error: { code: -32601, message: 'method not found' } }
  }

  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      node.requests++
      const path = req.url.split('?')[0]
      node.busy.set(path, (node.busy.get(path) ?? 0) + 1)
      node.maxBusyPaths = Math.max(node.maxBusyPaths, node.busy.size)
      setTimeout(() => {
        if (node.busy.get(path) === 1) node.busy.delete(path)
        else node.busy.set(path, node.busy.get(path) - 1)
        if (req.url.startsWith('/prices/')) {
          const ids = new URL(req.url, 'http://x').searchParams.get('ids').split(',')
          const payload = Object.fromEntries(ids.map((id) => [id, { usd: node.prices[id] ?? 1, usd_24h_change: 0 }]))
          res.writeHead(200, { 'content-type': 'application/json' })
          return res.end(JSON.stringify(payload))
        }
        const chainId = Number(req.url.split('/')[1])
        if (node.down.has(chainId)) {
          res.writeHead(500)
          return res.end()
        }
        const parsed = JSON.parse(body || '[]')
        const list = Array.isArray(parsed) ? parsed : [parsed]
        const reply = list.map((m) =>
          node.limited.has(chainId)
            ? { jsonrpc: '2.0', id: m.id, error: { code: 429, message: 'Too many requests' } }
            : { jsonrpc: '2.0', id: m.id, ...answer(chainId, m) }
        )
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(Array.isArray(parsed) ? reply : reply[0]))
      }, 5)
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  node.url = `http://127.0.0.1:${server.address().port}`
  node.reset = () => {
    node.requests = 0
    node.aggregates = 0
    node.maxBusyPaths = 0
    node.methods.clear()
  }
  return node
}

function settingsFor(node, chainIds) {
  return { customRpc: Object.fromEntries(chainIds.map((id) => [id, `${node.url}/${id}`])) }
}

function openStore(t) {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-engine-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir)
  store.open(randomBytes(32))
  return store
}

/** `count` EVM wallets, all on `chainIds`, which are the networks turned on. */
function walletsOn(store, node, count, chainIds) {
  const accounts = Array.from({ length: count }, (_, i) => address(0x1000 + i))
  const wallets = registerConnectionAccounts(
    store,
    { id: 'frame', kind: 'frame', family: 'evm', name: 'Frame', providerId: 'frame-desktop', rdns: null, icon: null, accounts, chainIds, connectedAt: 1, active: true, topic: null },
    chainIds
  )
  for (const w of wallets) store.updateWallet(w.id, { chainIds })
  store.updateSettings({
    enabledChains: chainIds,
    priceProviderUrl: `${node.url}/prices`,
    ...settingsFor(node, chainIds)
  })
  return wallets.map((w) => store.wallet(w.id))
}

/** EVM networks (not testnets) that have at least `n` tokens besides the native one. */
function networksWithTokens(n) {
  return CHAINS.filter((c) => c.family === 'evm' && !c.testnet && tokensOnChain(c.id).filter((t) => t.address).length >= n)
}

const ETHER = 10n ** 18n

/* ---- small pieces ------------------------------------------------------- */

test('mapLimit keeps order and never runs more than the limit at once', async () => {
  let running = 0
  let peak = 0
  const out = await mapLimit([5, 1, 4, 2, 3, 0, 6], 3, async (n, i) => {
    running++
    peak = Math.max(peak, running)
    await new Promise((r) => setTimeout(r, n * 3))
    running--
    return `${i}:${n}`
  })
  assert.deepEqual(out, ['0:5', '1:1', '2:4', '3:2', '4:3', '5:0', '6:6'])
  assert.equal(peak, 3)
  assert.deepEqual(await mapLimit([], 4, async () => 1), [])
  await assert.rejects(mapLimit([1, 2], 2, async (n) => (n === 2 ? Promise.reject(new Error('no')) : n)), /no/)
})

test('a batch is split by count and by size, with ids that run on across requests', () => {
  const small = Array.from({ length: 250 }, () => ({ method: 'eth_blockNumber', params: [] }))
  const byCount = chunksOf(small)
  assert.deepEqual(byCount.map((c) => c.size), [100, 100, 50])
  const ids = byCount.flatMap((c) => JSON.parse(c.body).map((m) => m.id))
  assert.deepEqual(ids, small.map((_, i) => i))

  const big = Array.from({ length: 5 }, () => ({ method: 'eth_call', params: [{ to: MULTICALL3, data: `0x${'ab'.repeat(60_000)}` }, 'latest'] }))
  const bySize = chunksOf(big)
  assert.ok(bySize.length >= 2, 'large calls do not all go in one request')
  assert.ok(bySize.every((c) => c.size === 1 || c.body.length <= 256 * 1024 + 1024))
  assert.equal(bySize.reduce((s, c) => s + c.size, 0), 5)
})

/* ---- Multicall3 --------------------------------------------------------- */

test('balance reads fold into one Multicall3 call and answer exactly as plain reads do', async (t) => {
  const node = await evmNode(t)
  forgetMulticallState()
  const chainId = networksWithTokens(2)[0].id
  const tokens = tokensOnChain(chainId).filter((x) => x.address)
  const holders = [address(1), address(2), address(3)]
  node.native.set(`${chainId}|${holders[0]}`, 3n * ETHER)
  node.tokens.set(`${chainId}|${getAddress(tokens[0].address)}|${holders[1]}`, 42n)
  const calls = holders.flatMap((h) => [
    { method: 'eth_getBalance', params: [h, 'latest'] },
    { method: 'eth_getTransactionCount', params: [h, 'latest'] },
    ...tokens.map((tk) => ({ method: 'eth_call', params: [{ to: tk.address, data: erc20.encodeFunctionData('balanceOf', [h]) }, 'latest'] }))
  ])
  const settings = settingsFor(node, [chainId])

  const plain = await rpcBatch(chainId, calls, settings)
  node.reset()
  const folded = await rpcReads(chainId, calls, settings)
  assert.deepEqual(folded, plain)
  assert.equal(node.aggregates, 1, 'every balance went in one aggregate call')
  assert.equal(node.methods.get('eth_getBalance') ?? 0, 0)
  assert.equal(node.methods.get('eth_getTransactionCount'), holders.length, 'what Multicall3 cannot carry still goes as is')
  assert.equal(node.requests, 1, 'one HTTP request')
  assert.equal(BigInt(folded[0]), 3n * ETHER)
})

test('a network without Multicall3 falls back to plain reads and skips it afterwards', async (t) => {
  const node = await evmNode(t)
  forgetMulticallState()
  const chainId = networksWithTokens(2)[0].id
  node.noMulticall.add(chainId)
  const holders = [address(7), address(8), address(9)]
  holders.forEach((h, i) => node.native.set(`${chainId}|${h}`, BigInt(i + 1)))
  const calls = holders.map((h) => ({ method: 'eth_getBalance', params: [h, 'latest'] }))
  const settings = settingsFor(node, [chainId])

  assert.deepEqual(await rpcReads(chainId, calls, settings), ['0x1', '0x2', '0x3'])
  assert.equal(multicallUsable(chainId), false)
  node.reset()
  assert.deepEqual(await rpcReads(chainId, calls, settings), ['0x1', '0x2', '0x3'])
  assert.equal(node.methods.get('eth_call') ?? 0, 0, 'no second attempt at the missing contract')
  assert.equal(node.methods.get('eth_getBalance'), 3)
})

/* ---- endpoints ---------------------------------------------------------- */

test('an endpoint refusing every call for a rate limit hands over to the next one', async (t) => {
  const node = await evmNode(t)
  const chain = getChain(10)
  const before = chain.rpcUrls
  node.limited.add(1010)
  chain.rpcUrls = [`${node.url}/1010`, `${node.url}/10`]
  useOnlyCustomEndpointsForTests(false)
  t.after(() => {
    chain.rpcUrls = before
    useOnlyCustomEndpointsForTests(true)
  })
  const [height] = await rpcBatch(10, [{ method: 'eth_blockNumber', params: [] }], { customRpc: {} })
  assert.equal(height, '0x10')
})

/* ---- the portfolio ------------------------------------------------------ */

test('50 wallets on 20 networks: right totals, few requests, bounded concurrency', async (t) => {
  const node = await evmNode(t)
  forgetMulticallState()
  const store = openStore(t)
  const chainIds = networksWithTokens(1).slice(0, 20).map((c) => c.id)
  assert.equal(chainIds.length, 20)
  const wallets = walletsOn(store, node, 50, chainIds)
  assert.equal(wallets.length, 50)

  // Every wallet holds one of each network's native coin; the first wallet
  // also holds 5 of the first token on the first network.
  for (const w of wallets) for (const id of chainIds) node.native.set(`${id}|${getAddress(w.address)}`, ETHER)
  const token = tokensOnChain(chainIds[0]).find((x) => x.address)
  node.tokens.set(`${chainIds[0]}|${getAddress(token.address)}|${getAddress(wallets[0].address)}`, 5n * 10n ** BigInt(token.decimals))
  node.prices[token.priceId] = 1
  for (const id of chainIds) node.prices[TOKEN_BY_KEY.get(tokenKey(id, null)).priceId] = 2

  const p = await loadPortfolio(store)
  assert.equal(p.degraded, false)
  assert.equal(p.balances.length, 50 * 20 + 1)
  assert.equal(p.total, 50 * 20 * 2 + 5)
  assert.ok(p.balances.every((b) => !b.stale))
  assert.equal(store.history.length, 1, 'a clean refresh is recorded')

  const reads = p.balances.length
  assert.ok(node.aggregates >= chainIds.length, 'reads went through Multicall3')
  assert.equal(node.methods.get('eth_getBalance') ?? 0, 0)
  assert.ok(node.requests <= chainIds.length * 3 + 1, `${node.requests} requests for ${reads}+ reads`)
  assert.ok(node.maxBusyPaths <= 12, `at most 12 networks read at once, saw ${node.maxBusyPaths}`)
})

test('refreshes asked for while one is running share it', async (t) => {
  const node = await evmNode(t)
  forgetMulticallState()
  const store = openStore(t)
  // Networks whose reads for four wallets fit in one Multicall3 aggregate.
  const chainIds = networksWithTokens(1)
    .filter((c) => 4 * tokensOnChain(c.id).length <= READS_PER_AGGREGATE)
    .slice(0, 3)
    .map((c) => c.id)
  walletsOn(store, node, 4, chainIds)
  node.reset()
  const [a, b] = await Promise.all([loadPortfolio(store, '24h'), loadPortfolio(store, '7d')])
  assert.equal(a.updatedAt, b.updatedAt)
  assert.equal(node.methods.get('eth_call'), chainIds.length, 'each network was read once')
  node.reset()
  await loadPortfolio(store)
  assert.equal(node.methods.get('eth_call'), chainIds.length, 'a later refresh reads again')
})

test('degraded only when a network that failed may hold something', async (t) => {
  const node = await evmNode(t)
  forgetMulticallState()
  const store = openStore(t)
  const [up, down] = networksWithTokens(1).slice(0, 2).map((c) => c.id)
  const [wallet] = walletsOn(store, node, 1, [up, down])
  node.native.set(`${up}|${getAddress(wallet.address)}`, ETHER)
  node.down.add(down)

  // Never read before: it may hold anything.
  let p = await loadPortfolio(store)
  assert.equal(p.degraded, true)
  assert.equal(store.history.length, 0, 'a degraded refresh is not recorded')

  // Read before and empty: the failure changes nothing the user holds.
  for (const tk of tokensOnChain(down)) store.cacheBalance(wallet.id, tk.key, '0')
  p = await loadPortfolio(store)
  assert.equal(p.degraded, false)
  assert.equal(p.balances.length, 1)
  assert.equal(store.history.length, 1)

  // Read before with something in it: the old figure stands in, marked stale.
  store.cacheBalance(wallet.id, tokenKey(down, null), (2n * ETHER).toString())
  p = await loadPortfolio(store)
  assert.equal(p.degraded, true)
  const stale = p.balances.find((b) => b.chainId === down)
  assert.equal(stale.stale, true)
  assert.equal(stale.raw, (2n * ETHER).toString())
  assert.equal(p.balances.find((b) => b.chainId === up).stale, false)
})

test('a fresh zero replaces a cached balance', async (t) => {
  const node = await evmNode(t)
  forgetMulticallState()
  const store = openStore(t)
  const [chainId] = networksWithTokens(1).map((c) => c.id)
  const [wallet] = walletsOn(store, node, 1, [chainId])
  store.cacheBalance(wallet.id, tokenKey(chainId, null), ETHER.toString())
  const p = await loadPortfolio(store)
  assert.equal(p.balances.length, 0)
  assert.equal(p.degraded, false)
  assert.equal(store.cachedBalance(wallet.id, tokenKey(chainId, null)).raw, '0')
})
