import { JsonRpcProvider, Network } from 'ethers'
import { getChain } from '../shared/chains.ts'
import type { Settings } from '../shared/types.ts'

interface RpcCall {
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
  const all = custom ? [custom, ...builtIn] : [...builtIn]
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

async function post(url: string, body: unknown): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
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

async function batchAt(url: string, calls: RpcCall[]): Promise<Array<string | null>> {
  const results: Array<string | null> = new Array(calls.length).fill(null)
  // Keep batches modest; public endpoints reject very large payloads.
  const CHUNK = 100
  for (let offset = 0; offset < calls.length; offset += CHUNK) {
    const slice = calls.slice(offset, offset + CHUNK)
    const payload = slice.map((call, i) => ({ jsonrpc: '2.0', id: offset + i, method: call.method, params: call.params }))
    const raw = (await post(url, payload)) as Array<{ id: number; result?: string; error?: unknown }>
    if (!Array.isArray(raw)) throw new Error('malformed batch response')
    for (const entry of raw) {
      // A per-call error (e.g. a token that is not a contract here) is not
      // an endpoint failure: record null and carry on.
      if (typeof entry?.id === 'number' && entry.id >= offset && entry.id < offset + slice.length) {
        results[entry.id] = entry.error ? null : (entry.result ?? null)
      }
    }
  }
  return results
}

/**
 * Run a batch of JSON-RPC calls against the first endpoint that answers.
 * Batching matters here: a 50-wallet portfolio across 5 chains and 8 tokens is
 * thousands of `balanceOf` reads, and one round trip per chain keeps it quick.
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
