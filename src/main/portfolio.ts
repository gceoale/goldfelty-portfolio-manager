import { formatUnits } from 'ethers'
import type { Store } from './store.ts'
import { fetchPrices } from './prices.ts'
import { rpcReads } from './multicall.ts'
import { mapLimit } from './limit.ts'
import { erc20Interface } from './erc20.ts'
import { CHAIN_BY_ID, TOKENS, TOKEN_BY_KEY, getChain } from '../shared/chains.ts'
import { readBalances } from './backends/balances.ts'
import type {
  AssetHolding,
  Balance,
  HistoryRange,
  Portfolio,
  PortfolioSnapshot,
  Settings,
  TokenDef,
  Wallet
} from '../shared/types.ts'

const RANGE_MS: Record<HistoryRange, number> = {
  '24h': 24 * 3600_000,
  '7d': 7 * 24 * 3600_000,
  '30d': 30 * 24 * 3600_000,
  '1y': 365 * 24 * 3600_000,
  all: Number.POSITIVE_INFINITY
}

/** Networks read at once during a refresh. Each has its own endpoints, so this mostly bounds sockets and memory. */
const EVM_NETWORKS_AT_ONCE = 12
/** Reads at once against one non-EVM network's API, which is shared and rate-limited. */
const READS_PER_API_AT_ONCE = 4

/** Every known token, indexed by network, natives first. */
const TOKENS_BY_CHAIN: ReadonlyMap<number, readonly TokenDef[]> = (() => {
  const map = new Map<number, TokenDef[]>()
  for (const token of TOKENS) {
    const list = map.get(token.chainId)
    if (list) list.push(token)
    else map.set(token.chainId, [token])
  }
  return map
})()

/** The tokens the app knows on one network. */
export function tokensOnChain(chainId: number): readonly TokenDef[] {
  return TOKENS_BY_CHAIN.get(chainId) ?? []
}

/** Which tokens a wallet should be scanned for on a given chain. */
function tokensForWallet(wallet: Wallet, chainId: number): TokenDef[] {
  const all = tokensOnChain(chainId)
  if (wallet.enabledTokens.length === 0) return [...all]
  const enabled = new Set(wallet.enabledTokens)
  return all.filter((token) => token.address === null || enabled.has(token.key))
}

function decodeBalance(raw: string | null, token: TokenDef): bigint | null {
  if (!raw || raw === '0x') return null
  try {
    if (token.address === null) return BigInt(raw)
    const [value] = erc20Interface.decodeFunctionResult('balanceOf', raw)
    return BigInt(value as bigint)
  } catch {
    return null
  }
}

/** What one wallet holds on one network, as read just now. */
interface WalletRead {
  wallet: Wallet
  chainId: number
  tokens: TokenDef[]
  /** Base units by token key; a token missing here didn't answer. Null when the network didn't answer at all. */
  values: Map<string, bigint> | null
}

/** Every EVM wallet on one network, in as few calls as the network allows. */
async function readEvmChain(chainId: number, wallets: Wallet[], settings: Settings): Promise<WalletRead[]> {
  const plans = wallets.map((wallet) => ({ wallet, tokens: tokensForWallet(wallet, chainId) }))
  const calls = plans.flatMap(({ wallet, tokens }) =>
    tokens.map((token) =>
      token.address === null
        ? { method: 'eth_getBalance', params: [wallet.address, 'latest'] }
        : {
            method: 'eth_call',
            params: [{ to: token.address, data: erc20Interface.encodeFunctionData('balanceOf', [wallet.address]) }, 'latest']
          }
    )
  )
  let results: Array<string | null>
  try {
    results = await rpcReads(chainId, calls, settings)
  } catch {
    return plans.map(({ wallet, tokens }) => ({ wallet, chainId, tokens, values: null }))
  }
  let at = 0
  return plans.map(({ wallet, tokens }) => {
    const values = new Map<string, bigint>()
    for (const token of tokens) {
      const decoded = decodeBalance(results[at++] ?? null, token)
      if (decoded !== null) values.set(token.key, decoded)
    }
    return { wallet, chainId, tokens, values }
  })
}

/** Non-EVM wallets: one request per wallet and network, through each network's own API. */
async function readOtherChains(wallets: Wallet[], settings: Settings): Promise<WalletRead[]> {
  const byChain = new Map<number, Wallet[]>()
  for (const wallet of wallets) {
    for (const chainId of wallet.chainIds) {
      const chain = CHAIN_BY_ID.get(chainId)
      if (!chain || chain.family === 'evm') continue
      const list = byChain.get(chainId)
      if (list) list.push(wallet)
      else byChain.set(chainId, [wallet])
    }
  }
  const perChain = await Promise.all(
    [...byChain].map(([chainId, onChain]) =>
      mapLimit(onChain, READS_PER_API_AT_ONCE, async (wallet): Promise<WalletRead> => {
        const tokens = tokensForWallet(wallet, chainId)
        try {
          return { wallet, chainId, tokens, values: await readBalances(getChain(chainId), wallet.address, tokens, settings) }
        } catch {
          return { wallet, chainId, tokens, values: null }
        }
      })
    )
  )
  return perChain.flat()
}

/** One refresh's figures, before they're cut to a history range. */
interface Reading {
  balances: Balance[]
  holdings: AssetHolding[]
  total: number
  at: number
  degraded: boolean
}

/** The refresh under way per store, and what it was started for. */
const inflight = new WeakMap<Store, { key: string; reading: Promise<Reading> }>()

/** What a refresh depends on: the same wallets and settings give the same reading. */
function readingKey(store: Store): string {
  return JSON.stringify([store.activeWallets(), store.settings])
}

/**
 * Read every balance for every connected wallet, across every enabled chain,
 * and fold it into a portfolio. Networks are read in parallel, a bounded number
 * at a time, and one that fails degrades to cached figures instead of failing
 * the whole refresh.
 *
 * A call made while a refresh for the same wallets and settings is under way
 * (a range switch, a timer firing during a manual refresh) shares it rather
 * than reading every network again.
 *
 * `degraded` means a figure may be out of date: a cached non-zero balance
 * stands in for one that didn't answer, a wallet's network has never answered,
 * or a held token's price came from cache. A network that fails where the
 * wallet is known to hold nothing doesn't count.
 */
export async function loadPortfolio(store: Store, range: HistoryRange = '24h'): Promise<Portfolio> {
  const key = readingKey(store)
  let current = inflight.get(store)
  if (!current || current.key !== key) {
    const reading: Promise<Reading> = readPortfolio(store).finally(() => {
      if (inflight.get(store)?.reading === reading) inflight.delete(store)
    })
    current = { key, reading }
    inflight.set(store, current)
  }
  const { balances, holdings, total, at, degraded } = await current.reading

  const history = store.history
  const { change, changePct } = computeChange(history, total, range)
  return {
    total,
    change,
    changePct,
    holdings,
    balances,
    history: sliceHistory(history, range),
    updatedAt: at,
    degraded
  }
}

async function readPortfolio(store: Store): Promise<Reading> {
  const settings = store.settings
  const wallets = store.activeWallets()
  const chainIds = settings.enabledChains.filter((id) => CHAIN_BY_ID.get(id)?.family === 'evm')
  const evmWallets = wallets.filter((w) => (w.family ?? 'evm') === 'evm')

  const balances: Balance[] = []
  // EVM wallets with every EVM network turned off: their zero isn't real.
  let degraded = evmWallets.length > 0 && chainIds.length === 0

  // EVM networks and the other chains' APIs are separate hosts: read both at once.
  const [evmReads, otherReads] = await Promise.all([
    mapLimit(chainIds, EVM_NETWORKS_AT_ONCE, (chainId) => {
      const relevant = evmWallets.filter((w) => w.chainIds.includes(chainId))
      return relevant.length ? readEvmChain(chainId, relevant, settings) : Promise.resolve([])
    }),
    readOtherChains(wallets.filter((w) => (w.family ?? 'evm') !== 'evm'), settings)
  ])

  for (const read of [...evmReads.flat(), ...otherReads]) {
    let known = false
    for (const token of read.tokens) {
      const fresh = read.values?.get(token.key)
      const cached = store.cachedBalance(read.wallet.id, token.key)
      if (cached) known = true
      let raw: string
      let stale: boolean
      if (fresh !== undefined) {
        raw = fresh.toString()
        stale = false
        store.cacheBalance(read.wallet.id, token.key, raw)
      } else {
        raw = cached?.raw ?? '0'
        stale = true
      }
      if (raw === '0') continue
      // An old non-zero figure standing in for one that didn't answer.
      if (stale) degraded = true
      balances.push({
        walletId: read.wallet.id,
        tokenKey: token.key,
        chainId: token.chainId,
        symbol: token.symbol,
        raw,
        amount: Number(formatUnits(raw, token.decimals)),
        value: 0,
        stale
      })
    }
    // A network that has never answered for this wallet: it may hold anything.
    if (read.values === null && !known) degraded = true
  }

  const priceIds = [...new Set(balances.map((b) => TOKEN_BY_KEY.get(b.tokenKey)?.priceId).filter((id): id is string => !!id))]
  const prices = await fetchPrices(priceIds, settings, store)
  if (priceIds.some((id) => prices[id]?.stale)) degraded = true

  const holdings = rollUp(balances, wallets, prices)
  const byWallet = new Map(wallets.map((w) => [w.id, 0]))
  for (const balance of balances) {
    const token = TOKEN_BY_KEY.get(balance.tokenKey)
    const price = token?.priceId ? (prices[token.priceId]?.price ?? 0) : 0
    balance.value = balance.amount * price
    byWallet.set(balance.walletId, (byWallet.get(balance.walletId) ?? 0) + balance.value)
  }

  const total = holdings.reduce((sum, h) => sum + h.value, 0)
  const snapshot: PortfolioSnapshot = { at: Date.now(), total, byWallet: Object.fromEntries(byWallet) }
  // A degraded refresh would poison the growth chart with a fake dip.
  if (!degraded) store.pushSnapshot(snapshot)

  return { balances, holdings, total, at: snapshot.at, degraded }
}

/**
 * The portfolio as last seen: cached balances and prices, no network at all.
 * Shown the moment the app unlocks, while the real refresh runs.
 */
export function loadCachedPortfolio(store: Store, range: HistoryRange = '24h'): Portfolio {
  const settings = store.settings
  const currency = settings.currency.toLowerCase()
  const wallets = store.activeWallets()
  const enabled = new Set(settings.enabledChains)
  const balances: Balance[] = []
  for (const wallet of wallets) {
    for (const chainId of wallet.chainIds) {
      const chain = CHAIN_BY_ID.get(chainId)
      if (!chain || (chain.family === 'evm' && !enabled.has(chainId))) continue
      for (const token of tokensForWallet(wallet, chainId)) {
        const raw = store.cachedBalance(wallet.id, token.key)?.raw
        if (!raw || raw === '0') continue
        balances.push({
          walletId: wallet.id,
          tokenKey: token.key,
          chainId,
          symbol: token.symbol,
          raw,
          amount: Number(formatUnits(raw, token.decimals)),
          value: 0,
          stale: true
        })
      }
    }
  }
  const cachedPrices = store.cachedPrices()
  const prices: Record<string, { price: number; change24h: number }> = {}
  for (const b of balances) {
    const id = TOKEN_BY_KEY.get(b.tokenKey)?.priceId
    const hit = id ? cachedPrices[`${currency}:${id}`] : undefined
    if (id && hit) prices[id] = { price: hit.price, change24h: hit.change24h }
  }
  const holdings = rollUp(balances, wallets, prices)
  for (const balance of balances) {
    const id = TOKEN_BY_KEY.get(balance.tokenKey)?.priceId
    balance.value = balance.amount * (id ? (prices[id]?.price ?? 0) : 0)
  }
  const total = holdings.reduce((sum, h) => sum + h.value, 0)
  const history = store.history
  const { change, changePct } = computeChange(history, total, range)
  return {
    total,
    change,
    changePct,
    holdings,
    balances,
    history: sliceHistory(history, range),
    updatedAt: history.at(-1)?.at ?? 0,
    degraded: true,
    cached: true
  }
}

function rollUp(
  balances: Balance[],
  wallets: Wallet[],
  prices: Record<string, { price: number; change24h: number }>
): AssetHolding[] {
  const bySymbol = new Map<string, AssetHolding>()
  const walletById = new Map(wallets.map((w) => [w.id, w]))

  for (const balance of balances) {
    const token = TOKEN_BY_KEY.get(balance.tokenKey)
    const wallet = walletById.get(balance.walletId)
    if (!token || !wallet) continue
    const quote = token.priceId ? prices[token.priceId] : undefined
    const price = quote?.price ?? 0
    const value = balance.amount * price

    let holding = bySymbol.get(token.symbol)
    if (!holding) {
      holding = {
        symbol: token.symbol,
        name: token.name,
        color: token.color,
        amount: 0,
        value: 0,
        priceId: token.priceId,
        price,
        change24h: quote?.change24h ?? 0,
        sources: []
      }
      bySymbol.set(token.symbol, holding)
    }
    holding.amount += balance.amount
    holding.value += value
    holding.price = price || holding.price
    holding.sources.push({
      walletId: wallet.id,
      walletLabel: wallet.label,
      walletColor: wallet.color,
      chainId: token.chainId,
      chainName: getChain(token.chainId).name,
      tokenKey: token.key,
      address: wallet.address,
      amount: balance.amount,
      value
    })
  }

  return [...bySymbol.values()]
    .map((h) => ({ ...h, sources: h.sources.sort((a, b) => b.amount - a.amount) }))
    .sort((a, b) => b.value - a.value || b.amount - a.amount)
}

export function computeChange(
  history: PortfolioSnapshot[],
  total: number,
  range: HistoryRange
): { change: number; changePct: number } {
  if (history.length === 0) return { change: 0, changePct: 0 }
  const window = RANGE_MS[range]
  const cutoff = Number.isFinite(window) ? Date.now() - window : 0
  const baseline = history.find((s) => s.at >= cutoff) ?? history[0]
  if (!baseline || baseline.total === 0) return { change: 0, changePct: 0 }
  const change = total - baseline.total
  return { change, changePct: (change / baseline.total) * 100 }
}

export function sliceHistory(history: PortfolioSnapshot[], range: HistoryRange): PortfolioSnapshot[] {
  const window = RANGE_MS[range]
  if (!Number.isFinite(window)) return history
  const cutoff = Date.now() - window
  const sliced = history.filter((s) => s.at >= cutoff)
  // Always give the chart a left-hand anchor so short ranges still draw a line.
  if (sliced.length < 2 && history.length >= 2) return history.slice(-2)
  return sliced
}
