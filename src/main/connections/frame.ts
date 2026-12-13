import WebSocket from 'ws'
import { getAddress, isAddress } from 'ethers'

/**
 * Frame, the desktop wallet, reached over the JSON-RPC socket it serves on
 * loopback. No browser and no relay involved: Goldfelty talks to Frame on
 * this machine, and Frame talks to the user's keys, including any Ledger,
 * Trezor or GridPlus device plugged into it.
 *
 * Frame identifies callers by Origin and asks the user to approve each new
 * one, so the socket presents goldfelty.com, which is who this is.
 *
 * Once Frame has been reached, the socket is kept: if Frame quits or
 * restarts, it is reopened with backoff, subscriptions are renewed, and the
 * current network and accounts are read again so nothing goes stale.
 */

export const FRAME_URL = 'ws://127.0.0.1:1248'
const ORIGIN = 'https://goldfelty.com'
const CONNECT_MS = 1_500
/** Requests the user approves in Frame. */
const REQUEST_MS = 3 * 60_000
/** Requests Frame answers without asking. */
const READ_MS = 10_000
const RECONNECT_FIRST_MS = 500
const RECONNECT_MAX_MS = 30_000

const READ_METHODS = new Set(['eth_chainId', 'eth_accounts', 'eth_subscribe', 'eth_unsubscribe', 'net_version', 'wallet_getCapabilities', 'wallet_getCallsStatus'])

export type FrameUnavailableReason = 'not-running' | 'not-frame' | 'not-answering'

export class FrameUnavailableError extends Error {
  code = 'FRAME_UNAVAILABLE'
  readonly reason: FrameUnavailableReason
  constructor(reason: FrameUnavailableReason = 'not-running', port = '1248') {
    super(
      reason === 'not-frame'
        ? `Something other than Frame is using Frame’s port (${port}). Quit it, open Frame, and try again.`
        : reason === 'not-answering'
          ? 'Frame isn’t answering. Restart Frame and try again.'
          : 'Frame isn’t running on this computer. Open Frame and try again.'
    )
    this.reason = reason
  }
}

export class FrameRequestError extends Error {
  readonly code: number | string
  constructor(message: string, code: number | string = 'FRAME_ERROR') {
    super(message)
    this.code = code
  }
}

export type FrameEvent = 'accountsChanged' | 'chainChanged' | 'closed' | 'connected'

export interface FrameOptions {
  connectMs?: number
  requestMs?: number
  readMs?: number
  reconnectMs?: { first: number; max: number }
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export class FrameConnector {
  private socket: WebSocket | null = null
  private opening: Promise<WebSocket> | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly subscriptions = new Map<string, 'accountsChanged' | 'chainChanged'>()
  private readonly listeners = new Set<(type: FrameEvent, data: unknown) => void>()

  /** Set once Frame has been reached; cleared by close(). While set, a lost socket is reopened. */
  private keepAlive = false
  /** Bumped by close(), so a socket still opening when it is called is dropped. */
  private generation = 0
  private reconnectTimer: NodeJS.Timeout | null = null
  private reconnectDelay = 0
  private lastChain: number | null = null
  private lastAccounts: string[] | null = null

  private readonly url: string
  private readonly connectMs: number
  private readonly requestMs: number
  private readonly readMs: number
  private readonly reconnectMs: { first: number; max: number }

  constructor(url = FRAME_URL, options: FrameOptions = {}) {
    this.url = url
    this.connectMs = options.connectMs ?? CONNECT_MS
    this.requestMs = options.requestMs ?? REQUEST_MS
    this.readMs = options.readMs ?? READ_MS
    this.reconnectMs = options.reconnectMs ?? { first: RECONNECT_FIRST_MS, max: RECONNECT_MAX_MS }
  }

  get active(): boolean {
    return this.socket?.readyState === WebSocket.OPEN
  }

  /** The network Frame last reported, if known. */
  get chainId(): number | null {
    return this.lastChain
  }

  /** The accounts Frame last reported to Goldfelty, if known. */
  get accounts(): string[] {
    return [...(this.lastAccounts ?? [])]
  }

  onEvent(fn: (type: FrameEvent, data: unknown) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(type: FrameEvent, data: unknown): void {
    for (const fn of this.listeners) {
      try {
        fn(type, data)
      } catch {
        // a listener's problem, not the socket's
      }
    }
  }

  /** Whether Frame is running. Opens the socket if it is. */
  async detect(): Promise<boolean> {
    try {
      await this.open()
      return true
    } catch {
      return false
    }
  }

  /** Open the socket now, or say why Frame can't be reached. */
  async connect(): Promise<void> {
    await this.open()
  }

  private port(): string {
    try {
      return new URL(this.url).port || '1248'
    } catch {
      return '1248'
    }
  }

  private open(): Promise<WebSocket> {
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve(this.socket)
    if (this.opening) return this.opening

    this.opening = new Promise<WebSocket>((resolve, reject) => {
      const generation = this.generation
      let socket: WebSocket
      try {
        socket = new WebSocket(this.url, { origin: ORIGIN, handshakeTimeout: this.connectMs })
      } catch {
        this.opening = null
        reject(new FrameUnavailableError('not-running'))
        return
      }
      const fail = (error: Error & { code?: string }): void => {
        if (generation === this.generation) this.opening = null
        socket.removeAllListeners()
        socket.on('error', () => undefined)
        socket.terminate()
        const text = `${error.code ?? ''} ${error.message}`
        const reason: FrameUnavailableReason = /Unexpected server response|Invalid WebSocket frame|Parse Error/i.test(text)
          ? 'not-frame'
          : /handshake has timed out|ETIMEDOUT/i.test(text)
            ? 'not-answering'
            : 'not-running'
        reject(new FrameUnavailableError(reason, this.port()))
      }
      socket.once('error', fail)
      socket.once('open', () => {
        if (generation !== this.generation) {
          fail(Object.assign(new Error('closed'), { code: 'CLOSED' }))
          return
        }
        socket.off('error', fail)
        socket.on('error', () => undefined)
        socket.on('message', (raw) => this.receive(raw.toString()))
        socket.on('close', () => this.closed(socket))
        this.socket = socket
        this.opening = null
        this.keepAlive = true
        this.reconnectDelay = 0
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
        this.reconnectTimer = null
        resolve(socket)
        this.emit('connected', null)
        void this.subscribe().then(() => this.refresh())
      })
    })
    return this.opening
  }

  private closed(socket: WebSocket): void {
    if (this.socket !== socket) return
    this.socket = null
    this.subscriptions.clear()
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(new FrameRequestError('Frame closed the connection.', 'FRAME_CLOSED'))
      this.pending.delete(id)
    }
    this.emit('closed', null)
    if (this.keepAlive) this.scheduleReconnect()
  }

  /** Frame quit or restarted: try again, waiting longer each time, until it's back or close() is called. */
  private scheduleReconnect(): void {
    if (this.reconnectTimer || !this.keepAlive) return
    this.reconnectDelay = this.reconnectDelay ? Math.min(this.reconnectDelay * 2, this.reconnectMs.max) : this.reconnectMs.first
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.keepAlive || this.active) return
      this.open().catch(() => this.scheduleReconnect())
    }, this.reconnectDelay)
    this.reconnectTimer.unref?.()
  }

  private receive(text: string): void {
    let msg: { id?: number; result?: unknown; error?: { message?: string; code?: number }; method?: string; params?: { subscription?: string; result?: unknown } }
    try {
      msg = JSON.parse(text)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return

    if (msg.method === 'eth_subscription' && msg.params?.subscription) {
      const type = this.subscriptions.get(msg.params.subscription)
      if (type === 'accountsChanged') this.setAccounts(msg.params.result)
      else if (type === 'chainChanged') this.setChain(msg.params.result)
      return
    }

    if (typeof msg.id !== 'number') return
    const p = this.pending.get(msg.id)
    if (!p) return
    this.pending.delete(msg.id)
    clearTimeout(p.timer)
    if (msg.error) p.reject(new FrameRequestError(msg.error.message ?? 'Frame declined.', msg.error.code ?? 'FRAME_ERROR'))
    else p.resolve(msg.result)
  }

  private setAccounts(value: unknown): void {
    if (!Array.isArray(value)) return
    const accounts = [...new Set(value.filter((a): a is string => typeof a === 'string' && isAddress(a)).map((a) => getAddress(a)))]
    const before = this.lastAccounts
    this.lastAccounts = accounts
    if (before && before.length === accounts.length && before.every((a, i) => a === accounts[i])) return
    this.emit('accountsChanged', accounts)
  }

  private setChain(value: unknown): void {
    const id = typeof value === 'number' ? value : typeof value === 'string' && /^(0x[0-9a-f]+|\d+)$/i.test(value) ? Number(value) : NaN
    if (!Number.isSafeInteger(id) || id <= 0 || id === this.lastChain) return
    this.lastChain = id
    this.emit('chainChanged', id)
  }

  private async subscribe(): Promise<void> {
    for (const type of ['accountsChanged', 'chainChanged'] as const) {
      if (!this.active) return // closed meanwhile; never reopen from here
      try {
        const id = await this.request('eth_subscribe', [type])
        if (typeof id === 'string') this.subscriptions.set(id, type)
      } catch {
        // Older Frame builds lack these; the app simply re-reads on refresh.
      }
    }
  }

  /** Read the network and accounts again, so a change made while the socket was down is noticed. */
  private async refresh(): Promise<void> {
    if (!this.active) return
    try {
      this.setChain(await this.request('eth_chainId'))
    } catch {
      // not answered; the next event or request will tell
    }
    if (!this.active) return
    try {
      // eth_accounts never prompts; before Goldfelty is approved it is empty, which says nothing.
      const accounts = await this.request('eth_accounts')
      if (Array.isArray(accounts) && accounts.length) this.setAccounts(accounts)
    } catch {
      // as above
    }
  }

  async request(method: string, params: unknown[] = [], timeoutMs?: number): Promise<unknown> {
    const socket = await this.open()
    if (socket.readyState !== WebSocket.OPEN) throw new FrameRequestError('Frame closed the connection.', 'FRAME_CLOSED')
    const read = READ_METHODS.has(method)
    const ms = timeoutMs ?? (read ? this.readMs : this.requestMs)
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(
          new FrameRequestError(
            read ? 'Frame didn’t respond. Check that it’s still open, then try again.' : 'Frame didn’t answer. Check Frame for a request waiting for you, then try again.',
            'TIMEOUT'
          )
        )
      }, ms)
      this.pending.set(id, { resolve, reject, timer })
      try {
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
      } catch {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new FrameRequestError('Frame closed the connection.', 'FRAME_CLOSED'))
      }
    })
  }

  /** Stop talking to Frame, and stop trying to reconnect. */
  close(): void {
    this.keepAlive = false
    this.generation++
    this.opening = null
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.reconnectDelay = 0
    const socket = this.socket
    this.socket = null
    if (socket) {
      this.subscriptions.clear()
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer)
        p.reject(new FrameRequestError('Frame closed the connection.', 'FRAME_CLOSED'))
        this.pending.delete(id)
      }
      socket.close()
    }
  }
}
