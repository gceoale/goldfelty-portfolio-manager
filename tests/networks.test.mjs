import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { CHAINS, getChain, tokenKey } from '../src/shared/chains.ts'
import { MORE_EVM_CHAINS } from '../src/shared/evmChains.ts'
import { rpcBatch, useOnlyCustomEndpointsForTests } from '../src/main/rpc.ts'
import { discoverChains } from '../src/main/discovery.ts'
import { loadCachedPortfolio } from '../src/main/portfolio.ts'
import { Store } from '../src/main/store.ts'
import { registerConnectionAccounts } from '../src/main/wallets.ts'

const USER = '0x52908400098527886E0F7030069857D2E4169EE7'

/** A JSON-RPC server. `answer(path, call)` gives each call's result; `delayMs(path)` holds the reply. */
async function rpcServer(t, { answer, delayMs = () => 0 }) {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const parsed = JSON.parse(body || '[]')
      const reply = (Array.isArray(parsed) ? parsed : [parsed]).map((m) => ({ jsonrpc: '2.0', id: m.id, result: answer(req.url, m) }))
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(Array.isArray(parsed) ? reply : reply[0]))
      }, delayMs(req.url))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${server.address().port}`
}

function openStore(t) {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-networks-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir)
  store.open(randomBytes(32))
  return store
}

test('over 100 networks, each with an id, explorer, price and endpoints', () => {
  assert.ok(CHAINS.length >= 100, `${CHAINS.length} networks`)
  assert.equal(new Set(CHAINS.map((c) => c.id)).size, CHAINS.length, 'no duplicate ids')
  assert.equal(new Set(CHAINS.map((c) => c.key)).size, CHAINS.length, 'no duplicate keys')
  for (const c of MORE_EVM_CHAINS) {
    assert.match(c.explorer, /^https:\/\//, c.name)
    assert.ok(c.rpcUrls.length > 0 && c.rpcUrls.every((u) => u.startsWith('https://')), c.name)
    assert.ok(c.priceId, c.name)
    assert.ok(Number.isInteger(c.id) && c.id > 0, c.name)
  }
})

test('a slow endpoint is hedged: the next one answers instead', async (t) => {
  const url = await rpcServer(t, { answer: (path) => (path === '/fast' ? '0x2' : '0x1'), delayMs: (path) => (path === '/slow' ? 8_000 : 0) })
  const chain = getChain(10)
  const before = chain.rpcUrls
  chain.rpcUrls = [`${url}/slow`, `${url}/fast`]
  useOnlyCustomEndpointsForTests(false)
  t.after(() => {
    chain.rpcUrls = before
    useOnlyCustomEndpointsForTests(true)
  })
  const started = Date.now()
  const [result] = await rpcBatch(10, [{ method: 'eth_blockNumber', params: [] }], { customRpc: {} })
  assert.equal(result, '0x2')
  assert.ok(Date.now() - started < 5_000, 'did not wait for the slow endpoint')
})

test('the network scan turns on networks where a wallet has history, and only those', async (t) => {
  // Linea (59144) shows a transaction count; every other network shows nothing.
  const url = await rpcServer(t, {
    answer: (path, m) => (path === '/59144' && m.method === 'eth_getTransactionCount' ? '0x3' : m.method === 'eth_call' ? '0x' + '0'.repeat(64) : '0x0')
  })
  useOnlyCustomEndpointsForTests(true)
  const store = openStore(t)
  const evm = CHAINS.filter((c) => c.family === 'evm' && !c.testnet)
  store.updateSettings({ customRpc: Object.fromEntries(evm.map((c) => [c.id, `${url}/${c.id}`])) })
  const [wallet] = registerConnectionAccounts(
    store,
    { id: 'frame', kind: 'frame', family: 'evm', name: 'Frame', providerId: 'frame-desktop', rdns: null, icon: null, accounts: [USER], chainIds: [1], connectedAt: 1, active: true, topic: null },
    store.settings.enabledChains
  )
  assert.equal(store.settings.enabledChains.includes(59144), false)

  const result = await discoverChains(store)
  assert.equal(result.scanned, evm.length)
  assert.deepEqual(result.found.map((f) => f.chainId), [59144])
  assert.ok(store.settings.enabledChains.includes(59144))
  assert.ok(store.wallet(wallet.id).chainIds.includes(59144))
  assert.ok(store.lastDiscoveryAt > 0)
})

test('the last known portfolio is there at once, from this computer alone', (t) => {
  const store = openStore(t)
  const [wallet] = registerConnectionAccounts(
    store,
    { id: 'frame', kind: 'frame', family: 'evm', name: 'Frame', providerId: 'frame-desktop', rdns: null, icon: null, accounts: [USER], chainIds: [1], connectedAt: 1, active: true, topic: null },
    store.settings.enabledChains
  )
  store.cacheBalance(wallet.id, tokenKey(1, null), (2n * 10n ** 18n).toString())
  store.cachePrices({ ethereum: { price: 2_000, change24h: 1 } }, 'usd')
  store.cachePrices({ ethereum: { price: 9_999, change24h: 1 } }, 'eur')
  const p = loadCachedPortfolio(store)
  assert.equal(p.cached, true)
  assert.equal(p.total, 4_000, 'priced in the display currency, not another one')
  assert.equal(p.holdings[0].symbol, 'ETH')
})
