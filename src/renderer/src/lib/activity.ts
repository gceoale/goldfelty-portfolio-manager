import type { ChainFamily, TransferRecord } from '../../../shared/types.ts'

/** What the Activity page is narrowed to. Empty strings and 'all' mean “don’t filter on this”. */
export interface ActivityFilter {
  query: string
  /** A wallet id, REMOVED_WALLETS for wallets no longer in Goldfelty, or '' for all. */
  wallet: string
  /** A chain id as text, or '' for all. */
  network: string
  status: 'all' | TransferRecord['status'] | 'flagged'
  kind: 'all' | 'transfer' | 'fee'
}

export const REMOVED_WALLETS = '__removed'

export const NO_FILTER: ActivityFilter = { query: '', wallet: '', network: '', status: 'all', kind: 'all' }

export function isFiltering(f: ActivityFilter): boolean {
  return f.query.trim() !== '' || f.wallet !== '' || f.network !== '' || f.status !== 'all' || f.kind !== 'all'
}

export interface ActivityNames {
  /** Wallet label, or null when the wallet has been removed. */
  wallet: (id: string) => string | null
  chain: (id: number) => string
}

/** Lower-cased text a search can match: addresses, hash, asset, wallet and network. */
function haystack(t: TransferRecord, names: ActivityNames): string {
  const kind = t.kind === 'fee' ? 'goldfelty fee' : 'sent transfer'
  return [t.counterparty, t.hash, t.symbol, names.wallet(t.walletId) ?? 'removed wallet', names.chain(t.chainId), kind].join('\n').toLowerCase()
}

/**
 * Rows matching every part of the filter. Search terms are split on spaces and
 * all must match somewhere, so “usdc base” finds USDC sent on Base.
 */
export function filterTransfers(rows: TransferRecord[], f: ActivityFilter, names: ActivityNames): TransferRecord[] {
  const terms = f.query.toLowerCase().split(/\s+/).filter(Boolean)
  const chainId = f.network === '' ? null : Number(f.network)
  return rows.filter((t) => {
    if (f.wallet === REMOVED_WALLETS ? names.wallet(t.walletId) !== null : f.wallet !== '' && t.walletId !== f.wallet) return false
    if (chainId !== null && t.chainId !== chainId) return false
    if (f.status === 'flagged' ? !t.warning : f.status !== 'all' && t.status !== f.status) return false
    if (f.kind !== 'all' && (t.kind ?? 'transfer') !== f.kind) return false
    if (terms.length > 0) {
      const text = haystack(t, names)
      if (!terms.every((term) => text.includes(term))) return false
    }
    return true
  })
}

export interface DayGroup {
  /** Local calendar day, YYYY-MM-DD. */
  key: string
  label: string
  rows: TransferRecord[]
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** “Today”, “Yesterday”, or the date, with the year only when it isn’t this year. */
export function dayLabel(at: number, now = Date.now()): string {
  const day = new Date(at)
  const today = new Date(now)
  if (dayKey(day) === dayKey(today)) return 'Today'
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (dayKey(day) === dayKey(yesterday)) return 'Yesterday'
  return day.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' })
  })
}

/** Newest first, one group per local calendar day. */
export function groupByDay(rows: TransferRecord[], now = Date.now()): DayGroup[] {
  const sorted = [...rows].sort((a, b) => b.at - a.at)
  const groups: DayGroup[] = []
  for (const t of sorted) {
    const key = dayKey(new Date(t.at))
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.rows.push(t)
    else groups.push({ key, label: dayLabel(t.at, now), rows: [t] })
  }
  return groups
}

/** Counts worth calling out above the list. */
export function activitySummary(rows: TransferRecord[]): { pending: number; failed: number; flagged: number } {
  let pending = 0
  let failed = 0
  let flagged = 0
  for (const t of rows) {
    if (t.status === 'pending') pending++
    else if (t.status === 'failed') failed++
    if (t.warning) flagged++
  }
  return { pending, failed, flagged }
}

/**
 * How long Goldfelty keeps checking a sent transaction before it stops
 * (watchReceipt and watchOther in src/main/transfers.ts): Bitcoin-family
 * chains for three hours, everything else for fifteen minutes.
 */
export function watchWindowMs(family: ChainFamily | null): number {
  return family === 'utxo' ? 3 * 3_600_000 : 15 * 60_000
}

/**
 * Still marked pending, but older than Goldfelty watches for, so the status
 * here won’t change on its own. The block explorer has the real answer.
 */
export function isStalePending(t: TransferRecord, family: ChainFamily | null, now = Date.now()): boolean {
  // A little slack for the last poll to land.
  return t.status === 'pending' && now - t.at > watchWindowMs(family) + 60_000
}
