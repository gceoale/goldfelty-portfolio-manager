import type { Store } from './store.ts'
import { loadCachedPortfolio } from './portfolio.ts'
import { CHAIN_BY_ID, txUrl } from '../shared/chains.ts'

/**
 * CSV for spreadsheets and tax tools: the last known holdings, and every
 * transfer Goldfelty sent. Cells that a spreadsheet would run as a formula
 * are quoted so a hostile token name or address can't run anything.
 */

function cell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function csv(rows: unknown[][]): string {
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

export function holdingsCsv(store: Store): string {
  const p = loadCachedPortfolio(store)
  const currency = store.settings.currency
  const wallets = new Map(store.wallets.map((w) => [w.id, w]))
  const rows: unknown[][] = [['Asset', 'Network', 'Wallet', 'Address', 'Amount', `Price (${currency})`, `Value (${currency})`]]
  for (const b of p.balances) {
    const w = wallets.get(b.walletId)
    const price = b.amount ? b.value / b.amount : 0
    rows.push([b.symbol, CHAIN_BY_ID.get(b.chainId)?.name ?? b.chainId, w?.label ?? '', w?.address ?? '', b.amount, price ? price.toFixed(6) : '', b.value.toFixed(2)])
  }
  return csv(rows)
}

export function activityCsv(store: Store): string {
  const currency = store.settings.currency
  const wallets = new Map(store.wallets.map((w) => [w.id, w]))
  const rows: unknown[][] = [['Date (UTC)', 'Type', 'Asset', 'Amount', `Value then (${currency})`, 'Network', 'From wallet', 'Counterparty', 'Status', 'Transaction', 'Link']]
  for (const t of [...store.transfers].sort((a, b) => a.at - b.at)) {
    const chain = CHAIN_BY_ID.get(t.chainId)
    rows.push([
      new Date(t.at).toISOString(),
      t.kind === 'fee' ? 'Goldfelty fee' : t.direction === 'out' ? 'Sent' : 'Received',
      t.symbol,
      t.amount,
      t.value ? t.value.toFixed(2) : '',
      chain?.name ?? t.chainId,
      wallets.get(t.walletId)?.label ?? '',
      t.counterparty,
      t.status,
      t.hash,
      chain ? txUrl(chain, t.hash) : ''
    ])
  }
  return csv(rows)
}
