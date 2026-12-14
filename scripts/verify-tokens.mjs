/**
 * Checks every token in the seed lists (src/shared/chains.ts) against the
 * chains themselves and against the price provider.
 *
 *   node scripts/verify-tokens.mjs [--chain <id>] [--verbose]
 *
 * For each token with a contract address it reads, over the chain's own
 * public endpoints (the ones in the chain config, tried in turn):
 *   - EVM: symbol() and decimals() through eth_call,
 *   - Solana: the mint's decimals, and the symbol from the token's metadata
 *     account (or the mint's own metadata extension for Token-2022 mints),
 *   - Tron: symbol() and decimals() through triggerconstantcontract.
 * The symbol and decimals must match the seed exactly. A few tokens report a
 * different symbol on chain than the one the app shows; those are listed in
 * ONCHAIN_SYMBOLS below, one by one, rather than matched loosely.
 *
 * Every price id, natives included, must exist in CoinGecko's coin list
 * (fetched once). As a further, informational check the script says whether
 * CoinGecko lists the token's address under that same id on that chain; a
 * bridged or pegged token priced as its underlying asset usually isn't.
 *
 * Needs network access. Exits 1 if any token fails.
 */
import { pathToFileURL } from 'node:url'
import https from 'node:https'
import dns from 'node:dns'
import { getAddress } from 'ethers'
import { sha256 } from '@noble/hashes/sha2'
import { ed25519 } from '@noble/curves/ed25519'

/**
 * Tokens whose contract reports a different symbol than the app shows,
 * keyed by `chainId:address` (address lowercased for EVM). Each value is the
 * exact symbol the contract returns.
 */
export const ONCHAIN_SYMBOLS = {
  // Tether's own contracts on some chains spell it USD₮ or USDt; USDT0 is
  // Tether's LayerZero deployment. The app shows all of them as USDT.
  '42161:0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': 'USD₮0',
  '43114:0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7': 'USDt',
  '42220:0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e': 'USD₮',
  '8217:0xd077a400968890eacc75cdc901f0356c943e4fdb': 'USD₮',
  '999:0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb': 'USD₮0',
  '9745:0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb': 'USDT0',
  '57073:0x0200c29006150606b650577bbe7b6248f58470c1': 'USD₮0',
  '137:0xc2132d05d31c914a87c6611c10748aeb04b58e8f': 'USDT0',
  // Bridged USDC that the app shows as USDC, named "USD Coin (bridged)".
  '100:0x2a22f9c3b484c3629090feed35f17ff8f88f76f0': 'USDC.e',
  '80094:0x549943e04f40284185054145c6e4e9568c1d3241': 'USDC.e',
  '1329:0x3894085ef7ff0f0aedf52e2a2704928d1ec074f1': 'USDC.n',
  '1088:0xea32a96608495e54156ae48931a7c20f0dcc1a21': 'm.USDC',
  // Bridged USDC that calls itself USDC on chain; the app shows USDC.e, as
  // explorers do, to tell it apart from Circle's own USDC on the same chain.
  '42161:0xff970a61a04b1ca14834a43f5de4533ebddb5cc8': 'USDC',
  '10:0x7f5c764cbc14f9669b88837ca1490cca17c31607': 'USDC',
  '137:0x2791bca1f2de4661ed88a30c99a7a9449aa84174': 'USDC',
  // Render's Ethereum contract still carries the old RNDR ticker.
  '1:0x6de037ef9ad2725eb40118bb1702ebb27e4aeb24': 'RNDR'
}

const COINGECKO = 'https://api.coingecko.com/api/v3'
const TIMEOUT_MS = 15_000
const CHUNK = 50

// ---------------------------------------------------------------------------
// Small helpers

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchJson(url, init = {}, tries = 3) {
  let last
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS * 2) })
      if (response.status === 429) {
        last = new Error('429 Too Many Requests')
        await new Promise((r) => setTimeout(r, 20_000 * (attempt + 1)))
        continue
      }
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
      return await response.json()
    } catch (err) {
      last = err
    }
  }
  throw last
}

/**
 * Name lookup that, when the system resolver has no answer, asks each of the
 * machine's configured DNS servers on its own. Filtering resolvers (Quad9,
 * for one) refuse some RPC host names, and the system stops at the first
 * refusal; this way the endpoint in the chain config is still the one checked.
 */
function lookup(hostname, options, callback) {
  dns.lookup(hostname, options, async (err, address, family) => {
    if (!err) return callback(null, address, family)
    for (const server of dns.getServers()) {
      const resolver = new dns.promises.Resolver({ timeout: 5_000, tries: 1 })
      resolver.setServers([server])
      try {
        const addresses = await resolver.resolve4(hostname)
        if (!addresses.length) continue
        if (options?.all) return callback(null, addresses.map((a) => ({ address: a, family: 4 })))
        return callback(null, addresses[0], 4)
      } catch {
        // try the next server
      }
    }
    callback(err)
  })
}

function post(url, body) {
  const payload = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'POST',
        lookup,
        timeout: TIMEOUT_MS,
        headers: { 'content-type': 'application/json', accept: 'application/json', 'content-length': Buffer.byteLength(payload) }
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (text += chunk))
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) return reject(new Error(`${res.statusCode} ${text.slice(0, 80).trim()}`))
          try {
            resolve(JSON.parse(text))
          } catch {
            reject(new Error('reply is not JSON'))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('timed out')))
    req.on('error', reject)
    req.end(payload)
  })
}

function hexToBytes(hex) {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

/** An ABI-encoded `string`, or a `bytes32` for older tokens such as MKR. */
export function decodeAbiString(hex) {
  if (!hex || hex === '0x') return null
  const bytes = hexToBytes(hex)
  if (bytes.length === 32) return new TextDecoder().decode(bytes).replace(/\0+$/, '')
  if (bytes.length < 64) return null
  const offset = Number(BigInt('0x' + hex.slice(2 + 0, 2 + 64)))
  const length = Number(BigInt('0x' + hex.slice(2 + offset * 2, 2 + offset * 2 + 64)))
  const start = offset + 32
  if (start + length > bytes.length) return null
  return new TextDecoder().decode(bytes.slice(start, start + length))
}

export function decodeUint(hex) {
  if (!hex || hex === '0x' || hex.length < 3) return null
  try {
    return Number(BigInt(hex.length > 66 ? hex.slice(0, 66) : hex))
  } catch {
    return null
  }
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

export function base58Decode(text) {
  let n = 0n
  for (const ch of text) {
    const i = BASE58.indexOf(ch)
    if (i < 0) throw new Error(`bad base58 character ${ch}`)
    n = n * 58n + BigInt(i)
  }
  const bytes = []
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn))
    n >>= 8n
  }
  for (const ch of text) {
    if (ch !== '1') break
    bytes.unshift(0)
  }
  return Uint8Array.from(bytes)
}

export function base58Encode(bytes) {
  let n = 0n
  for (const b of bytes) n = (n << 8n) | BigInt(b)
  let out = ''
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out
    n /= 58n
  }
  for (const b of bytes) {
    if (b !== 0) break
    out = '1' + out
  }
  return out
}

// ---------------------------------------------------------------------------
// EVM

const SELECTOR = { symbol: '0x95d89b41', decimals: '0x313ce567' }

/**
 * Runs `calls` against each endpoint in turn until every call has an answer.
 * Goes round the list twice, so one dropped connection doesn't fail a chain.
 */
async function evmCalls(rpcUrls, calls) {
  const results = new Array(calls.length).fill(undefined)
  const errors = []
  for (const url of [...rpcUrls, ...rpcUrls]) {
    const pending = calls.map((_, i) => i).filter((i) => results[i] === undefined)
    if (pending.length === 0) break
    try {
      for (let offset = 0; offset < pending.length; offset += CHUNK) {
        const slice = pending.slice(offset, offset + CHUNK)
        const payload = slice.map((i) => ({ jsonrpc: '2.0', id: i, method: 'eth_call', params: [calls[i], 'latest'] }))
        const reply = await post(url, payload)
        if (!Array.isArray(reply)) throw new Error('not a batch reply')
        for (const entry of reply) {
          if (typeof entry?.id === 'number' && typeof entry.result === 'string' && entry.result !== '0x') results[entry.id] = entry.result
        }
      }
    } catch (err) {
      errors.push(`${new URL(url).host}: ${err.message}`)
    }
  }
  return { results, errors }
}

async function verifyEvmChain(chain, tokens) {
  const calls = tokens.flatMap((t) => [
    { to: t.address, data: SELECTOR.symbol },
    { to: t.address, data: SELECTOR.decimals }
  ])
  const { results, errors } = await evmCalls(chain.rpcUrls, calls)
  return tokens.map((t, i) => {
    const raw = results[i * 2]
    const rawDecimals = results[i * 2 + 1]
    return {
      symbol: raw === undefined ? null : decodeAbiString(raw),
      decimals: rawDecimals === undefined ? null : decodeUint(rawDecimals),
      rpcErrors: raw === undefined || rawDecimals === undefined ? errors : []
    }
  })
}

// ---------------------------------------------------------------------------
// Solana

const TOKEN_METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'

function isOnCurve(bytes) {
  try {
    ed25519.ExtendedPoint.fromHex(bytes)
    return true
  } catch {
    return false
  }
}

/** Solana's findProgramAddress. */
export function findProgramAddress(seeds, programId) {
  const program = base58Decode(programId)
  const marker = new TextEncoder().encode('ProgramDerivedAddress')
  for (let bump = 255; bump >= 0; bump--) {
    const parts = [...seeds, Uint8Array.of(bump), program, marker]
    const total = parts.reduce((n, p) => n + p.length, 0)
    const buf = new Uint8Array(total)
    let at = 0
    for (const p of parts) {
      buf.set(p, at)
      at += p.length
    }
    const hash = sha256(buf)
    if (!isOnCurve(hash)) return base58Encode(hash)
  }
  throw new Error('no program address')
}

function metadataAddress(mint) {
  const enc = new TextEncoder()
  return findProgramAddress([enc.encode('metadata'), base58Decode(TOKEN_METADATA_PROGRAM), base58Decode(mint)], TOKEN_METADATA_PROGRAM)
}

/** The symbol out of a Metaplex metadata account: key, update authority, mint, name, symbol. */
function metaplexSymbol(base64) {
  const data = Buffer.from(base64, 'base64')
  let at = 1 + 32 + 32
  const nameLen = data.readUInt32LE(at)
  at += 4 + nameLen
  const symbolLen = data.readUInt32LE(at)
  at += 4
  return data.subarray(at, at + symbolLen).toString('utf8').replace(/\0+$/, '').trim()
}

async function solanaRpc(rpcUrls, method, params) {
  const errors = []
  for (const url of [...rpcUrls, ...rpcUrls]) {
    try {
      const reply = await post(url, { jsonrpc: '2.0', id: 1, method, params })
      if (reply.error) throw new Error(reply.error.message ?? 'rpc error')
      return reply.result
    } catch (err) {
      errors.push(`${new URL(url).host}: ${err.message}`)
    }
  }
  throw new Error(errors.join('; '))
}

async function verifySolanaChain(chain, tokens) {
  const out = []
  for (const t of tokens) {
    try {
      const mint = await solanaRpc(chain.rpcUrls, 'getAccountInfo', [t.address, { encoding: 'jsonParsed' }])
      const info = mint?.value?.data?.parsed?.info
      if (!info) throw new Error('not a token mint')
      let symbol = null
      const ext = (info.extensions ?? []).find((e) => e.extension === 'tokenMetadata')
      if (ext) symbol = ext.state?.symbol?.trim() ?? null
      if (!symbol) {
        const meta = await solanaRpc(chain.rpcUrls, 'getAccountInfo', [metadataAddress(t.address), { encoding: 'base64' }])
        if (meta?.value?.data?.[0]) symbol = metaplexSymbol(meta.value.data[0])
      }
      out.push({ symbol, decimals: info.decimals, rpcErrors: [] })
    } catch (err) {
      out.push({ symbol: null, decimals: null, rpcErrors: [err.message] })
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Tron

async function tronCall(rpcUrls, address, selector) {
  const errors = []
  for (const url of [...rpcUrls, ...rpcUrls]) {
    try {
      const reply = await post(`${url.replace(/\/$/, '')}/wallet/triggerconstantcontract`, {
        owner_address: address,
        contract_address: address,
        function_selector: selector,
        visible: true
      })
      const hex = reply?.constant_result?.[0]
      if (!hex) throw new Error(reply?.result?.message ?? 'no result')
      return '0x' + hex
    } catch (err) {
      errors.push(`${new URL(url).host}: ${err.message}`)
      // TronGrid without an API key allows 300 credits a second and then
      // suspends the caller for 5 s; a contract call can cost 100 or more.
      if (/^429/.test(err.message)) await sleep(6_000)
    }
  }
  throw new Error(errors.join('; '))
}

async function verifyTronChain(chain, tokens) {
  const out = []
  for (const t of tokens) {
    try {
      const symbol = decodeAbiString(await tronCall(chain.rpcUrls, t.address, 'symbol()'))
      await sleep(1_200)
      const decimals = decodeUint(await tronCall(chain.rpcUrls, t.address, 'decimals()'))
      await sleep(1_200)
      out.push({ symbol, decimals, rpcErrors: [] })
    } catch (err) {
      out.push({ symbol: null, decimals: null, rpcErrors: [err.message] })
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// CoinGecko

export async function loadCoinGecko() {
  const list = await fetchJson(`${COINGECKO}/coins/list?include_platform=true`, { headers: { accept: 'application/json' } })
  let platforms = []
  try {
    platforms = await fetchJson(`${COINGECKO}/asset_platforms`, { headers: { accept: 'application/json' } })
  } catch {
    // Only the informational platform check needs this.
  }
  const ids = new Map(list.map((c) => [c.id, c]))
  const platformByChain = new Map(platforms.filter((p) => p.chain_identifier != null).map((p) => [p.chain_identifier, p.id]))
  platformByChain.set(-501, 'solana')
  platformByChain.set(-195, 'tron')
  /** platform -> normalized address -> coin ids listing it */
  const byAddress = new Map()
  for (const c of list) {
    for (const [platform, address] of Object.entries(c.platforms ?? {})) {
      if (!address) continue
      const key = `${platform}|${address.startsWith('0x') ? address.toLowerCase() : address}`
      byAddress.set(key, [...(byAddress.get(key) ?? []), c.id])
    }
  }
  return { ids, platformByChain, byAddress }
}

// ---------------------------------------------------------------------------
// Verification

function norm(address) {
  return address.startsWith('0x') ? address.toLowerCase() : address
}

/**
 * Verifies `tokens` (TokenDef-like: chainId, address, symbol, decimals,
 * priceId) on the chains in `chains`. Returns one result per token.
 */
export async function verifyTokens(tokens, chains, coingecko, { log = () => {} } = {}) {
  const chainById = new Map(chains.map((c) => [c.id, c]))
  const byChain = new Map()
  for (const t of tokens) {
    if (!t.address) continue
    byChain.set(t.chainId, [...(byChain.get(t.chainId) ?? []), t])
  }

  const results = []
  const queue = [...byChain.entries()]
  const worker = async () => {
    while (queue.length) {
      const [chainId, list] = queue.shift()
      const chain = chainById.get(chainId)
      let reads
      if (!chain) reads = list.map(() => ({ symbol: null, decimals: null, rpcErrors: ['unknown chain'] }))
      else if (chain.family === 'evm') reads = await verifyEvmChain(chain, list)
      else if (chain.family === 'solana') reads = await verifySolanaChain(chain, list)
      else if (chain.family === 'tron') reads = await verifyTronChain(chain, list)
      else reads = list.map(() => ({ symbol: null, decimals: null, rpcErrors: [`no checker for ${chain.family}`] }))
      log(`  ${chain?.name ?? chainId}: ${list.length} token(s) read`)
      list.forEach((t, i) => results.push(judge(t, chain, reads[i], coingecko)))
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))

  // Natives have no address; only their price id is checked.
  for (const t of tokens) {
    if (t.address) continue
    if (!t.priceId) continue
    if (RETIRED_NATIVE_PRICE_IDS.has(t.priceId)) {
      console.log(`  note  ${t.symbol}: CoinGecko no longer lists "${t.priceId}", so it shows without a price.`)
      continue
    }
    const ok = coingecko.ids.has(t.priceId)
    results.push({ token: t, ok, problems: ok ? [] : [`price id "${t.priceId}" not in CoinGecko`], native: true })
  }
  return results
}

// Native coins CoinGecko has dropped. They stay in the list (balances still
// show) and simply go unpriced, which also means no fee is ever charged on them.
const RETIRED_NATIVE_PRICE_IDS = new Set(['wrapped-shiden-network'])

function judge(t, chain, read, coingecko) {
  const problems = []
  if (chain?.family === 'evm') {
    try {
      if (getAddress(t.address) !== t.address) problems.push('address is not EIP-55 checksummed')
    } catch {
      problems.push('address is not a valid EVM address')
    }
  }
  const expectedSymbol = ONCHAIN_SYMBOLS[`${t.chainId}:${norm(t.address)}`] ?? t.symbol
  if (read.symbol === null || read.decimals === null) {
    problems.push(`could not read the contract (${read.rpcErrors.join('; ') || 'empty result'})`)
  } else {
    if (read.symbol !== expectedSymbol) problems.push(`symbol on chain is "${read.symbol}", seed expects "${expectedSymbol}"`)
    if (read.decimals !== t.decimals) problems.push(`decimals on chain are ${read.decimals}, seed says ${t.decimals}`)
  }
  if (!t.priceId) problems.push('no price id')
  else if (!coingecko.ids.has(t.priceId)) problems.push(`price id "${t.priceId}" not in CoinGecko`)

  const platform = coingecko.platformByChain.get(t.chainId)
  const listedUnder = platform ? (coingecko.byAddress.get(`${platform}|${norm(t.address)}`) ?? []) : []
  return {
    token: t,
    onchain: { symbol: read.symbol, decimals: read.decimals },
    ok: problems.length === 0,
    problems,
    listedUnderPriceId: listedUnder.includes(t.priceId),
    listedUnder
  }
}

function label(t, chainById) {
  return `${chainById.get(t.chainId)?.name ?? t.chainId} ${t.symbol} ${t.address ?? '(native)'}`
}

async function main() {
  const args = process.argv.slice(2)
  const onlyChain = args.includes('--chain') ? Number(args[args.indexOf('--chain') + 1]) : null
  const verbose = args.includes('--verbose')
  const { TOKENS, CHAINS } = await import('../src/shared/chains.ts')
  const chainById = new Map(CHAINS.map((c) => [c.id, c]))
  const tokens = TOKENS.filter((t) => onlyChain === null || t.chainId === onlyChain)

  console.log('Fetching the CoinGecko coin list…')
  const coingecko = await loadCoinGecko()
  console.log(`  ${coingecko.ids.size} coin ids`)
  console.log(`Reading ${tokens.filter((t) => t.address).length} token contracts…`)
  const results = await verifyTokens(tokens, CHAINS, coingecko, { log: verbose ? console.log : () => {} })

  const contracts = results.filter((r) => !r.native)
  const natives = results.filter((r) => r.native)
  const failed = results.filter((r) => !r.ok)
  const aliased = contracts.filter((r) => r.ok && r.onchain.symbol !== r.token.symbol)
  const unlisted = contracts.filter((r) => r.ok && !r.listedUnderPriceId)

  if (verbose) {
    for (const r of contracts.filter((r) => r.ok)) console.log(`  ok    ${label(r.token, chainById)} (${r.onchain.symbol}, ${r.onchain.decimals})`)
  }
  for (const r of failed) console.log(`  FAIL  ${label(r.token, chainById)}\n        ${r.problems.join('\n        ')}`)
  if (aliased.length) {
    console.log('\nOn-chain symbol differs (allowlisted):')
    for (const r of aliased) console.log(`  ${label(r.token, chainById)}: "${r.onchain.symbol}"`)
  }
  if (unlisted.length) {
    console.log('\nPriced as another id than CoinGecko lists for the address (bridged or pegged; informational):')
    for (const r of unlisted) {
      console.log(`  ${label(r.token, chainById)}: priced as ${r.token.priceId}; CoinGecko lists it under ${r.listedUnder.join(', ') || 'nothing'}`)
    }
  }

  const chains = new Set(contracts.map((r) => r.token.chainId)).size
  console.log(
    `\n${contracts.length - contracts.filter((r) => !r.ok).length}/${contracts.length} token contracts on ${chains} chains match on chain and have a price id; ` +
      `${natives.length - natives.filter((r) => !r.ok).length}/${natives.length} native price ids exist.`
  )
  if (failed.length) {
    console.log(`${failed.length} failed.`)
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
