import type { Store } from './store.ts'
import { rpcReads } from './multicall.ts'
import { tokensOnChain } from './portfolio.ts'
import { erc20Interface } from './erc20.ts'
import { CHAINS } from '../shared/chains.ts'
import type { Wallet } from '../shared/types.ts'

/**
 * Finding which of the 100+ EVM networks a wallet actually uses.
 *
 * Reading every network on every refresh would be slow and unkind to public
 * endpoints, so a refresh only reads the networks that are turned on. This
 * scan asks every network once, per address, for three cheap things: the
 * native balance, the transaction count, and the balance of each token the
 * app knows there. Any sign of use turns that network on for that wallet.
 */

export interface DiscoveryResult {
  /** Networks newly turned on, by chain id, with the wallets found there. */
  found: Array<{ chainId: number; walletIds: string[] }>
  scanned: number
  /** Networks that didn't answer; they're tried again on the next scan. */
  unreachable: number[]
}

/** How many networks are asked at once. */
const PARALLEL = 10
/** Scan again after this long, to catch networks a wallet has started using since. */
export const DISCOVERY_EVERY_MS = 24 * 3600_000

let running: Promise<DiscoveryResult> | null = null

export function discoveryRunning(): boolean {
  return running !== null
}

function used(raw: string | null | undefined): boolean {
  if (!raw || raw === '0x') return false
  try {
    return BigInt(raw.length > 66 ? `0x${raw.slice(2, 66)}` : raw) > 0n
  } catch {
    return false
  }
}

async function scanChain(chainId: number, wallets: Wallet[], store: Store): Promise<string[] | null> {
  const tokens = tokensOnChain(chainId).filter((t) => t.address)
  // Balances fold into Multicall3 where the network has it; the transaction
  // counts ride along in the same batch.
  const calls = wallets.flatMap((w) => [
    { method: 'eth_getBalance', params: [w.address, 'latest'] },
    { method: 'eth_getTransactionCount', params: [w.address, 'latest'] },
    ...tokens.map((t) => ({
      method: 'eth_call',
      params: [{ to: t.address, data: erc20Interface.encodeFunctionData('balanceOf', [w.address]) }, 'latest']
    }))
  ])
  let results: Array<string | null>
  try {
    results = await rpcReads(chainId, calls, store.settings)
  } catch {
    return null
  }
  const per = 2 + tokens.length
  return wallets.filter((_, i) => results.slice(i * per, (i + 1) * per).some(used)).map((w) => w.id)
}

/**
 * Scan every EVM network for the given wallets (all EVM wallets by default),
 * and turn on the networks where they have funds or history. Only one scan
 * runs at a time; a second call joins the first.
 */
export function discoverChains(store: Store, onlyWallets?: string[]): Promise<DiscoveryResult> {
  if (running) return running
  running = (async (): Promise<DiscoveryResult> => {
    const wallets = store
      .activeWallets()
      .filter((w) => (w.family ?? 'evm') === 'evm' && (!onlyWallets || onlyWallets.includes(w.id)))
    const chains = CHAINS.filter((c) => c.family === 'evm' && !c.testnet)
    const result: DiscoveryResult = { found: [], scanned: 0, unreachable: [] }
    if (wallets.length === 0) return result

    const queue = [...chains]
    const hits = new Map<number, string[]>()
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        for (let chain = queue.shift(); chain; chain = queue.shift()) {
          const ids = await scanChain(chain.id, wallets, store)
          if (!store.isOpen) return
          result.scanned++
          if (ids === null) result.unreachable.push(chain.id)
          else if (ids.length) hits.set(chain.id, ids)
        }
      })
    )
    if (!store.isOpen) return result

    // Turn the networks on, app-wide and for each wallet found there.
    const enabled = new Set(store.settings.enabledChains)
    for (const [chainId, ids] of hits) {
      let added = false
      for (const id of ids) {
        const wallet = store.wallet(id)
        if (wallet && !wallet.chainIds.includes(chainId)) {
          store.updateWallet(id, { chainIds: [...wallet.chainIds, chainId] })
          added = true
        }
      }
      if (!enabled.has(chainId)) {
        enabled.add(chainId)
        added = true
      }
      if (added) result.found.push({ chainId, walletIds: ids })
    }
    if (result.found.length) store.updateSettings({ enabledChains: [...enabled] })
    if (!onlyWallets) store.markDiscovered(Date.now())
    return result
  })().finally(() => {
    running = null
  })
  return running
}
