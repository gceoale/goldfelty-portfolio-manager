import { randomUUID } from 'node:crypto'
import type { Store } from './store.ts'
import { fetchPrices } from './prices.ts'
import { TOKENS } from '../shared/chains.ts'
import type { PriceAlert, Settings } from '../shared/types.ts'

export const MAX_ALERTS = 50

export class AlertError extends Error {
  code = 'BAD_ALERT'
}

/** The price id behind a symbol, from the tokens Goldfelty knows. */
export function priceIdFor(symbol: string): string | null {
  const upper = symbol.trim().toUpperCase()
  return TOKENS.find((t) => t.symbol.toUpperCase() === upper && t.priceId)?.priceId ?? null
}

export function addAlert(store: Store, input: { symbol: unknown; direction: unknown; price: unknown }): PriceAlert {
  const symbol = String(input.symbol ?? '').trim().toUpperCase().slice(0, 16)
  const priceId = priceIdFor(symbol)
  if (!priceId) throw new AlertError('Goldfelty has no price for that asset.')
  if (input.direction !== 'above' && input.direction !== 'below') throw new AlertError('Choose above or below.')
  const price = Number(input.price)
  if (!Number.isFinite(price) || price <= 0 || price > 1e12) throw new AlertError('Enter a price above zero.')
  if (store.alerts.length >= MAX_ALERTS) throw new AlertError(`Up to ${MAX_ALERTS} alerts.`)
  const alert: PriceAlert = {
    id: randomUUID(),
    symbol,
    priceId,
    direction: input.direction,
    price,
    currency: store.settings.currency,
    createdAt: Date.now(),
    firedAt: null
  }
  store.setAlerts([...store.alerts, alert])
  return alert
}

export function removeAlert(store: Store, id: string): void {
  store.setAlerts(store.alerts.filter((a) => a.id !== id))
}

/**
 * Check every waiting alert against current prices and fire those whose
 * level has been crossed. Each fires once. Prices that can't be fetched
 * (offline, or only stale ones) fire nothing.
 */
export async function checkAlerts(
  store: Store,
  settings: Settings,
  fire: (alert: PriceAlert, price: number) => void
): Promise<PriceAlert[]> {
  const waiting = store.alerts.filter((a) => a.firedAt === null)
  if (waiting.length === 0) return []
  const fired: PriceAlert[] = []
  for (const currency of new Set(waiting.map((a) => a.currency))) {
    const group = waiting.filter((a) => a.currency === currency)
    const quotes = await fetchPrices([...new Set(group.map((a) => a.priceId))], settings, store, currency.toLowerCase())
    for (const a of group) {
      const q = quotes[a.priceId]
      if (!q || q.stale || !q.price) continue
      if ((a.direction === 'above' && q.price >= a.price) || (a.direction === 'below' && q.price <= a.price)) {
        fired.push(a)
        fire(a, q.price)
      }
    }
  }
  if (fired.length && store.isOpen) {
    const at = Date.now()
    const ids = new Set(fired.map((a) => a.id))
    store.setAlerts(store.alerts.map((a) => (ids.has(a.id) ? { ...a, firedAt: at } : a)))
  }
  return fired
}
