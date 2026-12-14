import { getAddress, isAddress } from 'ethers'
import { BridgeClosedError, BrowserBridge, WalletRequestError } from './browserBridge.ts'
import { HARDWARE_NAMES, type HardwareAccount, type HardwareDevice, type HardwareSigner } from '../hardware/index.ts'
import { ledger } from '../hardware/ledger.ts'
import { trezor } from '../hardware/trezor.ts'
import { signAndBroadcast } from '../hardware/send.ts'
import { providerFor } from '../rpc.ts'
import { FrameConnector, FrameUnavailableError } from './frame.ts'
import { WalletConnectService, wcConnectionId } from './walletconnect.ts'
import { REGISTRY_BY_ID, FRAME_ID, providerIdFor } from '../../shared/walletRegistry.ts'
import { CHAIN_IDS, chainsOfFamily, getChain } from '../../shared/chains.ts'
import { validateFor } from '../addresses.ts'
import type { ChainFamily, ConnectStage, DetectedWallet, PendingConnection, Settings, WalletConnection } from '../../shared/types.ts'

/**
 * One interface over the three ways Goldfelty reaches a wallet.
 *
 * Callers ask for a connection by id and a request goes to the right place:
 * the browser bridge, Frame's socket, or the WalletConnect relay. Nothing
 * here holds a key. Every transaction and signature is approved in the
 * wallet's own interface.
 */

export type { ConnectStage }

export class NotInstalledError extends Error {
  code = 'NOT_INSTALLED'
  readonly homepage: string | null
  constructor(name: string, homepage: string | null) {
    super(`${name} isn’t installed in that browser.`)
    this.homepage = homepage
  }
}

export class ChainMismatchError extends Error {
  code = 'CHAIN_MISMATCH'
  constructor(wallet: string, chain: string) {
    super(`${wallet} is on a different network and didn’t switch to ${chain}. Nothing was sent.`)
  }
}

export interface ConnectionStore {
  /** For hardware wallets, which broadcast through Goldfelty's own RPC endpoints. */
  readonly settings?: Settings
  readonly connections: WalletConnection[]
  connection(id: string): WalletConnection | undefined
  upsertConnection(connection: WalletConnection): void
  removeConnection(id: string): void
}

export const browserConnectionId = (rdns: string): string => `browser:${rdns}`
export const FRAME_CONNECTION_ID = 'frame'

const FAMILY_ORDER: ChainFamily[] = ['evm', 'utxo', 'solana', 'tron', 'xrp']
const FAMILY_LABEL: Record<ChainFamily, string> = { evm: 'Ethereum', utxo: 'Bitcoin', solana: 'Solana', tron: 'Tron', xrp: 'XRP' }

export class ConnectionManager {
  readonly bridge = new BrowserBridge()
  readonly frame: FrameConnector
  readonly walletConnect: WalletConnectService
  private store: ConnectionStore | null = null
  private readonly listeners = new Set<() => void>()
  private readonly batchSupport = new Map<string, { ok: boolean; at: number }>()
  /** Ledger and Trezor, used directly over USB. Replaceable in tests. */
  hardware: Record<HardwareDevice, HardwareSigner> = { ledger, trezor }
  private readonly plugged: Record<HardwareDevice, boolean> = { ledger: false, trezor: false }
  private presenceTimer: ReturnType<typeof setInterval> | null = null

  readonly openUrl: (url: string) => Promise<void>

  constructor(dataDir: string, openUrl: (url: string) => Promise<void>, frame?: FrameConnector) {
    this.openUrl = openUrl
    this.frame = frame ?? new FrameConnector()
    this.walletConnect = new WalletConnectService(dataDir)
    this.bridge.onChange(() => this.changed())
    this.walletConnect.onChange(() => this.changed())
    this.frame.onEvent((type, data) => {
      if (type === 'accountsChanged') this.updateAccounts(FRAME_CONNECTION_ID, data)
      this.changed()
    })
    this.bridge.onWalletEvent((event) => {
      if (event.type === 'accountsChanged') this.updateAccounts(browserConnectionId(event.rdns), event.data)
      this.changed()
    })
  }

  /** The store is only available while unlocked. */
  attach(store: ConnectionStore | null): void {
    this.store = store
    this.watchHardware()
    this.changed()
  }

  /** Notice a Ledger or Trezor being plugged in or out, for the devices the user has connected. */
  private watchHardware(): void {
    if (this.presenceTimer) clearInterval(this.presenceTimer)
    this.presenceTimer = null
    if (!this.store) return
    const check = async (): Promise<void> => {
      const used = new Set((this.store?.connections ?? []).filter((c) => c.kind === 'hardware' && c.device).map((c) => c.device!))
      let moved = false
      for (const device of used) {
        const now = await this.hardware[device].present().catch(() => false)
        if (now !== this.plugged[device]) {
          this.plugged[device] = now
          moved = true
        }
      }
      if (moved) this.changed()
    }
    void check()
    this.presenceTimer = setInterval(() => void check(), 4_000)
    this.presenceTimer.unref?.()
  }

  /** Addresses on a plugged-in device, for the user to choose from. */
  async hardwareAccounts(device: HardwareDevice, start: number, count: number): Promise<HardwareAccount[]> {
    const list = await this.hardware[device].accounts(start, count)
    this.plugged[device] = true
    return list.map((a) => ({ address: getAddress(a.address), path: a.path, label: a.label }))
  }

  /** Connect the chosen accounts of a device. Accounts added later join the same connection. */
  connectHardware(device: HardwareDevice, accounts: HardwareAccount[], chainIds: number[]): WalletConnection {
    const id = `hardware:${device}`
    const before = this.store?.connection(id)
    const paths = { ...(before?.paths ?? {}) }
    for (const a of accounts) paths[getAddress(a.address)] = a.path
    const connection: WalletConnection = {
      id,
      kind: 'hardware',
      device,
      name: HARDWARE_NAMES[device],
      providerId: device,
      rdns: null,
      family: 'evm',
      icon: null,
      accounts: Object.keys(paths),
      paths,
      chainIds,
      connectedAt: Date.now(),
      active: true,
      topic: null
    }
    this.store?.upsertConnection(connection)
    this.plugged[device] = true
    this.changed()
    return connection
  }

  private hardwareOf(connectionId: string, address: string): { signer: HardwareSigner; path: string } {
    const connection = this.get(connectionId)
    const path = connection.paths?.[getAddress(address)]
    if (connection.kind !== 'hardware' || !connection.device || !path) throw new WalletRequestError('That account isn’t on a connected hardware wallet.', 'NO_CONNECTION')
    return { signer: this.hardware[connection.device], path }
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private changed(): void {
    for (const fn of this.listeners) fn()
  }

  isActive(connection: WalletConnection): boolean {
    switch (connection.kind) {
      case 'browser':
        return !!connection.rdns && this.bridge.hasProvider(connection.rdns)
      case 'frame':
        return this.frame.active
      case 'walletconnect':
        return !!connection.topic && this.walletConnect.isActive(connection.topic)
      case 'hardware':
        return !!connection.device && this.plugged[connection.device]
    }
  }

  list(): WalletConnection[] {
    return (this.store?.connections ?? []).map((c) => ({ ...c, active: this.isActive(c) }))
  }

  detected(): DetectedWallet[] {
    return this.bridge.detected()
  }

  private updateAccounts(connectionId: string, data: unknown): void {
    const existing = this.store?.connection(connectionId)
    if (!existing || !Array.isArray(data)) return
    const accounts = data.filter((a): a is string => typeof a === 'string' && isAddress(a)).map((a) => getAddress(a))
    if (accounts.length) this.store?.upsertConnection({ ...existing, accounts })
  }

  /** A fresh one-time bridge link, starting the bridge if needed. */
  async bridgeLink(): Promise<string> {
    await this.bridge.start()
    return this.bridge.issueLink()!
  }

  /**
   * Connect a browser wallet. If no Goldfelty tab is open yet, opens one in
   * the default browser and waits for the wallet to announce itself there.
   *
   * A wallet that does several chains (Phantom: Ethereum and Solana; OKX:
   * Ethereum, Bitcoin, Solana and Tron) announces once per chain family, and
   * each is connected in turn, as its own connection. The user can decline
   * any of them; the call fails only if none connects.
   */
  async connectBrowser(providerId: string, progress: (stage: ConnectStage) => void): Promise<WalletConnection[]> {
    await this.bridge.start()
    const entry = REGISTRY_BY_ID.get(providerId)
    const name = entry?.name ?? this.detected().find((d) => d.providerId === providerId)?.name ?? 'your wallet'

    // Anything already announced under this id wins, whatever its rdns.
    let found = this.detected().find((d) => d.providerId === providerId)
    if (!found) {
      const rdns = entry?.rdns ?? [providerId]
      this.bridge.setWanted({ rdns, name, homepage: entry?.homepage ?? null })
      try {
        if (this.bridge.status().pages === 0) {
          progress({ stage: 'opening-browser', wallet: name })
          await this.openUrl(this.bridge.issueLink()!)
        }
        progress({ stage: 'waiting-for-tab', wallet: name })
        const result = await this.waitForMatch(providerId, rdns, 5 * 60_000)
        if (result === 'missing') throw new NotInstalledError(name, entry?.homepage ?? null)
        if (!result) throw new WalletRequestError('Your browser didn’t open the Goldfelty connector in time. Try again.', 'TIMEOUT')
        found = result
        // Its other chains are found by later scans of the page; give them a moment.
        await new Promise((resolve) => setTimeout(resolve, 1_500))
      } finally {
        this.bridge.setWanted(null)
      }
    }

    const all = this.detected().filter((d) => d.providerId === found!.providerId)
    if (!all.some((d) => d.rdns === found!.rdns)) all.push(found)
    all.sort((a, b) => FAMILY_ORDER.indexOf(a.family) - FAMILY_ORDER.indexOf(b.family))

    const connected: WalletConnection[] = []
    let firstError: unknown = null
    for (const wallet of all) {
      try {
        progress({ stage: 'approve-in-wallet', wallet: wallet.family === 'evm' ? wallet.name : `${wallet.name} (${FAMILY_LABEL[wallet.family]})` })
        const connection = await this.connectOne(wallet)
        this.store?.upsertConnection(connection)
        connected.push(connection)
      } catch (error) {
        firstError ??= error
      }
    }
    if (!connected.length) throw firstError ?? new WalletRequestError(`${name} didn’t share any accounts.`, 'NO_ACCOUNTS')
    return connected
  }

  /** Ask one announced wallet for its accounts on its own chain family. */
  private async connectOne(found: DetectedWallet): Promise<WalletConnection> {
    const base = {
      id: browserConnectionId(found.rdns),
      kind: 'browser' as const,
      family: found.family,
      name: found.name,
      providerId: found.providerId,
      rdns: found.rdns,
      icon: found.icon,
      connectedAt: Date.now(),
      active: true,
      topic: null
    }
    let connection: WalletConnection
    if (found.family === 'evm') {
      const accounts = await this.bridge.request(found.rdns, found.name, 'eth_requestAccounts', [])
      const chainHex = await this.bridge.request(found.rdns, found.name, 'eth_chainId', []).catch(() => null)
      connection = { ...base, accounts: normaliseAccounts(accounts), chainIds: chainHex ? [Number(chainHex)] : [] }
    } else if (found.family === 'utxo') {
      const raw = await this.bridge.request(found.rdns, found.name, 'gf_connect', [])
      const accounts: string[] = []
      const publicKeys: Record<string, string> = {}
      for (const item of Array.isArray(raw) ? raw.slice(0, 20) : []) {
        const a = item as { address?: unknown; publicKey?: unknown }
        if (typeof a.address !== 'string') continue
        let address: string
        try {
          address = validateFor('utxo', 'bitcoin', a.address)
        } catch {
          continue // a testnet or other-chain address
        }
        accounts.push(address)
        if (typeof a.publicKey === 'string' && /^(02|03)[0-9a-f]{64}$|^[0-9a-f]{64}$/i.test(a.publicKey)) publicKeys[address] = a.publicKey.toLowerCase()
      }
      connection = { ...base, accounts: [...new Set(accounts)], chainIds: [CHAIN_IDS.bitcoin], publicKeys }
    } else {
      const raw = await this.bridge.request(found.rdns, found.name, 'gf_connect', [])
      const chain = chainsOfFamily(found.family)[0]
      const accounts: string[] = []
      for (const a of Array.isArray(raw) ? raw.slice(0, 20) : []) {
        if (typeof a !== 'string') continue
        try {
          accounts.push(validateFor(found.family, chain.key, a))
        } catch {
          // not an address on this chain
        }
      }
      connection = { ...base, accounts: [...new Set(accounts)], chainIds: [chain.id] }
    }
    if (!connection.accounts.length) throw new WalletRequestError(`${found.name} didn’t share any accounts.`, 'NO_ACCOUNTS')
    return connection
  }

  /** Wait for a tab to announce the wallet, by registry id or rdns. */
  private async waitForMatch(providerId: string, rdns: string[], timeoutMs: number): Promise<DetectedWallet | 'missing' | null> {
    const direct = await this.bridge.waitForProvider(rdns, timeoutMs)
    if (direct && direct !== 'missing') return direct
    // The registry rdns may be stale; a name match still counts.
    const byName = this.detected().find((d) => providerIdFor(d.rdns, d.name) === providerId)
    return byName ?? direct
  }

  async detectFrame(): Promise<boolean> {
    return this.frame.detect()
  }

  async connectFrame(progress: (stage: ConnectStage) => void): Promise<WalletConnection> {
    if (!(await this.frame.detect())) throw new FrameUnavailableError()
    progress({ stage: 'approve-in-wallet', wallet: 'Frame' })
    const accounts = normaliseAccounts(await this.frame.request('eth_requestAccounts'))
    const chainHex = await this.frame.request('eth_chainId').catch(() => null)
    if (!accounts.length) throw new WalletRequestError('Frame didn’t share any accounts.', 'NO_ACCOUNTS')
    const connection: WalletConnection = {
      id: FRAME_CONNECTION_ID,
      kind: 'frame',
      family: 'evm',
      name: 'Frame',
      providerId: FRAME_ID,
      rdns: null,
      icon: null,
      accounts,
      chainIds: chainHex ? [Number(chainHex)] : [],
      connectedAt: Date.now(),
      active: true,
      topic: null
    }
    this.store?.upsertConnection(connection)
    return connection
  }

  async connectWalletConnect(chainIds: number[]): Promise<{ pending: PendingConnection; approved: Promise<WalletConnection> }> {
    const { pending, approved } = await this.walletConnect.connect(chainIds)
    return {
      pending,
      approved: approved.then((connection) => {
        this.store?.upsertConnection(connection)
        return connection
      })
    }
  }

  private get(id: string): WalletConnection {
    const connection = this.store?.connection(id)
    if (!connection) throw new WalletRequestError('That wallet is no longer connected.', 'NO_CONNECTION')
    return connection
  }

  /**
   * A raw EIP-1193 request, sent to wherever this connection lives. For a
   * browser wallet whose Goldfelty tab was closed, the tab is opened again
   * and the request waits for the wallet to load there, unless `reopen` is
   * false (for reads that shouldn't open a browser on their own).
   */
  async request(connectionId: string, method: string, params: unknown[], chainId?: number, reopen = true): Promise<unknown> {
    const connection = this.get(connectionId)
    switch (connection.kind) {
      case 'browser':
        try {
          return await this.bridge.request(connection.rdns!, connection.name, method, params)
        } catch (error) {
          if (!(error instanceof BridgeClosedError) || !reopen) throw error
          await this.reopenTab(connection.rdns!, connection.name)
          return this.bridge.request(connection.rdns!, connection.name, method, params)
        }
      case 'frame':
        return this.frame.request(method, params)
      case 'walletconnect':
        return this.walletConnect.request(connection.topic!, chainId ?? connection.chainIds[0] ?? 1, method, params)
      case 'hardware':
        throw new WalletRequestError(`${connection.name} signs through Goldfelty directly; it doesn’t take ${method}.`, 4200)
    }
  }

  /**
   * Make sure the wallet is on `chainId` before anything is sent.
   *
   * Browser wallets and Frame send on whatever network they are currently
   * on. Skipping this would broadcast a Base transfer on mainnet, to a token
   * address that means something else there. After switching, the network is
   * read back, and nothing proceeds unless it matches.
   */
  async ensureChain(connectionId: string, chainId: number): Promise<void> {
    const connection = this.get(connectionId)
    if (connection.kind === 'walletconnect' || connection.kind === 'hardware') return // chain travels with each transaction
    const chain = getChain(chainId)
    const hex = `0x${chainId.toString(16)}`
    const current = Number(await this.request(connectionId, 'eth_chainId', []))
    if (current === chainId) return

    try {
      await this.request(connectionId, 'wallet_switchEthereumChain', [{ chainId: hex }])
    } catch (error) {
      const code = (error as { code?: number | string }).code
      if (code === 4902 || code === '4902' || /unrecognized|not added|unknown chain/i.test(String((error as Error).message))) {
        await this.request(connectionId, 'wallet_addEthereumChain', [
          {
            chainId: hex,
            chainName: chain.name,
            nativeCurrency: { name: chain.nativeName, symbol: chain.nativeSymbol, decimals: chain.decimals },
            rpcUrls: chain.rpcUrls,
            blockExplorerUrls: [chain.explorer]
          }
        ])
      } else {
        throw error
      }
    }

    const after = Number(await this.request(connectionId, 'eth_chainId', []))
    if (after !== chainId) throw new ChainMismatchError(connection.name, chain.name)
  }

  async sendTransaction(
    connectionId: string,
    chainId: number,
    tx: { from: string; to: string; value?: string; data?: string }
  ): Promise<string> {
    if (this.get(connectionId).kind === 'hardware') {
      const { signer, path } = this.hardwareOf(connectionId, tx.from)
      if (!this.store?.settings) throw new WalletRequestError('Goldfelty is locked.', 'LOCKED')
      return signAndBroadcast(signer, path, providerFor(chainId, this.store.settings), chainId, tx)
    }
    await this.ensureChain(connectionId, chainId)
    // chainId rides along as well: wallets that check it refuse a mismatch
    // outright, which is a second line of defence behind ensureChain.
    const hash = await this.request(connectionId, 'eth_sendTransaction', [{ ...tx, chainId: `0x${chainId.toString(16)}` }], chainId)
    if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
      throw new WalletRequestError('The wallet returned something that isn’t a transaction hash.', 'BAD_HASH')
    }
    return hash
  }

  private reopening: Promise<void> | null = null

  /** Open a Goldfelty tab again (once, however many requests need it) and wait for `rdns` to load there. */
  private async reopenTab(rdns: string, name: string): Promise<void> {
    await this.bridge.start()
    if (this.bridge.status().pages === 0) {
      this.reopening ??= this.openUrl(this.bridge.issueLink()!).finally(() => {
        setTimeout(() => (this.reopening = null), 5_000).unref?.()
      })
      await this.reopening
    }
    const found = await this.bridge.waitForProvider([rdns], 90_000)
    if (!found || found === 'missing') throw new BridgeClosedError(name)
  }

  /** Whether the wallet can put several calls in one atomic approval on `chainId` (EIP-5792). Cached briefly. */
  async canBatch(connectionId: string, chainId: number, from: string): Promise<boolean> {
    if (this.get(connectionId).kind === 'hardware') return false
    const key = `${connectionId}|${chainId}|${from.toLowerCase()}`
    const hit = this.batchSupport.get(key)
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.ok
    const hex = `0x${chainId.toString(16)}`
    let ok = false
    try {
      // No prompt: getCapabilities only reads. Bounded so a slow wallet can't stall a quote.
      const caps = (await Promise.race([
        this.request(connectionId, 'wallet_getCapabilities', [from, [hex]], chainId, false),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5_000).unref?.())
      ])) as Record<string, { atomic?: { status?: string }; atomicBatch?: { supported?: boolean } }> | null
      const entry = caps?.[hex] ?? caps?.[String(chainId)]
      ok = entry?.atomic?.status === 'supported' || entry?.atomic?.status === 'ready' || entry?.atomicBatch?.supported === true
    } catch {
      ok = false
    }
    this.batchSupport.set(key, { ok, at: Date.now() })
    return ok
  }

  /**
   * Send several calls as one atomic batch (EIP-5792), approved once in the
   * wallet. Resolves with the transaction hash once the wallet reports it.
   */
  async sendCalls(
    connectionId: string,
    chainId: number,
    from: string,
    calls: Array<{ to: string; value?: string; data?: string }>
  ): Promise<string> {
    await this.ensureChain(connectionId, chainId)
    const hex = `0x${chainId.toString(16)}`
    const sent = await this.request(
      connectionId,
      'wallet_sendCalls',
      [{ version: '2.0.0', chainId: hex, from, atomicRequired: true, calls: calls.map((c) => ({ to: c.to, value: c.value ?? '0x0', data: c.data ?? '0x' })) }],
      chainId
    )
    const id = typeof sent === 'string' ? sent : (sent as { id?: unknown } | null)?.id
    if (typeof id !== 'string' || !id) throw new WalletRequestError('The wallet didn’t return an id for the batch.', 'BAD_BATCH')

    const deadline = Date.now() + 10 * 60_000
    while (Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 2_000).unref?.())
      type CallsStatus = { status?: number | string; receipts?: Array<{ transactionHash?: string; status?: string }> }
      let status: CallsStatus | null
      try {
        status = (await this.request(connectionId, 'wallet_getCallsStatus', [id], chainId)) as CallsStatus | null
      } catch {
        continue
      }
      const code = typeof status?.status === 'number' ? status.status : status?.status === 'CONFIRMED' ? 200 : 100
      if (code >= 400) throw new WalletRequestError('The wallet reported that the transfer failed. Nothing was sent.', 'BATCH_FAILED')
      const hash = status?.receipts?.find((r) => typeof r.transactionHash === 'string')?.transactionHash
      if (hash && /^0x[0-9a-fA-F]{64}$/.test(hash)) return hash
    }
    throw new WalletRequestError('The wallet accepted the transfer but hasn’t reported its transaction yet. Check its activity list.', 'BATCH_PENDING')
  }

  /** personal_sign over UTF-8 text, sent hex-encoded so every wallet agrees on the bytes. */
  async signMessage(connectionId: string, address: string, message: string): Promise<string> {
    const hex = `0x${Buffer.from(message, 'utf8').toString('hex')}`
    if (this.get(connectionId).kind === 'hardware') {
      const { signer, path } = this.hardwareOf(connectionId, address)
      return signer.signMessage(path, hex)
    }
    const signature = await this.request(connectionId, 'personal_sign', [hex, address])
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
      throw new WalletRequestError('The wallet returned something that isn’t a signature.', 'BAD_SIGNATURE')
    }
    return signature
  }

  private browserOf(connectionId: string, family: ChainFamily): WalletConnection {
    const connection = this.get(connectionId)
    if (connection.kind !== 'browser' || connection.family !== family || !connection.rdns) {
      throw new WalletRequestError('That wallet can’t sign on this chain.', 'WRONG_FAMILY')
    }
    return connection
  }

  /** Ask a Bitcoin wallet to sign the given inputs of a PSBT. Returns the PSBT it gives back, as hex or base64. */
  async signPsbt(connectionId: string, psbtHex: string, inputs: number[], address: string): Promise<string> {
    const c = this.browserOf(connectionId, 'utxo')
    const signed = await this.bridge.request(c.rdns!, c.name, 'gf_signPsbt', [psbtHex, inputs, address])
    if (typeof signed !== 'string' || signed.length > 400_000) throw new WalletRequestError('The wallet returned something that isn’t a PSBT.', 'BAD_PSBT')
    return signed
  }

  /** Ask a Solana wallet to sign a serialized transaction. Returns the signed transaction, base64. */
  async signSolana(connectionId: string, address: string, txBase64: string): Promise<string> {
    const c = this.browserOf(connectionId, 'solana')
    const signed = await this.bridge.request(c.rdns!, c.name, 'gf_signSolana', [txBase64, address])
    if (typeof signed !== 'string' || signed.length > 8_000) throw new WalletRequestError('The wallet returned something that isn’t a transaction.', 'BAD_TX')
    return signed
  }

  /** Ask a Tron wallet to sign a transaction built by TronGrid. Returns the transaction with its signature. */
  async signTron(connectionId: string, tx: unknown): Promise<unknown> {
    const c = this.browserOf(connectionId, 'tron')
    return this.bridge.request(c.rdns!, c.name, 'gf_signTron', [tx])
  }

  async disconnect(connectionId: string): Promise<void> {
    const connection = this.store?.connection(connectionId)
    if (connection?.kind === 'walletconnect' && connection.topic) await this.walletConnect.disconnect(connection.topic)
    this.store?.removeConnection(connectionId)
    this.changed()
  }

  async shutdown(): Promise<void> {
    if (this.presenceTimer) clearInterval(this.presenceTimer)
    this.frame.close()
    await this.bridge.stop()
  }
}

export { wcConnectionId }

function normaliseAccounts(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((a): a is string => typeof a === 'string' && isAddress(a)).map((a) => getAddress(a)))]
}
