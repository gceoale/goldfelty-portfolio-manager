/**
 * The logic behind a wallet's page: what kind of wallet it is, whether it can
 * be reached and what to do if not, its balances by network, and which
 * networks it is read on. Kept free of React so it can be tested directly.
 */
import type { Balance, Chain, Wallet, WalletConnection } from '@shared/types.ts'

type ChainLike = Pick<Chain, 'id' | 'key' | 'name' | 'family' | 'explorer' | 'nativeSymbol' | 'testnet'>

/** The address's page on a chain's block explorer. */
export function addressExplorerUrl(chain: Pick<Chain, 'key' | 'family' | 'explorer'>, address: string): string {
  const base = chain.explorer.replace(/\/+$/, '')
  const a = encodeURIComponent(address)
  switch (chain.family) {
    case 'solana':
      return `${base}/account/${a}`
    case 'tron':
      return `${base}/#/address/${a}`
    case 'xrp':
      return `${base}/accounts/${a}`
    case 'utxo':
      return `${base}/address/${a}`
    case 'evm':
      // Subscan files EVM addresses under accounts; Etherscan, Blockscout and the rest under /address.
      return /^https:\/\/[^/]*subscan\.io\b/.test(base) ? `${base}/account/${a}` : `${base}/address/${a}`
  }
}

/** The explorer's host name, for link text: "etherscan.io". */
export function explorerHost(chain: Pick<Chain, 'explorer'>): string {
  try {
    return new URL(chain.explorer).hostname.replace(/^www\./, '')
  } catch {
    return 'block explorer'
  }
}

const DEVICE_NAMES = { ledger: 'Ledger', trezor: 'Trezor' } as const

/** What kind of wallet this is, in a few words. */
export function kindLabel(wallet: Pick<Wallet, 'kind' | 'providerName'>, connection?: Pick<WalletConnection, 'device'> | null): string {
  switch (wallet.kind) {
    case 'browser':
      return wallet.providerName ? `${wallet.providerName}, in your browser` : 'Browser wallet'
    case 'walletconnect':
      return wallet.providerName ? `${wallet.providerName}, on your phone` : 'Phone wallet'
    case 'frame':
      return 'Frame, on this computer'
    case 'hardware': {
      const device = connection?.device ? DEVICE_NAMES[connection.device] : (wallet.providerName ?? 'Hardware wallet')
      return `${device} over USB`
    }
    case 'readonly':
      return wallet.providerName ? `${wallet.providerName} address, tracked read-only` : 'Tracked address, read-only'
  }
}

export type ReachAction = 'open-connector' | 'connect' | null

export interface Reachability {
  /** `reachable`: can sign now. `away`: linked, not reachable this moment. `unlinked`: needs connecting again. */
  state: 'reachable' | 'away' | 'unlinked' | 'readonly'
  title: string
  /** What to do about it, when there is something to do. */
  hint: string | null
  action: ReachAction
  /** Whether the Send page is worth opening for this wallet now. */
  canSend: boolean
}

export function reachability(
  wallet: Pick<Wallet, 'kind' | 'providerName' | 'connectionId'>,
  connection?: Pick<WalletConnection, 'active' | 'device'> | null
): Reachability {
  const app = wallet.providerName ?? 'the wallet app'
  if (wallet.kind === 'readonly') {
    return {
      state: 'readonly',
      title: 'Read-only',
      hint: 'Nothing on this computer can sign for this address, so Goldfelty shows its balance and can’t send from it.',
      action: null,
      canSend: false
    }
  }
  if (!wallet.connectionId || !connection) {
    return {
      state: 'unlinked',
      title: 'Needs connecting again',
      hint: `Goldfelty is no longer linked to ${app}. Balances still update; connect it again to send.`,
      action: 'connect',
      canSend: false
    }
  }
  if (connection.active) {
    const via =
      wallet.kind === 'walletconnect'
        ? `Connected to ${app} on your phone`
        : wallet.kind === 'hardware'
          ? `${connection.device ? DEVICE_NAMES[connection.device] : app} is plugged in`
          : wallet.kind === 'frame'
            ? 'Frame is running'
            : `Reachable through ${app}`
    return { state: 'reachable', title: via, hint: null, action: null, canSend: true }
  }
  switch (wallet.kind) {
    case 'browser':
      return {
        state: 'away',
        title: 'Connector closed',
        hint: `Goldfelty reaches ${app} through a small connector window in your browser. It opens it again when you send, or you can open it now.`,
        action: 'open-connector',
        canSend: true
      }
    case 'frame':
      return {
        state: 'away',
        title: 'Frame isn’t running',
        hint: 'Open Frame on this computer to send. Balances update either way.',
        action: null,
        canSend: false
      }
    case 'hardware': {
      const device = connection.device ? DEVICE_NAMES[connection.device] : app
      return {
        state: 'away',
        title: `${device} not plugged in`,
        hint: `Plug in and unlock your ${device} to send. Balances update either way.`,
        action: null,
        canSend: false
      }
    }
    default:
      return {
        state: 'away',
        title: 'Phone not connected',
        hint: `The link to ${app} has ended or your phone is offline. Connect it again by scanning a new code.`,
        action: 'connect',
        canSend: false
      }
  }
}

export interface NetworkBalances<C extends ChainLike = ChainLike> {
  chain: C
  total: number
  balances: Balance[]
}

/** A wallet's balances grouped by network: largest network first, largest holding first within it. */
export function balancesByNetwork<C extends ChainLike>(balances: Balance[], chains: C[]): Array<NetworkBalances<C>> {
  const groups = new Map<number, NetworkBalances<C>>()
  for (const b of balances) {
    const chain = chains.find((c) => c.id === b.chainId)
    if (!chain) continue
    const group = groups.get(chain.id) ?? { chain, total: 0, balances: [] }
    group.total += b.value
    group.balances.push(b)
    groups.set(chain.id, group)
  }
  const list = [...groups.values()]
  for (const g of list) g.balances.sort((a, b) => b.value - a.value || b.amount - a.amount || a.symbol.localeCompare(b.symbol))
  return list.sort((a, b) => b.total - a.total || a.chain.name.localeCompare(b.chain.name))
}

/** Whether a network is read for this wallet: on for the wallet, and (for EVM) on in Settings too. */
export function isReadOn(wallet: Pick<Wallet, 'chainIds'>, chain: Pick<Chain, 'id' | 'family'>, enabledChains: number[]): boolean {
  return wallet.chainIds.includes(chain.id) && (chain.family !== 'evm' || enabledChains.includes(chain.id))
}

/**
 * The networks to list for a wallet. `on` are the ones read now, biggest
 * balance first and then by name. `more` are the other networks of the
 * wallet's kind (only EVM has any), matching `query`, main networks before
 * test networks.
 */
export function walletNetworks<C extends ChainLike>(
  wallet: Pick<Wallet, 'chainIds' | 'family'>,
  chains: C[],
  enabledChains: number[],
  totals: Map<number, number>,
  query = ''
): { on: C[]; more: C[] } {
  const family = wallet.family ?? 'evm'
  const own = chains.filter((c) => c.family === family)
  const on = own
    .filter((c) => isReadOn(wallet, c, enabledChains))
    .sort((a, b) => (totals.get(b.id) ?? 0) - (totals.get(a.id) ?? 0) || a.name.localeCompare(b.name))
  if (family !== 'evm') return { on, more: [] }
  const q = query.trim().toLowerCase()
  const more = own
    .filter((c) => !on.includes(c))
    .filter((c) => !q || c.name.toLowerCase().includes(q) || c.nativeSymbol.toLowerCase() === q || String(c.id) === q)
    .sort((a, b) => Number(a.testnet) - Number(b.testnet) || a.name.localeCompare(b.name))
  return { on, more }
}

/**
 * What to save when a network is switched on or off for one wallet.
 * Turning one on also turns it on in Settings if it was off there, since
 * Goldfelty only reads EVM networks that are on in both places. Turning one
 * off only touches this wallet. Returns null when the change isn't allowed:
 * a wallet keeps at least one network.
 */
export function networkChange(
  wallet: Pick<Wallet, 'chainIds'>,
  chain: Pick<Chain, 'id' | 'family'>,
  on: boolean,
  enabledChains: number[]
): { chainIds?: number[]; enabledChains?: number[] } | null {
  if (on) {
    const change: { chainIds?: number[]; enabledChains?: number[] } = {}
    if (!wallet.chainIds.includes(chain.id)) change.chainIds = [...wallet.chainIds, chain.id]
    if (chain.family === 'evm' && !enabledChains.includes(chain.id)) change.enabledChains = [...enabledChains, chain.id]
    return change.chainIds || change.enabledChains ? change : null
  }
  if (!wallet.chainIds.includes(chain.id)) return null
  const chainIds = wallet.chainIds.filter((id) => id !== chain.id)
  // Keep at least one network that is actually read.
  const stillRead = chainIds.some((id) => chain.family !== 'evm' || enabledChains.includes(id))
  if (!stillRead) return null
  return { chainIds }
}
