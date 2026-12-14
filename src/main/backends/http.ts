import { endpointsFor } from '../rpc.ts'
import { getChain } from '../../shared/chains.ts'
import type { Settings } from '../../shared/types.ts'

/**
 * HTTP for the chains that aren't EVM.
 *
 * Each chain has several public API endpoints (a custom one from Settings
 * comes first). A request tries them in turn and falls through on an error,
 * a timeout or a busy answer. The endpoint that last answered is tried first
 * for a few minutes, so one slow or broken endpoint isn't asked every time.
 *
 * Public APIs rate-limit. A 429 or 503 rests that endpoint for as long as its
 * Retry-After asks (within limits) and moves on to the next. When every
 * endpoint is busy, the request waits, with exponential backoff and jitter,
 * and tries again a bounded number of times before giving up.
 */

export class BackendError extends Error {
  code = 'BACKEND_UNAVAILABLE'
}

/** The endpoint answered, and the answer is a definite no (bad request, unknown account). */
export class BackendRefusal extends Error {
  readonly status: number
  readonly body: string
  constructor(status: number, body: string) {
    super(`Request refused (${status}).`)
    this.status = status
    this.body = body
  }
}

/** The endpoint is busy or behind: worth asking another, or the same one later. */
export class BackendBusy extends BackendError {
  /** How long the endpoint asked us to wait, when it said. */
  readonly retryAfterMs: number | null
  constructor(message: string, retryAfterMs: number | null = null) {
    super(message)
    this.retryAfterMs = retryAfterMs
  }
}

/**
 * More public endpoints with the same API as the chain's built-in ones,
 * tried after them. Only added when the built-in endpoints are in use.
 */
const FALLBACKS: Record<number, string[]> = {
  [-195]: ['https://tron-rpc.publicnode.com'],
  [-144]: ['https://s2.ripple.com:51234']
}

/** Larger than any balance, UTXO list or transaction a wallet here would need. */
const MAX_BYTES = 4_000_000

const timing = {
  /** One endpoint, one request. */
  timeoutMs: 12_000,
  /** First backoff step; doubles each round. */
  baseDelayMs: 500,
  /** The longest a request waits between rounds, whatever Retry-After says. */
  maxWaitMs: 8_000,
  /** The longest an endpoint is rested after a rate limit. */
  maxRestMs: 5 * 60_000,
  /** An endpoint that failed outright sits out this long. */
  cooldownMs: 60_000,
  /** How long the last endpoint that answered stays first in line. */
  lastGoodMs: 5 * 60_000,
  /** Passes over the endpoints before giving up, when they were busy rather than broken. */
  rounds: 3
}

/** For tests: shorter waits. Returns the previous values. */
export function setHttpTimingForTests(changes: Partial<typeof timing>): typeof timing {
  const before = { ...timing }
  Object.assign(timing, changes)
  return before
}

/** Endpoint -> time it may be asked again, after a rate limit. Respected. */
const resting = new Map<string, number>()
/** Endpoint -> time it may be asked again, after failing. Skipped while others are available. */
const cooling = new Map<string, number>()
/** Chain -> the endpoint that last answered, and when. */
const lastGood = new Map<number, { base: string; at: number }>()

/** Forget which endpoints are resting or preferred. For tests. */
export function resetEndpointMemory(): void {
  resting.clear()
  cooling.clear()
  lastGood.clear()
}

const testEndpoints = new Map<number, string[]>()

/** For tests: more local endpoints after the custom one, so rotation can be tried without the public APIs. */
export function setTestEndpoints(chainId: number, urls: string[] | null): void {
  if (urls) testEndpoints.set(chainId, urls)
  else testEndpoints.delete(chainId)
}

/** The endpoints for a chain, in the order to try them. */
export function backendEndpoints(chainId: number, settings: Settings, now = Date.now()): string[] {
  const custom = settings.customRpc?.[chainId]
  // Built-in endpoints can be switched off (tests do, so nothing reaches the public APIs).
  const builtInsOn = endpointsFor(chainId, { ...settings, customRpc: {} }).length > 0
  const list: string[] = []
  const add = (url: string | undefined): void => {
    const u = url?.trim()
    if (u && !list.includes(u)) list.push(u)
  }
  add(custom)
  if (builtInsOn) {
    for (const url of getChain(chainId).rpcUrls) add(url)
    for (const url of FALLBACKS[chainId] ?? []) add(url)
  }
  for (const url of testEndpoints.get(chainId) ?? []) add(url)
  const good = lastGood.get(chainId)
  if (good && now - good.at < timing.lastGoodMs && list.includes(good.base)) {
    list.splice(list.indexOf(good.base), 1)
    list.unshift(good.base)
  }
  return list
}

/** Seconds or an HTTP date, as milliseconds from now; null if absent or unreadable. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null
  const text = value.trim()
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000)
  const at = Date.parse(text)
  return Number.isFinite(at) ? Math.max(0, at - now) : null
}

/** Exponential backoff with jitter: somewhere between half and all of base * 2^round. */
export function backoffMs(round: number, base = timing.baseDelayMs, max = timing.maxWaitMs): number {
  const full = Math.min(max, base * 2 ** round)
  return Math.round(full / 2 + Math.random() * (full / 2))
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** TronGrid answers a rate limit with a 403 and words to that effect. */
const RATE_WORDS = /rate|frequen|too many|limit exceeded|suspended/i

async function once(url: string, init: RequestInit): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timing.timeoutMs)
  try {
    let res: Response
    let text: string
    try {
      res = await fetch(url, { ...init, redirect: 'error', signal: controller.signal })
      text = await res.text()
    } catch (error) {
      throw new BackendError(controller.signal.aborted ? 'timed out' : (error as Error).message)
    }
    if (text.length > MAX_BYTES) throw new BackendError('Response too large.')
    if (res.status === 429 || res.status === 503 || (res.status === 403 && RATE_WORDS.test(text))) {
      throw new BackendBusy(`${res.status} busy`, parseRetryAfter(res.headers.get('retry-after')))
    }
    if (res.status === 502 || res.status === 504) throw new BackendBusy(`${res.status} ${res.statusText}`)
    if (res.status >= 400 && res.status < 500) throw new BackendRefusal(res.status, text.slice(0, 500))
    if (!res.ok) throw new BackendError(`${res.status} ${res.statusText}`)
    return text
  } finally {
    clearTimeout(timer)
  }
}

export interface RequestOptions {
  /**
   * Look at an answer before accepting it. Throw BackendBusy (or BackendError)
   * to try the next endpoint; BackendRefusal to stop; return to accept.
   */
  check?: (text: string) => void
}

/**
 * Try each endpoint for `chainId` until one answers. A refusal (4xx, or one
 * `check` raises) is returned to the caller, not retried elsewhere.
 */
export async function request(chainId: number, settings: Settings, path: string, init: RequestInit = {}, options: RequestOptions = {}): Promise<string> {
  const all = backendEndpoints(chainId, settings)
  if (all.length === 0) throw new BackendError('No endpoint answered: no endpoints')
  const free = (base: string, at: number): boolean => (resting.get(base) ?? 0) <= at
  let last = 'no endpoints'
  for (let round = 0; round < timing.rounds; round++) {
    let now = Date.now()
    if (!all.some((base) => free(base, now))) {
      // Every endpoint asked us to wait. Do, if it's soon; otherwise give up now rather than hammer.
      const soonest = Math.min(...all.map((base) => resting.get(base) ?? now)) - now
      if (soonest > timing.maxWaitMs) {
        last = 'rate limited'
        break
      }
      await sleep(Math.max(0, soonest))
      now = Date.now()
    }
    const unrested = all.filter((base) => free(base, now))
    const healthy = unrested.filter((base) => (cooling.get(base) ?? 0) <= now)
    // If every endpoint failed recently, try them anyway: a blip shouldn't stop everything for a minute.
    const ready = healthy.length > 0 ? healthy : unrested.length > 0 ? unrested : all
    let busy = false
    for (const base of ready) {
      const url = base.replace(/\/$/, '') + path
      try {
        const text = await once(url, init)
        options.check?.(text)
        resting.delete(base)
        cooling.delete(base)
        lastGood.set(chainId, { base, at: Date.now() })
        return text
      } catch (error) {
        if (error instanceof BackendRefusal) {
          cooling.delete(base)
          throw error
        }
        last = (error as Error).message
        if (error instanceof BackendBusy) {
          busy = true
          const wait = error.retryAfterMs ?? backoffMs(round)
          resting.set(base, Date.now() + Math.min(Math.max(wait, 0), timing.maxRestMs))
        } else {
          cooling.set(base, Date.now() + timing.cooldownMs)
        }
        if (lastGood.get(chainId)?.base === base) lastGood.delete(chainId)
      }
    }
    // Broken endpoints were each given their chance; only busy ones are worth waiting for.
    if (!busy || round === timing.rounds - 1) break
    const until = all.map((base) => resting.get(base) ?? 0).filter((t) => t > Date.now())
    const soonest = until.length > 0 ? Math.min(...until) - Date.now() : 0
    if (soonest > timing.maxWaitMs) {
      last = 'rate limited'
      break
    }
    await sleep(Math.min(timing.maxWaitMs, Math.max(soonest, backoffMs(round))))
  }
  throw new BackendError(`No endpoint answered: ${last}`)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new BackendError('The answer wasn’t JSON.')
  }
}

/** Accept only JSON; anything else (an error page, a captive portal) moves on to the next endpoint. */
const jsonCheck = (extra?: (body: unknown) => void) => (text: string) => {
  const body = parseJson(text)
  extra?.(body)
}

export async function getJson<T>(chainId: number, settings: Settings, path: string): Promise<T> {
  return JSON.parse(await request(chainId, settings, path, { headers: { accept: 'application/json' } }, { check: jsonCheck() })) as T
}

export async function postJson<T>(chainId: number, settings: Settings, path: string, body: unknown, check?: (body: unknown) => void): Promise<T> {
  return JSON.parse(
    await request(
      chainId,
      settings,
      path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body)
      },
      { check: jsonCheck(check) }
    )
  ) as T
}

/** Solana error codes that mean "this node, not your request": try another. */
const SOLANA_BUSY_CODES = new Set([-32005, -32004, -32014, -32016, 429])

let rpcId = 1
/** A JSON-RPC 2.0 call (Solana). */
export async function jsonRpc<T>(chainId: number, settings: Settings, method: string, params: unknown[]): Promise<T> {
  type Answer = { result?: T; error?: { message?: string; code?: number } }
  const body = await postJson<Answer>(chainId, settings, '', { jsonrpc: '2.0', id: rpcId++, method, params }, (b) => {
    const error = (b as Answer)?.error
    if (error && (SOLANA_BUSY_CODES.has(Number(error.code)) || RATE_WORDS.test(String(error.message ?? '')))) {
      throw new BackendBusy(String(error.message ?? 'node busy'))
    }
  })
  if (body.error) throw new BackendRefusal(400, body.error.message ?? 'RPC error')
  return body.result as T
}

/** XRPL errors that mean the server, not the request, is the problem. */
const XRPL_BUSY = new Set(['tooBusy', 'noNetwork', 'noCurrent', 'noClosed', 'slowDown', 'amendmentBlocked', 'failedToForward'])

/** An XRPL JSON-RPC call. Returns `result`, which may carry an `error` such as actNotFound for the caller to read. */
export async function xrplCall<T extends object>(chainId: number, settings: Settings, method: string, params: Record<string, unknown>): Promise<T & { error?: string; status?: string }> {
  type Answer = { result?: T & { error?: string; status?: string } }
  const body = await postJson<Answer>(chainId, settings, '', { method, params: [params] }, (b) => {
    const error = (b as Answer)?.result?.error
    if (error && XRPL_BUSY.has(error)) throw new BackendBusy(`XRPL ${error}`)
  })
  if (!body?.result || typeof body.result !== 'object') throw new BackendError('Unexpected answer from the XRP Ledger.')
  return body.result
}
