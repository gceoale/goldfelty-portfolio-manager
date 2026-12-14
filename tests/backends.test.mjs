import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readBalances, clearBalanceMemory } from '../src/main/backends/balances.ts'
import {
  request,
  getJson,
  jsonRpc,
  xrplCall,
  backendEndpoints,
  parseRetryAfter,
  backoffMs,
  resetEndpointMemory,
  setHttpTimingForTests,
  setTestEndpoints,
  BackendRefusal
} from '../src/main/backends/http.ts'
import { xrpReserves, xrpSpendable, xrpBalanceDetail } from '../src/main/backends/xrpl.ts'
import * as bitcoin from 'bitcoinjs-lib'
import { base58CheckEncode, isUtxoAddress, UTXO_NETWORKS, detectAddress, validateFor, parseXrpDestination, parseXrpTag } from '../src/main/addresses.ts'
import { CHAIN_BY_ID, TOKENS } from '../src/shared/chains.ts'
import { DEFAULT_SETTINGS } from '../src/main/settings.ts'
import { useOnlyCustomEndpointsForTests } from '../src/main/rpc.ts'

// Never the public APIs: CI can reach them, and the answers would vary.
useOnlyCustomEndpointsForTests(true)
// Short waits, so backoff and Retry-After can be tested quickly.
setHttpTimingForTests({ baseDelayMs: 5, maxWaitMs: 300, timeoutMs: 500 })

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const MINT_2022 = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo'

const tronAddress = () => base58CheckEncode(Buffer.concat([Buffer.from([0x41]), randomBytes(20)]))
const TRON_FULL = tronAddress()
const TRON_EMPTY = tronAddress()

/** One local server playing every chain's API, routed by path prefix. */
let failNext = false
let failAlways = false
const hits = { busy: 0, flaky: 0, ok: 0, sol: [] }
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const json = (status, value, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(JSON.stringify(value))
    }
    const url = req.url
    // Endpoints for the rotation tests.
    if (url.startsWith('/dead')) return json(500, { error: 'broken' })
    if (url.startsWith('/limited')) {
      hits.busy++
      return json(429, { error: 'slow down' }, { 'retry-after': '0.05' })
    }
    if (url.startsWith('/forever-limited')) return json(429, { error: 'slow down' }, { 'retry-after': '3600' })
    if (url.startsWith('/html')) {
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end('<html>captive portal</html>')
    }
    if (url.startsWith('/flaky')) {
      // Busy twice, then fine: the request must wait and come back.
      if (hits.flaky++ < 2) return json(503, { error: 'busy' })
      return json(200, { ok: true })
    }
    if (url.startsWith('/good')) {
      hits.ok++
      return json(200, { ok: true, from: 'good' })
    }
    if (url.startsWith('/refuse')) return json(400, { error: 'bad request' })
    if (url.startsWith('/solbehind')) {
      const call = JSON.parse(body)
      return json(200, { jsonrpc: '2.0', id: call.id, error: { code: -32005, message: 'Node is behind' } })
    }
    if (url.startsWith('/xrpbusy')) return json(200, { result: { error: 'tooBusy', status: 'error' } })

    if (failAlways) return json(500, { error: 'down' })
    if (failNext) {
      failNext = false
      return json(500, { error: 'down' })
    }
    if (url.startsWith('/btc/address/')) {
      return json(200, { chain_stats: { funded_txo_sum: 150_000, spent_txo_sum: 50_000 }, mempool_stats: { funded_txo_sum: 2_000, spent_txo_sum: 0 } })
    }
    if (url.startsWith('/doge/dashboards/address/')) {
      const address = decodeURIComponent(url.split('/').pop())
      return json(200, { data: { [address]: { address: { balance: 4_200_000_000 } } } })
    }
    if (url.startsWith('/sol')) {
      const call = JSON.parse(body)
      hits.sol.push(call)
      if (call.method === 'getBalance') return json(200, { jsonrpc: '2.0', id: call.id, result: { context: {}, value: 2_500_000_000 } })
      if (call.method === 'getTokenAccountsByOwner') {
        const acct = (mint, amount) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { amount: String(amount) } } } } } })
        const accounts =
          call.params[1].programId === TOKEN_PROGRAM
            ? [acct(USDC_MINT, 12_000_000), acct(USDC_MINT, 3_000_000), acct('So11111111111111111111111111111111111111112', 9)]
            : call.params[1].programId === TOKEN_2022_PROGRAM
              ? [acct(MINT_2022, 42_000_000)]
              : []
        return json(200, { jsonrpc: '2.0', id: call.id, result: { context: {}, value: accounts } })
      }
    }
    if (url === '/tron/wallet/getaccount') {
      const { address } = JSON.parse(body)
      if (address === TRON_EMPTY) return json(200, {})
      return json(200, { address, balance: 77_000_000 })
    }
    if (url === '/tron/wallet/triggerconstantcontract') {
      const b = JSON.parse(body)
      assert.equal(b.function_selector, 'balanceOf(address)')
      const amount = b.owner_address === TRON_FULL ? 1_500_000 : 0
      return json(200, { result: { result: true }, constant_result: [amount.toString(16).padStart(64, '0')] })
    }
    if (url.startsWith('/xrp')) {
      const call = JSON.parse(body)
      if (call.method === 'server_state') return json(200, { result: { state: { validated_ledger: { reserve_base: 1_000_000, reserve_inc: 200_000 } }, status: 'success' } })
      if (call.params[0].account === 'rUnfunded') return json(200, { result: { error: 'actNotFound', status: 'error' } })
      return json(200, { result: { account_data: { Balance: '25000000', OwnerCount: 3, Flags: 0, Sequence: 5 }, ledger_index: 100, status: 'success' } })
    }
    json(404, {})
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`
test.after(() => server.close())

const settings = {
  ...DEFAULT_SETTINGS,
  customRpc: { [-1]: `${origin}/btc`, [-3]: `${origin}/doge`, [-501]: `${origin}/sol`, [-195]: `${origin}/tron`, [-144]: `${origin}/xrp` }
}
const tokensOn = (chainId) => TOKENS.filter((t) => t.chainId === chainId)
const native = (chainId) => TOKENS.find((t) => t.chainId === chainId && t.address === null).key

test('Bitcoin: settled plus pending, in satoshis', async () => {
  clearBalanceMemory()
  const r = await readBalances(CHAIN_BY_ID.get(-1), 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', tokensOn(-1), settings)
  assert.equal(r.get(native(-1)), 102_000n)
})

test('Dogecoin through Blockchair', async () => {
  clearBalanceMemory()
  const r = await readBalances(CHAIN_BY_ID.get(-3), 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', tokensOn(-3), settings)
  assert.equal(r.get(native(-3)), 4_200_000_000n)
})

test('Solana: SOL, and token accounts under both the SPL Token program and Token-2022, summed per mint', async () => {
  clearBalanceMemory()
  hits.sol = []
  const t2022 = { key: 'sol:test-2022', chainId: -501, address: MINT_2022, symbol: 'T22', name: 'Test', decimals: 6, priceId: null, color: '#000' }
  const r = await readBalances(CHAIN_BY_ID.get(-501), 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', [...tokensOn(-501), t2022], settings)
  assert.equal(r.get(native(-501)), 2_500_000_000n)
  assert.equal(r.get(TOKENS.find((t) => t.chainId === -501 && t.symbol === 'USDC').key), 15_000_000n)
  assert.equal(r.get(TOKENS.find((t) => t.chainId === -501 && t.symbol === 'USDT').key), 0n)
  assert.equal(r.get('sol:test-2022'), 42_000_000n)
  const programs = hits.sol.filter((c) => c.method === 'getTokenAccountsByOwner').map((c) => c.params[1].programId)
  assert.deepEqual(programs.sort(), [TOKEN_PROGRAM, TOKEN_2022_PROGRAM].sort(), 'two requests cover every token')
})

test('Tron: TRX from the account, USDT from the contract; an unused address is zero, not an error', async () => {
  clearBalanceMemory()
  const r = await readBalances(CHAIN_BY_ID.get(-195), TRON_FULL, tokensOn(-195), settings)
  assert.equal(r.get(native(-195)), 77_000_000n)
  assert.equal(r.get(TOKENS.find((t) => t.chainId === -195 && t.symbol === 'USDT').key), 1_500_000n)
  const empty = await readBalances(CHAIN_BY_ID.get(-195), TRON_EMPTY, tokensOn(-195), settings)
  assert.equal(empty.get(native(-195)), 0n)
  assert.equal(empty.get(TOKENS.find((t) => t.chainId === -195 && t.symbol === 'USDT').key), 0n)
})

test('XRP: drops, and an unfunded account is zero', async () => {
  clearBalanceMemory()
  const r = await readBalances(CHAIN_BY_ID.get(-144), 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh', tokensOn(-144), settings)
  assert.equal(r.get(native(-144)), 25_000_000n)
  const unfunded = await readBalances(CHAIN_BY_ID.get(-144), 'rUnfunded', tokensOn(-144), settings)
  assert.equal(unfunded.get(native(-144)), 0n)
})

test('XRP: the reserve is read from the ledger, and only what is above it is spendable', async () => {
  const reserves = await xrpReserves(-144, settings)
  assert.deepEqual(reserves, { base: 1_000_000n, perObject: 200_000n })
  // 25 XRP with three owned objects: 1 + 3 × 0.2 = 1.6 XRP stays behind.
  const detail = await xrpBalanceDetail(-144, settings, 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh')
  assert.deepEqual(detail, { balance: 25_000_000n, reserve: 1_600_000n, spendable: 23_400_000n })
  assert.equal(xrpSpendable({ exists: true, ownerCount: 0, balance: 900_000n }, reserves), 0n, 'never negative')
  assert.equal(xrpSpendable({ exists: false, ownerCount: 0, balance: 0n }, reserves), 0n)
})

test('a failing API throws rather than reporting zero', async () => {
  clearBalanceMemory()
  resetEndpointMemory()
  failAlways = true
  try {
    const only = { ...settings, customRpc: { [-1]: `${origin}/btc` } }
    await assert.rejects(readBalances(CHAIN_BY_ID.get(-1), 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', tokensOn(-1), only))
  } finally {
    failAlways = false
    resetEndpointMemory()
  }
})

test('rate-limited APIs are not asked twice within their interval', async () => {
  clearBalanceMemory()
  const chain = CHAIN_BY_ID.get(-3)
  const address = 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L'
  await readBalances(chain, address, tokensOn(-3), settings, 1_000)
  failNext = true
  // Within five minutes: served from memory, so the failure above isn't hit.
  const again = await readBalances(chain, address, tokensOn(-3), settings, 1_000 + 60_000)
  assert.equal(again.get(native(-3)), 4_200_000_000n)
  failNext = false
})

/* ---- Endpoint rotation and rate limits ---------------------------------------------- */

const ROT = -1
const withEndpoints = (t, first, rest) => {
  resetEndpointMemory()
  setTestEndpoints(ROT, rest.map((p) => `${origin}${p}`))
  t.after(() => {
    setTestEndpoints(ROT, null)
    resetEndpointMemory()
  })
  return { ...DEFAULT_SETTINGS, customRpc: { [ROT]: `${origin}${first}` } }
}

test('rotation: a broken endpoint falls through to the next, which is then tried first for a while', async (t) => {
  const s = withEndpoints(t, '/dead', ['/good'])
  assert.deepEqual(backendEndpoints(ROT, s), [`${origin}/dead`, `${origin}/good`])
  assert.deepEqual(await getJson(ROT, s, '/x'), { ok: true, from: 'good' })
  // The endpoint that answered goes first, and the broken one is skipped.
  assert.equal(backendEndpoints(ROT, s)[0], `${origin}/good`)
  const before = hits.ok
  await getJson(ROT, s, '/y')
  assert.equal(hits.ok, before + 1)
})

test('rotation: a 429 rests that endpoint for its Retry-After and moves on, without asking it again', async (t) => {
  const s = withEndpoints(t, '/limited', ['/good'])
  hits.busy = 0
  assert.deepEqual(await getJson(ROT, s, '/x'), { ok: true, from: 'good' })
  await getJson(ROT, s, '/x')
  await getJson(ROT, s, '/x')
  assert.equal(hits.busy, 1, 'the limited endpoint was asked once, not hammered')
})

test('rate limits: when every endpoint is busy, wait with backoff and try again, a bounded number of times', async (t) => {
  const s = withEndpoints(t, '/flaky', [])
  hits.flaky = 0
  assert.deepEqual(await getJson(ROT, s, '/x'), { ok: true })
  assert.equal(hits.flaky, 3)

  // Always busy: gives up after the bounded rounds, rather than retrying forever.
  const s2 = withEndpoints(t, '/limited', [])
  hits.busy = 0
  await assert.rejects(getJson(ROT, s2, '/x'), /No endpoint answered/)
  assert.equal(hits.busy, 3)
})

test('rate limits: a Retry-After longer than the longest wait fails fast instead of sleeping on it', async (t) => {
  const s = withEndpoints(t, '/forever-limited', [])
  const started = Date.now()
  await assert.rejects(getJson(ROT, s, '/x'), /rate limited/)
  await assert.rejects(getJson(ROT, s, '/x'), /rate limited/)
  assert.ok(Date.now() - started < 1_000)
})

test('a refusal is final: the next endpoint is not asked', async (t) => {
  const s = withEndpoints(t, '/refuse', ['/good'])
  const before = hits.ok
  await assert.rejects(request(ROT, s, '/x'), (e) => e instanceof BackendRefusal && e.status === 400)
  assert.equal(hits.ok, before)
})

test('an answer that isn’t JSON, a Solana node that is behind, or a busy XRPL server moves on to the next endpoint', async (t) => {
  const s = withEndpoints(t, '/html', ['/good'])
  assert.deepEqual(await getJson(ROT, s, '/x'), { ok: true, from: 'good' })

  const s2 = withEndpoints(t, '/solbehind', ['/sol'])
  assert.deepEqual(await jsonRpc(ROT, s2, 'getBalance', ['x']), { context: {}, value: 2_500_000_000 })

  const s3 = withEndpoints(t, '/xrpbusy', ['/xrp'])
  const r = await xrplCall(ROT, s3, 'server_state', {})
  assert.equal(r.state.validated_ledger.reserve_base, 1_000_000)
})

test('Retry-After and backoff are read and bounded', () => {
  assert.equal(parseRetryAfter('2'), 2_000)
  assert.equal(parseRetryAfter(null), null)
  assert.equal(parseRetryAfter('soon'), null)
  const now = Date.parse('2026-01-01T00:00:00Z')
  assert.equal(parseRetryAfter('Thu, 01 Jan 2026 00:00:05 GMT', now), 5_000)
  for (let round = 0; round < 10; round++) {
    const ms = backoffMs(round, 100, 1_000)
    assert.ok(ms >= Math.min(1_000, 100 * 2 ** round) / 2 && ms <= Math.min(1_000, 100 * 2 ** round))
  }
})

/* ---- Addresses ---------------------------------------------------------------------- */

test('Dogecoin has no segwit: a doge1… address is refused', () => {
  // A well-formed bech32 address with Dogecoin's prefix, which bitcoinjs alone would accept.
  const doge1 = bitcoin.payments.p2wpkh({ hash: Buffer.alloc(20, 7), network: UTXO_NETWORKS.dogecoin }).address
  assert.match(doge1, /^doge1/)
  assert.doesNotThrow(() => bitcoin.address.toOutputScript(doge1, UTXO_NETWORKS.dogecoin))
  assert.equal(isUtxoAddress(doge1, 'dogecoin'), false)
  assert.equal(isUtxoAddress(doge1.toUpperCase(), 'dogecoin'), false)
  assert.throws(() => validateFor('utxo', 'dogecoin', doge1))
  assert.throws(() => detectAddress(doge1))
  assert.equal(isUtxoAddress('DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', 'dogecoin'), true)
})

test('XRP destination tags: read from ?dt= or ?tag=, and only whole 32-bit numbers', () => {
  const a = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh'
  assert.deepEqual(parseXrpDestination(a), { address: a, tag: null })
  assert.deepEqual(parseXrpDestination(`${a}?dt=12345`), { address: a, tag: 12345 })
  assert.deepEqual(parseXrpDestination(`${a}?tag=0`), { address: a, tag: 0 })
  assert.throws(() => parseXrpDestination(`${a}?dt=`))
  assert.throws(() => parseXrpDestination(`${a}?dt=1&dt=2`))
  assert.throws(() => parseXrpDestination(`${a}?amount=5`))
  assert.equal(parseXrpTag('4294967295'), 4294967295)
  assert.throws(() => parseXrpTag('4294967296'))
  assert.throws(() => parseXrpTag('-1'))
  assert.throws(() => parseXrpTag('1.5'))
  assert.equal(parseXrpTag(''), null)
})
