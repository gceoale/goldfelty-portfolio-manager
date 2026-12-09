import { JsonRpcProvider, Network } from 'ethers'
import { getChain } from '../shared/chains.ts'
import type { Settings } from '../shared/types.ts'
import { mapLimit } from './limit.ts'

export interface RpcCall {
  method: string
  params: unknown[]
}

const REQUEST_TIMEOUT_MS = 12_000

/** Endpoints that have failed recently, with the time they may be retried. */
const cooldown = new Map<string, number>()
const COOLDOWN_MS = 60_000

let customOnly = false

/** For tests only: use just the custom endpoint, so nothing reaches the public networks. */
export function useOnlyCustomEndpointsForTests(on: boolean): void {
  customOnly = on
}

export function endpointsFor(chainId: number, settings: Settings): string[] {
  const chain = getChain(chainId)
  const custom = settings.customRpc?.[chainId]
  const builtIn = customOnly ? [] : chain.rpcUrls
  const all = [...new Set(custom ? [custom, ...builtIn] : builtIn)]
  const now = Date.now()
  const healthy = all.filter((url) => (cooldown.get(url) ?? 0) <= now)
  // If every endpoint is cooling down, try them all anyway rather than failing
  // outright — a network blip should not brick the app for a whole minute.
  return healthy.length > 0 ? healthy : all
}

export function markFailed(url: string): void {
  cooldown.set(url, Date.now() + COOLDOWN_MS)
}

export function markHealthy(url: string): void {
  cooldown.delete(url)
}

/** POST a JSON body (already serialised) and parse the JSON answer. */
async function post(url: string, body: string): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: controller.signal
    })
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

export class RpcUnavailableError extends Error {
  code = 'RPC_UNAVAILABLE'
  constructor(chainId: number, cause: string) {
    super(`No reachable RPC endpoint for chain ${chainId}: ${cause}`)
  }
}

/** How long to wait on one endpoint before also asking the next. */
const HEDGE_AFTER_MS = 2_500

/** Batch entries per HTTP request; public endpoints reject very large payloads. */
const CHUNK = 100
/** Body size per HTTP request. One Multicall3 read of a couple of hundred balances is ~100 KB on its own. */
const CHUNK_BYTES = 256 * 1024
/** Chunks of one batch in flight at once against one endpoint. */
const CHUNKS_AT_ONCE = 3

interface RpcErrorBody {
  code?: unknown
  message?: unknown
}

/** An error about the endpoint (rate limit, capacity), not about the call itself. */
function isEndpointError(error: RpcErrorBody | undefined): boolean {
  if (!error || typeof error !== 'object') return false
  if (error.code === -32005 || error.code === 429) return true
  return typeof error.message === 'string' && /rate.?limit|too many requests|request limit|capacity/i.test(error.message)
}

interface Chunk {
  /** Index in the batch of the chunk's first call; ids run on from here. */
  offset: number
  size: number
  body: string
}

/**
 * The batch as request bodies of at most `CHUNK` calls and `CHUNK_BYTES`
 * (a single call bigger than that still goes, on its own). Ids are the calls'
 * indexes in the whole batch.
 */
export function chunksOf(calls: RpcCall[]): Chunk[] {
  const chunks: Chunk[] = []
  let entries: string[] = []
  let bytes = 0
  let offset = 0
  const close = (): void => {
    if (entries.length === 0) return
    chunks.push({ offset, size: entries.length, body: `[${entries.join(',')}]` })
    offset += entries.length
    entries = []
    bytes = 0
  }
  calls.forEach((call, id) => {
    const entry = JSON.stringify({ jsonrpc: '2.0', id, method: call.method, params: call.params })
    if (entries.length >= CHUNK || (entries.length > 0 && bytes + entry.length > CHUNK_BYTES)) close()
    entries.push(entry)
    bytes += entry.length + 1
  })
  close()
  return chunks
}

async function batchAt(url: string, calls: RpcCall[]): Promise<Array<string | null>> {
  const results: Array<string | null> = new Array(calls.length).fill(null)
  await mapLimit(chunksOf(calls), CHUNKS_AT_ONCE, async ({ offset, size, body }) => {
    const raw = (await post(url, body)) as Array<{ id: number; result?: unknown; error?: RpcErrorBody }>
    if (!Array.isArray(raw)) throw new Error('malformed batch response')
    // Every entry refused for a rate limit is the endpoint saying no, not the
    // calls failing: let the next endpoint have a go.
    if (raw.length > 0 && raw.every((entry) => isEndpointError(entry?.error))) {
      const first = raw[0].error
      throw new Error(typeof first?.message === 'string' ? first.message : 'rate limited')
    }
    for (const entry of raw) {
      // A per-call error (e.g. a token that is not a contract here) is not
      // an endpoint failure: record null and carry on.
      if (typeof entry?.id === 'number' && entry.id >= offset && entry.id < offset + size) {
        results[entry.id] = !entry.error && typeof entry.result === 'string' ? entry.result : null
      }
    }
  })
  return results
}

/**
 * Run a batch of JSON-RPC calls against the first endpoint that answers.
 * Batching matters here: a 50-wallet portfolio across 5 chains and 8 tokens is
 * thousands of `balanceOf` reads, and one round trip per chain keeps it quick.
 * Balance reads go through `rpcReads` (multicall.ts), which folds them into
 * Multicall3 first.
 *
 * Endpoints are hedged: if the first hasn't answered in a couple of seconds,
 * the next is asked too, and whichever answers first wins. A slow public
 * endpoint costs seconds rather than a full timeout.
 */
export async function rpcBatch(chainId: number, calls: RpcCall[], settings: Settings): Promise<Array<string | null>> {
  if (calls.length === 0) return []
  const endpoints = endpointsFor(chainId, settings)
  if (endpoints.length === 0) throw new RpcUnavailableError(chainId, 'no endpoints configured')

  return new Promise((resolve, reject) => {
    let settled = false
    let failures = 0
    let lastError = 'no endpoints configured'
    const timers: Array<ReturnType<typeof setTimeout>> = []
    const finish = (): void => timers.forEach(clearTimeout)

    const tryAt = (index: number): void => {
      if (settled || index >= endpoints.length) return
      const url = endpoints[index]
      batchAt(url, calls).then(
        (results) => {
          markHealthy(url)
          if (settled) return
          settled = true
          finish()
          resolve(results)
        },
        (error) => {
          markFailed(url)
          lastError = error instanceof Error ? error.message : String(error)
          failures++
          if (settled) return
          if (failures >= endpoints.length) {
            settled = true
            finish()
            reject(new RpcUnavailableError(chainId, lastError))
          } else {
            // A failure moves straight on to the next endpoint not yet asked.
            tryAt(started++)
          }
        }
      )
    }

    let started = 1
    tryAt(0)
    for (let i = 1; i < endpoints.length; i++) {
      timers.push(
        setTimeout(() => {
          if (!settled && started <= i) tryAt(started++)
        }, HEDGE_AFTER_MS * i)
      )
    }
  })
}

const providers = new Map<string, JsonRpcProvider>()

/** A provider for signing and broadcasting. Cached per chain and endpoint. */
export function providerFor(chainId: number, settings: Settings): JsonRpcProvider {
  const url = endpointsFor(chainId, settings)[0]
  if (!url) throw new RpcUnavailableError(chainId, 'no endpoints configured')
  const cacheKey = `${chainId}|${url}`
  let provider = providers.get(cacheKey)
  if (!provider) {
    const chain = getChain(chainId)
    provider = new JsonRpcProvider(url, Network.from(chainId), {
      staticNetwork: Network.from(chainId),
      batchMaxCount: 20,
      pollingInterval: 8_000
    })
    provider.on('error', () => markFailed(url))
    void chain
    providers.set(cacheKey, provider)
  }
  return provider
}

export function disposeProviders(): void {
  for (const provider of providers.values()) provider.destroy()
  providers.clear()
}

/** Cheap reachability probe used by Settings → Networks. */
export async function probeChain(chainId: number, settings: Settings): Promise<{ ok: boolean; blockNumber?: number; latencyMs?: number; error?: string }> {
  const started = Date.now()
  const chain = getChain(chainId)
  if (chain.family !== 'evm') {
    try {
      // Imported here: the balance readers import this module.
      const { readHeight } = await import('./backends/balances.ts')
      const height = await readHeight(chain, settings)
      if (!Number.isFinite(height)) throw new Error('unexpected answer')
      return { ok: true, blockNumber: height, latencyMs: Date.now() - started }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  try {
    const [result] = await rpcBatch(chainId, [{ method: 'eth_blockNumber', params: [] }], settings)
    if (!result) throw new Error('empty response')
    return { ok: true, blockNumber: Number(BigInt(result)), latencyMs: Date.now() - started }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
