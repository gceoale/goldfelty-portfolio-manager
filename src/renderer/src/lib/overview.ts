import type { AssetHolding, Chain, Portfolio, Wallet } from '@shared/types.ts'
import { canSign } from '../../../shared/types.ts'

/* The Overview's arithmetic, kept free of React so it can be tested on its own. */

/**
 * What a holding gained or lost in the display currency over the last 24 hours
 * from its price alone: today’s value minus the same amount at yesterday’s price.
 * Deposits and sends don’t count; this is the market, not the wallet.
 */
export function valueChange24h(h: Pick<AssetHolding, 'value' | 'price' | 'change24h'>): number {
  if (!(h.price > 0) || !(h.value > 0) || !Number.isFinite(h.change24h)) return 0
  const factor = 1 + h.change24h / 100
  if (factor <= 0) return 0
  return h.value - h.value / factor
}

export interface Mover {
  symbol: string
  name: string
  color: string
  change: number
  changePct: number
}

export interface Today {
  /** Sum of every priced holding’s 24h change in value. */
  change: number
  /** That change against what the same holdings were worth 24 hours ago. */
  changePct: number
  /** How many holdings had a price to measure. */
  priced: number
  /** Largest moves by value, biggest first. */
  movers: Mover[]
}

/** “What changed today”, from prices alone. */
export function today(holdings: AssetHolding[], limit = 3): Today {
  let change = 0
  let now = 0
  let priced = 0
  const moves: Mover[] = []
  for (const h of holdings) {
    if (!(h.price > 0) || !(h.value > 0)) continue
    priced++
    const delta = valueChange24h(h)
    change += delta
    now += h.value
    if (delta !== 0) moves.push({ symbol: h.symbol, name: h.name, color: h.color, change: delta, changePct: h.change24h })
  }
  const before = now - change
  const changePct = before > 0 ? (change / before) * 100 : 0
  moves.sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.symbol.localeCompare(b.symbol))
  return { change, changePct, priced, movers: moves.slice(0, limit) }
}

/* ---- sorting ------------------------------------------------------------------ */

export type SortKey = 'asset' | 'price' | 'change' | 'amount' | 'value'
export type SortDir = 'asc' | 'desc'
export interface Sort {
  key: SortKey
  dir: SortDir
}

export const DEFAULT_SORT: Sort = { key: 'value', dir: 'desc' }

const SORT_KEYS: SortKey[] = ['asset', 'price', 'change', 'amount', 'value']

/** Clicking a column: the same one flips, a new one starts the way people expect (A→Z, biggest first). */
export function nextSort(current: Sort, key: SortKey): Sort {
  if (current.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
  return { key, dir: key === 'asset' ? 'asc' : 'desc' }
}

/** A saved sort, or the default when it is missing or from an older build. */
export function parseSort(text: string | null | undefined): Sort {
  if (!text) return DEFAULT_SORT
  try {
    const v = JSON.parse(text) as Partial<Sort>
    if (v && SORT_KEYS.includes(v.key as SortKey) && (v.dir === 'asc' || v.dir === 'desc')) return { key: v.key as SortKey, dir: v.dir }
  } catch {
    /* fall through */
  }
  return DEFAULT_SORT
}

function sortValue(h: AssetHolding, key: SortKey): number | null {
  switch (key) {
    case 'price':
      return h.price > 0 ? h.price : null
    case 'change':
      return h.price > 0 ? valueChange24h(h) : null
    case 'amount':
      return h.amount
    default:
      return h.price > 0 ? h.value : null
  }
}

/**
 * Holdings in the order asked for. Anything without a price sorts last on the
 * price, 24h and value columns whichever way they run, so unknowns never lead the table.
 * Ties fall back to value, then symbol, so the order never jitters between refreshes.
 */
export function sortHoldings(holdings: AssetHolding[], sort: Sort): AssetHolding[] {
  const sign = sort.dir === 'asc' ? 1 : -1
  return [...holdings].sort((a, b) => {
    if (sort.key === 'asset') {
      const byName = a.symbol.localeCompare(b.symbol, undefined, { sensitivity: 'base' })
      if (byName !== 0) return sign * byName
    } else {
      const x = sortValue(a, sort.key)
      const y = sortValue(b, sort.key)
      if (x === null && y !== null) return 1
      if (y === null && x !== null) return -1
      if (x !== null && y !== null && x !== y) return sign * (x - y)
    }
    return b.value - a.value || a.symbol.localeCompare(b.symbol)
  })
}

/* ---- stale and missing figures ------------------------------------------------- */

export function sourceKey(walletId: string, tokenKey: string): string {
  return `${walletId}|${tokenKey}`
}

export interface Freshness {
  /** Wallet and token pairs whose balance came from cache, not a live read. */
  staleSources: Set<string>
  /** Networks with at least one balance from cache. */
  staleChainIds: number[]
  /** Holdings that have a price source but no price right now, so count as nothing. */
  unpriced: string[]
}

export function freshness(portfolio: Pick<Portfolio, 'balances' | 'holdings'>): Freshness {
  const staleSources = new Set<string>()
  const chains = new Set<number>()
  for (const b of portfolio.balances) {
    if (!b.stale) continue
    staleSources.add(sourceKey(b.walletId, b.tokenKey))
    chains.add(b.chainId)
  }
  const unpriced = portfolio.holdings.filter((h) => h.priceId && !(h.price > 0) && h.amount > 0).map((h) => h.symbol)
  return { staleSources, staleChainIds: [...chains], unpriced }
}

/**
 * Whether the figures on screen are older than refreshing should ever leave them:
 * three missed refreshes, and never less than five minutes.
 */
export function isOutdated(updatedAt: number, now: number, refreshSeconds: number): boolean {
  if (!updatedAt) return false
  const limit = Math.max(5 * 60_000, 3 * Math.max(15, refreshSeconds) * 1000)
  return now - updatedAt > limit
}

/** “Ethereum”, “Ethereum and Base”, “Ethereum, Base and 3 more”. */
export function joinNames(names: string[], max = 3): string {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, max - 1).join(', ')} and ${names.length - (max - 1)} more`
}

/* ---- what the table shows -------------------------------------------------------- */

/**
 * Worth less than one unit of the display currency. A token that should have a
 * price but has none right now is not small, just unpriced: hiding it would make
 * a price outage look like the balance vanished.
 */
export function isSmall(h: Pick<AssetHolding, 'value' | 'price' | 'priceId'>): boolean {
  if (h.priceId && !(h.price > 0)) return false
  return h.value < 1
}

/** Whether Goldfelty can offer a send from this wallet on this network (the same test the send screen uses). */
export function canSendFrom(
  wallet: Pick<Wallet, 'kind' | 'archived'> | undefined,
  chain: Pick<Chain, 'canSend'> | undefined
): boolean {
  return !!wallet && !wallet.archived && canSign(wallet.kind) && !!chain?.canSend
}

/**
 * What is off about the figures, in plain sentences, for a refresh that came back
 * partly from cache. Empty when nothing specific is known.
 */
export function degradedNotes(fresh: Freshness, chainName: (id: number) => string): string[] {
  const notes: string[] = []
  if (fresh.staleChainIds.length > 0) {
    const names = joinNames(fresh.staleChainIds.map(chainName))
    notes.push(`${names} didn’t answer, so balances there are the last ones Goldfelty saw.`)
  }
  if (fresh.unpriced.length > 0) {
    const one = fresh.unpriced.length === 1
    notes.push(`No price for ${joinNames(fresh.unpriced)} right now, so ${one ? 'it isn’t' : 'they aren’t'} counted in the total.`)
  }
  return notes
}
