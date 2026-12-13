import { getAddress } from 'ethers'
// Named import, not default: under ESM the default export resolves to the CJS
// namespace object, whose `.init` is undefined. It typechecks either way and
// fails only at runtime, on the first connect.
import { SignClient } from '@walletconnect/sign-client'
import type { PendingConnection, WalletConnection } from '../../shared/types.ts'
import { CHAINS } from '../../shared/chains.ts'

type SignClientInstance = Awaited<ReturnType<typeof SignClient.init>>
type InitOptions = Parameters<typeof SignClient.init>[0]
type SessionNamespaces = Record<string, { chains?: string[]; accounts?: string[]; methods?: string[] }>

/**
 * WalletConnect, for phone wallets only.
 *
 * Everything else Goldfelty reaches directly. A phone is the one place that
 * cannot work without a relay, so this is the single third-party service in
 * the connection layer, and the UI labels it as such.
 *
 * Connection ids are the session topic, which survives restarts. Earlier
 * versions minted a fresh id on every launch, which left wallets pointing at
 * a connection that no longer existed.
 *
 * What can go wrong, and what happens:
 * - The app restarts: sessions are read back from the client's database.
 * - A session expires or the phone ends it: it is marked ended, requests
 *   waiting on it fail at once, and later ones say how to reconnect.
 * - The relay drops: the socket is reopened with backoff while any session
 *   is live.
 * - The phone never answers: pairing and requests time out with a message
 *   that says to check the phone.
 */

const METADATA = {
  name: 'Goldfelty',
  description: 'Portfolio manager for the wallets you already use',
  url: 'https://goldfelty.com',
  icons: ['https://goldfelty.com/icon.png']
}

/** The relay's own lifetime for a pairing proposal. */
const PAIRING_TTL_MS = 5 * 60_000
/** Requests the user approves on the phone. Matches the relay's request lifetime. */
const REQUEST_MS = 5 * 60_000
/** Requests that only read; the phone answers these without asking. */
const READ_MS = 60_000
const DISCONNECT_MS = 10_000
const EXPIRY_SWEEP_MS = 60_000
const RECONNECT_FIRST_MS = 1_000
const RECONNECT_MAX_MS = 60_000

/**
 * EVM only, and only the methods Goldfelty sends. Required is kept to the
 * minimum every EVM wallet has; the rest is optional, so a wallet that lacks
 * something still connects and Goldfelty works around what it can't do.
 */
export const WC_REQUIRED_METHODS = ['eth_sendTransaction', 'personal_sign'] as const
export const WC_OPTIONAL_METHODS = [...WC_REQUIRED_METHODS, 'wallet_getCapabilities', 'wallet_sendCalls', 'wallet_getCallsStatus'] as const
export const WC_EVENTS = ['chainChanged', 'accountsChanged'] as const
/** Methods that read without a prompt on the phone. */
const READ_METHODS = new Set(['wallet_getCapabilities', 'wallet_getCallsStatus'])
/** Phone wallets refuse a proposal with a very long chain list, so the networks asked for are capped. */
export const MAX_WC_CHAINS = 25
const REQUIRED_CHAIN = 1

/**
 * A project ID identifies this application to the relay, not the person using
 * it. It is a public client identifier compiled into every binary, so it lives
 * in source. MAIN_VITE_WALLETCONNECT_PROJECT_ID overrides it at build time and
 * Settings overrides it per install.
 */
const DEFAULT_PROJECT_ID = '45a3a9aee7eef2930bc09bfb38507bc8'

const BUILT_IN_PROJECT_ID: string = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.MAIN_VITE_WALLETCONNECT_PROJECT_ID ||
  process.env.GOLDFELTY_WALLETCONNECT_PROJECT_ID ||
  DEFAULT_PROJECT_ID
).trim()

export const wcConnectionId = (topic: string): string => `wc:${topic}`

export class WalletConnectError extends Error {
  readonly code: string | number
  constructor(message: string, code: string | number = 'WC_ERROR') {
    super(message)
    this.code = code
  }
}

interface Namespace {
  chains: string[]
  methods: string[]
  events: string[]
}

/**
 * The namespaces to propose for the networks the user has on. Ethereum is
 * the one required chain; the rest, EVM only and capped, are optional, in
 * Goldfelty's own order of networks so the common ones survive the cap.
 */
export function proposalNamespaces(chainIds: number[]): { requiredNamespaces: Record<'eip155', Namespace>; optionalNamespaces: Record<'eip155', Namespace> } {
  const wanted = new Set(chainIds)
  const evm = CHAINS.filter((c) => c.family === 'evm' && c.id > 0 && Number.isSafeInteger(c.id) && wanted.has(c.id)).map((c) => c.id)
  const ids = [REQUIRED_CHAIN, ...evm.filter((id) => id !== REQUIRED_CHAIN)].slice(0, MAX_WC_CHAINS)
  return {
    requiredNamespaces: {
      eip155: { chains: [`eip155:${REQUIRED_CHAIN}`], methods: [...WC_REQUIRED_METHODS], events: [...WC_EVENTS] }
    },
    optionalNamespaces: {
      eip155: { chains: ids.map((id) => `eip155:${id}`), methods: [...WC_OPTIONAL_METHODS], events: [...WC_EVENTS] }
    }
  }
}

export interface WalletConnectOptions {
  /** Creates the sign client. Replaceable in tests. */
  init?: (options: InitOptions) => Promise<SignClientInstance>
  pairingTimeoutMs?: number
  requestTimeoutMs?: number
  readTimeoutMs?: number
  reconnectMs?: { first: number; max: number }
  expirySweepMs?: number
  now?: () => number
}

type Ended = 'expired' | 'deleted'

interface InFlight {
  reject: (error: Error) => void
}

export class WalletConnectService {
  private client: SignClientInstance | null = null
  private initPromise: Promise<SignClientInstance> | null = null
  private override: string | null = null
  private readonly sessions = new Map<string, WalletConnection>()
  /** Session expiry, in ms since the epoch. */
  private readonly expiries = new Map<string, number>()
  /** Sessions that ended while the app was watching, and why. */
  private readonly ended = new Map<string, Ended>()
  private readonly inFlight = new Map<string, Set<InFlight>>()
  private readonly listeners = new Set<() => void>()

  private relayUp = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectDelay = 0
  private resumeTimer: ReturnType<typeof setTimeout> | null = null
  private resumeDelay = 0
  private sweepTimer: ReturnType<typeof setInterval> | null = null
  /** Only the newest pairing attempt reports failure; an older one ends quietly. */
  private attempt = 0
  private stopped = false

  private readonly storagePath: string
  private readonly init: (options: InitOptions) => Promise<SignClientInstance>
  private readonly pairingMs: number
  private readonly requestMs: number
  private readonly readMs: number
  private readonly reconnectMs: { first: number; max: number }
  private readonly sweepMs: number
  private readonly now: () => number

  constructor(storagePath: string, options: WalletConnectOptions = {}) {
    this.storagePath = storagePath
    this.init = options.init ?? ((o) => SignClient.init(o))
    this.pairingMs = options.pairingTimeoutMs ?? PAIRING_TTL_MS
    this.requestMs = options.requestTimeoutMs ?? REQUEST_MS
    this.readMs = options.readTimeoutMs ?? READ_MS
    this.reconnectMs = options.reconnectMs ?? { first: RECONNECT_FIRST_MS, max: RECONNECT_MAX_MS }
    this.sweepMs = options.expirySweepMs ?? EXPIRY_SWEEP_MS
    this.now = options.now ?? Date.now
  }

  setProjectId(projectId: string | null): void {
    const next = projectId?.trim() || null
    if (next === this.override) return
    this.override = next
    this.teardown()
  }

  private get projectId(): string | null {
    return this.override || BUILT_IN_PROJECT_ID || null
  }

  /** Whether the relay socket is up. Sessions stay valid while it is down. */
  get relayConnected(): boolean {
    return this.relayUp
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private changed(): void {
    for (const fn of this.listeners) fn()
  }

  /** Bring up the client and adopt sessions from a previous run. Retries with backoff while offline. */
  async resume(): Promise<void> {
    this.stopped = false
    if (!this.projectId) return
    if (this.resumeTimer) clearTimeout(this.resumeTimer)
    this.resumeTimer = null
    try {
      await this.ensureClient()
      this.resumeDelay = 0
    } catch {
      // Offline or relay unreachable. Sessions stay listed as inactive until it comes back.
      this.resumeDelay = nextDelay(this.resumeDelay, this.reconnectMs)
      this.resumeTimer = setTimeout(() => void this.resume(), this.resumeDelay)
      this.resumeTimer.unref?.()
    }
  }

  /** Stop timers and drop the client. Sessions persist in the database for next time. */
  shutdown(): void {
    this.stopped = true
    this.teardown()
  }

  private teardown(): void {
    const old = this.client
    this.client = null
    this.initPromise = null
    this.relayUp = false
    for (const timer of [this.reconnectTimer, this.resumeTimer]) if (timer) clearTimeout(timer)
    if (this.sweepTimer) clearInterval(this.sweepTimer)
    this.reconnectTimer = this.resumeTimer = this.sweepTimer = null
    this.reconnectDelay = this.resumeDelay = 0
    if (old) {
      try {
        void old.core.relayer.transportClose().catch(() => undefined)
      } catch {
        // already closed
      }
    }
  }

  private async ensureClient(): Promise<SignClientInstance> {
    if (!this.projectId) throw new WalletConnectError('WalletConnect has no project ID. Add one in Settings.', 'WC_NO_PROJECT')
    if (this.client) return this.client
    if (!this.initPromise) {
      const pending: Promise<SignClientInstance> = this.init({
        projectId: this.projectId,
        metadata: METADATA,
        telemetryEnabled: false,
        storageOptions: { database: `${this.storagePath}/walletconnect.db` }
      }).then(
        (client) => {
          if (this.initPromise !== pending) {
            // Replaced while starting (the project ID changed). Let this one go and use the new one.
            void client.core.relayer.transportClose().catch(() => undefined)
            if (this.stopped) throw new WalletConnectError('WalletConnect was stopped.', 'WC_STOPPED')
            return this.ensureClient()
          }
          this.client = client
          this.adopt(client)
          return client
        },
        (error: unknown) => {
          if (this.initPromise === pending) this.initPromise = null
          throw friendly(error)
        }
      )
      this.initPromise = pending
    }
    return this.initPromise
  }

  private adopt(client: SignClientInstance): void {
    const mine = (): boolean => this.client === client
    client.on('session_delete', ({ topic }) => mine() && this.end(topic, 'deleted'))
    client.on('session_expire', ({ topic }) => mine() && this.end(topic, 'expired'))
    client.on('session_update', ({ topic, params }) => {
      if (!mine()) return
      const existing = this.sessions.get(topic)
      if (!existing) return
      const { accounts, chainIds } = readNamespaces(params.namespaces)
      this.sessions.set(topic, { ...existing, accounts, chainIds })
      this.changed()
    })
    client.on('session_extend', ({ topic }) => {
      if (!mine()) return
      const expiry = readExpiry(client, topic)
      if (expiry) this.expiries.set(topic, expiry)
    })

    const relayer = client.core.relayer
    relayer.on('relayer_connect', () => {
      if (!mine()) return
      this.relayUp = true
      this.reconnectDelay = 0
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
      this.changed()
    })
    relayer.on('relayer_disconnect', () => {
      if (!mine()) return
      this.relayUp = false
      this.changed()
      this.scheduleReconnect(client)
    })
    this.relayUp = relayer.connected === true

    for (const session of client.session.getAll()) {
      if (session.expiry * 1000 <= this.now()) {
        // The client prunes these itself on start; an older database may still hold one.
        this.end(session.topic, 'expired', false)
        continue
      }
      this.record(session)
    }

    if (this.sweepTimer) clearInterval(this.sweepTimer)
    this.sweepTimer = setInterval(() => mine() && this.sweep(), this.sweepMs)
    this.sweepTimer.unref?.()
    this.changed()
  }

  /** The relay reopens itself once; after that, keep trying with backoff while a session needs it. */
  private scheduleReconnect(client: SignClientInstance): void {
    if (this.reconnectTimer || this.client !== client) return
    this.reconnectDelay = nextDelay(this.reconnectDelay, this.reconnectMs)
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null
      if (this.client !== client) return
      const relayer = client.core.relayer
      if (relayer.connected) {
        this.relayUp = true
        this.reconnectDelay = 0
        this.changed()
        return
      }
      if (!this.hasLiveSession()) return // reconnects on next use
      try {
        await relayer.transportOpen()
      } catch {
        // still down
      }
      if (this.client !== client) return
      if (relayer.connected) {
        this.relayUp = true
        this.reconnectDelay = 0
        this.changed()
      } else {
        this.scheduleReconnect(client)
      }
    }, this.reconnectDelay)
    this.reconnectTimer.unref?.()
  }

  private hasLiveSession(): boolean {
    for (const topic of this.sessions.keys()) if (this.isActive(topic)) return true
    return false
  }

  /** Mark sessions whose time is up, in case the client's own expiry event was missed (sleep, clock change). */
  private sweep(): void {
    for (const [topic, expiry] of this.expiries) if (expiry <= this.now() && !this.ended.has(topic)) this.end(topic, 'expired')
  }

  private record(session: {
    topic: string
    expiry?: number
    peer: { metadata: { name: string; icons: string[] } }
    namespaces: SessionNamespaces
  }): WalletConnection {
    const { accounts, chainIds } = readNamespaces(session.namespaces)
    const connection: WalletConnection = {
      id: wcConnectionId(session.topic),
      kind: 'walletconnect',
      family: 'evm',
      name: session.peer.metadata.name || 'Phone wallet',
      providerId: 'walletconnect',
      rdns: null,
      // The peer's icon is a remote URL; we don't load remote images, so none.
      icon: null,
      accounts,
      chainIds,
      connectedAt: this.now(),
      active: true,
      topic: session.topic
    }
    this.sessions.set(session.topic, connection)
    this.ended.delete(session.topic)
    if (session.expiry) this.expiries.set(session.topic, session.expiry * 1000)
    return connection
  }

  /** A session is over: say why to anything waiting on it, and to whatever asks later. */
  private end(topic: string, why: Ended, notify = true): void {
    const existing = this.sessions.get(topic)
    if (existing) this.sessions.set(topic, { ...existing, active: false })
    this.ended.set(topic, why)
    this.expiries.delete(topic)
    const waiting = this.inFlight.get(topic)
    if (waiting) {
      const error = this.endedError(topic)
      for (const w of waiting) w.reject(error)
      this.inFlight.delete(topic)
    }
    if (notify) this.changed()
  }

  private nameOf(topic: string): string {
    return this.sessions.get(topic)?.name ?? 'Your phone wallet'
  }

  private endedError(topic: string): WalletConnectError {
    const name = this.nameOf(topic)
    if (this.ended.get(topic) === 'expired') return new WalletConnectError(`The connection to ${name} has expired. Reconnect it in Settings.`, 'WC_EXPIRED')
    if (this.ended.get(topic) === 'deleted') return new WalletConnectError(`${name} ended the connection from your phone. Reconnect it in Settings.`, 'WC_DISCONNECTED')
    return new WalletConnectError('That phone wallet has disconnected. Reconnect it in Settings.', 'WC_DISCONNECTED')
  }

  isActive(topic: string): boolean {
    const session = this.sessions.get(topic)
    if (!session?.active || this.ended.has(topic)) return false
    const expiry = this.expiries.get(topic)
    return expiry === undefined || expiry > this.now()
  }

  async connect(chainIds: number[]): Promise<{ pending: PendingConnection; approved: Promise<WalletConnection> }> {
    const client = await this.ensureClient()
    let uri: string | undefined
    let approval: () => Promise<Parameters<WalletConnectService['record']>[0]>
    try {
      ;({ uri, approval } = await client.connect(proposalNamespaces(chainIds)))
    } catch (error) {
      throw friendly(error)
    }
    if (!uri) throw new WalletConnectError('WalletConnect did not return a pairing link. Try again.', 'WC_NO_URI')

    const attempt = ++this.attempt
    const approved = new Promise<WalletConnection>((resolve, reject) => {
      let settled = false
      const fail = (error: Error): void => {
        if (settled) return
        settled = true
        // A newer code replaced this one; its failure isn't news.
        if (attempt === this.attempt) reject(error)
      }
      const timer = setTimeout(
        () => fail(new WalletConnectError('Your phone didn’t approve the connection in time. Scan the new code to try again.', 'TIMEOUT')),
        this.pairingMs
      )
      timer.unref?.()
      approval().then(
        (session) => {
          clearTimeout(timer)
          if (settled) {
            // Approved after Goldfelty gave up and said so. Don't leave a session nobody can see.
            void client.disconnect({ topic: session.topic, reason: { code: 6000, message: 'Pairing timed out' } }).catch(() => undefined)
            return
          }
          settled = true
          const connection = this.record(session)
          this.changed()
          resolve(connection)
        },
        (error: unknown) => {
          clearTimeout(timer)
          fail(pairingError(error))
        }
      )
    })
    return { pending: { uri, expiresAt: this.now() + this.pairingMs }, approved }
  }

  async request(topic: string, chainId: number, method: string, params: unknown[]): Promise<unknown> {
    const client = await this.ensureClient()
    if (!this.isActive(topic)) {
      const expiry = this.expiries.get(topic)
      if (expiry !== undefined && expiry <= this.now()) this.end(topic, 'expired')
      throw this.endedError(topic)
    }
    const name = this.nameOf(topic)

    let namespaces: SessionNamespaces
    try {
      namespaces = client.session.get(topic).namespaces
    } catch {
      this.end(topic, 'deleted')
      throw this.endedError(topic)
    }
    const caip = `eip155:${chainId}`
    if (!sessionChains(namespaces).has(caip)) {
      const network = CHAINS.find((c) => c.id === chainId)?.name ?? `network ${chainId}`
      throw new WalletConnectError(`${name} didn’t connect ${network} to Goldfelty. Reconnect it and allow ${network} on your phone.`, 'CHAIN_MISMATCH')
    }
    if (!Object.values(namespaces).some((ns) => ns?.methods?.includes(method))) {
      throw new WalletConnectError(`${name} didn’t allow ${method} when it connected. Reconnect it to try again.`, 'UNSUPPORTED_METHOD')
    }

    const read = READ_METHODS.has(method)
    return new Promise((resolve, reject) => {
      let done = false
      const entry: InFlight = {
        reject: (error) => finish(() => reject(error))
      }
      const finish = (fn: () => void): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        const set = this.inFlight.get(topic)
        set?.delete(entry)
        if (set && !set.size) this.inFlight.delete(topic)
        fn()
      }
      const timer = setTimeout(() => {
        const message = read
          ? `${name} didn’t answer. Check your phone: the wallet app needs to be open.`
          : `${name} didn’t answer in time. Check your phone for the request, then try again.`
        entry.reject(new WalletConnectError(message, 'TIMEOUT'))
      }, read ? this.readMs : this.requestMs)
      timer.unref?.()

      let set = this.inFlight.get(topic)
      if (!set) this.inFlight.set(topic, (set = new Set()))
      set.add(entry)

      client.request({ topic, chainId: caip, request: { method, params } }).then(
        (result) => finish(() => resolve(result)),
        (error: unknown) => entry.reject(requestError(error, name, method))
      )
    })
  }

  async disconnect(topic: string): Promise<void> {
    const waiting = this.inFlight.get(topic)
    if (waiting) {
      const error = new WalletConnectError('You disconnected that phone wallet.', 'WC_DISCONNECTED')
      for (const w of waiting) w.reject(error)
      this.inFlight.delete(topic)
    }
    this.sessions.delete(topic)
    this.expiries.delete(topic)
    this.ended.delete(topic)
    if (this.client) {
      try {
        await withTimeout(this.client.disconnect({ topic, reason: { code: 6000, message: 'User disconnected' } }), DISCONNECT_MS)
      } catch {
        // Already gone on the wallet's side, or offline; the session lapses on its own.
      }
    }
    this.changed()
  }
}

function nextDelay(previous: number, { first, max }: { first: number; max: number }): number {
  return previous ? Math.min(previous * 2, max) : first
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    timer.unref?.()
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      }
    )
  })
}

function readExpiry(client: SignClientInstance, topic: string): number | null {
  try {
    const expiry = client.session.get(topic).expiry
    return expiry ? expiry * 1000 : null
  } catch {
    return null
  }
}

function errorParts(error: unknown): { message: string; code: number | string | undefined } {
  if (error && typeof error === 'object') {
    const e = error as { message?: unknown; code?: unknown }
    return { message: typeof e.message === 'string' ? e.message : String(error), code: typeof e.code === 'number' || typeof e.code === 'string' ? e.code : undefined }
  }
  return { message: String(error), code: undefined }
}

const OFFLINE = /no internet|offline|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket stalled|couldn.t establish socket|connection interrupted|websocket/i
const REJECTED_CODES = new Set([4001, 5000, 5001, 5002, 5003])
const UNSUPPORTED_CODES = new Set([5100, 5101, 5102, 5103, 5104])

/** Errors on the way to the relay, in words the connect sheet can show. */
function friendly(error: unknown): WalletConnectError {
  if (error instanceof WalletConnectError) return error
  const { message, code } = errorParts(error)
  if (OFFLINE.test(message)) return new WalletConnectError('Can’t reach the WalletConnect relay. Check your internet connection, then try again.', 'WC_OFFLINE')
  if (/project/i.test(message) && /invalid|not found|unauthori[sz]ed|forbidden|401|403/i.test(message)) {
    return new WalletConnectError('The WalletConnect relay refused the project ID. Check it in Settings.', 'WC_PROJECT')
  }
  return new WalletConnectError(`WalletConnect: ${message}`, code ?? 'WC_ERROR')
}

/** Why a pairing didn't become a session. */
function pairingError(error: unknown): WalletConnectError {
  if (error instanceof WalletConnectError) return error
  const { message, code } = errorParts(error)
  if ((typeof code === 'number' && REJECTED_CODES.has(code)) || /reject|denied|declined|cancel/i.test(message)) {
    return new WalletConnectError('You declined the connection on your phone. Nothing was connected.', 4001)
  }
  if (typeof code === 'number' && UNSUPPORTED_CODES.has(code)) {
    return new WalletConnectError('Your phone wallet doesn’t support the networks or actions Goldfelty asked for. Nothing was connected.', 'UNSUPPORTED')
  }
  if (/expired/i.test(message)) {
    return new WalletConnectError('Your phone didn’t approve the connection in time. Scan the new code to try again.', 'TIMEOUT')
  }
  return friendly(error)
}

/** Why a request to the phone failed. */
function requestError(error: unknown, name: string, method: string): WalletConnectError {
  if (error instanceof WalletConnectError) return error
  const { message, code } = errorParts(error)
  if ((typeof code === 'number' && REJECTED_CODES.has(code)) || /reject|denied|declined|cancel/i.test(message)) {
    const outcome = method === 'personal_sign' ? ' Nothing was signed.' : method === 'eth_sendTransaction' || method === 'wallet_sendCalls' ? ' Nothing was sent.' : ''
    return new WalletConnectError(`You declined it on your phone.${outcome}`, 4001)
  }
  if (/request expired/i.test(message)) {
    return new WalletConnectError(`${name} didn’t answer in time. Check your phone for the request, then try again.`, 'TIMEOUT')
  }
  if (OFFLINE.test(message)) return new WalletConnectError('Can’t reach the WalletConnect relay. Check your internet connection, then try again.', 'WC_OFFLINE')
  return new WalletConnectError(message || `${name} couldn’t do that.`, code ?? 'WALLET_ERROR')
}

/** Every chain a session covers, from its chain list and its accounts. */
function sessionChains(namespaces: SessionNamespaces): Set<string> {
  const chains = new Set<string>()
  for (const [key, ns] of Object.entries(namespaces ?? {})) {
    if (/^eip155:\d+$/.test(key)) chains.add(key)
    for (const c of ns?.chains ?? []) chains.add(c)
    for (const a of ns?.accounts ?? []) {
      const [space, ref] = a.split(':')
      if (space && ref) chains.add(`${space}:${ref}`)
    }
  }
  return chains
}

function readNamespaces(namespaces: SessionNamespaces): { accounts: string[]; chainIds: number[] } {
  const accounts = new Set<string>()
  const chainIds = new Set<number>()
  for (const ns of Object.values(namespaces ?? {})) {
    for (const entry of ns?.accounts ?? []) {
      const [space, chain, address] = entry.split(':')
      if (space !== 'eip155') continue
      try {
        accounts.add(getAddress(address))
        chainIds.add(Number(chain))
      } catch {
        // not an EVM address
      }
    }
  }
  return { accounts: [...accounts], chainIds: [...chainIds].filter(Number.isFinite) }
}
