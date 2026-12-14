import { getJson, request } from '../backends/http.ts'
import type { Chain, Settings } from '../../shared/types.ts'

/**
 * What differs between Bitcoin, Litecoin and Dogecoin when sending: the
 * smallest output the network relays, the fee rates that are sane, and the
 * API that lists coins and broadcasts (Esplora for Bitcoin and Litecoin,
 * Blockchair for Dogecoin).
 */

export type InputKind = 'p2wpkh' | 'p2tr' | 'p2sh-p2wpkh' | 'p2pkh'

export interface UtxoParams {
  symbol: string
  /** Smallest output, in base units, any output here may be. Change below it goes to the miners. */
  dust: bigint
  /** Fee rates, base units per vbyte. Below the minimum is raised to it; above the maximum is refused. */
  minFeeRate: number
  maxFeeRate: number
  /** A network fee above this, in base units, is refused whatever the rate: it would be a mistake. */
  maxNetworkFee: bigint
  api: 'esplora' | 'blockchair'
  /** Address types Goldfelty can spend from on this chain. */
  kinds: InputKind[]
}

export const UTXO_PARAMS: Record<string, UtxoParams> = {
  bitcoin: {
    symbol: 'BTC',
    dust: 546n,
    minFeeRate: 1,
    maxFeeRate: 500,
    maxNetworkFee: 1_000_000n, // 0.01 BTC
    api: 'esplora',
    kinds: ['p2wpkh', 'p2tr', 'p2sh-p2wpkh', 'p2pkh']
  },
  litecoin: {
    symbol: 'LTC',
    // Litecoin's dust relay fee is ten times Bitcoin's.
    dust: 5_460n,
    minFeeRate: 1,
    maxFeeRate: 500,
    maxNetworkFee: 10_000_000n, // 0.1 LTC
    api: 'esplora',
    kinds: ['p2wpkh', 'p2tr', 'p2sh-p2wpkh', 'p2pkh']
  },
  dogecoin: {
    symbol: 'DOGE',
    // 0.01 DOGE: Dogecoin Core's dust limit.
    dust: 1_000_000n,
    // 0.01 DOGE per kB is the recommended minimum; 1 DOGE per kB would be absurd.
    minFeeRate: 1_000,
    maxFeeRate: 100_000,
    maxNetworkFee: 500_000_000n, // 5 DOGE
    api: 'blockchair',
    // No segwit on Dogecoin, and a script address could be anything.
    kinds: ['p2pkh']
  }
}

export class UtxoError extends Error {
  readonly code: string
  constructor(message: string, code = 'BTC_FAILED') {
    super(message)
    this.code = code
  }
}

export function paramsFor(chain: Chain): UtxoParams {
  const p = UTXO_PARAMS[chain.key]
  if (!p || chain.family !== 'utxo') throw new UtxoError(`Goldfelty can’t send on ${chain.name}.`, 'UNSUPPORTED')
  return p
}

export interface Utxo {
  txid: string
  vout: number
  value: number
}

const TXID = /^[0-9a-f]{64}$/i
const isCoin = (u: Utxo): boolean => typeof u.txid === 'string' && TXID.test(u.txid) && Number.isInteger(u.vout) && u.vout >= 0 && Number.isSafeInteger(u.value) && u.value > 0

/** The address's unspent coins. Malformed entries are dropped, never guessed at. */
export async function listUtxos(chain: Chain, settings: Settings, address: string): Promise<Utxo[]> {
  const p = paramsFor(chain)
  if (p.api === 'esplora') {
    const list = await getJson<Utxo[]>(chain.id, settings, `/address/${encodeURIComponent(address)}/utxo`)
    if (!Array.isArray(list)) throw new UtxoError(`Unexpected answer from the ${chain.name} API.`)
    return list.filter(isCoin).map((u) => ({ txid: u.txid.toLowerCase(), vout: u.vout, value: u.value }))
  }
  const body = await getJson<{ data?: Record<string, { utxo?: Array<{ transaction_hash?: string; index?: number; value?: number }> }> }>(
    chain.id,
    settings,
    `/dashboards/address/${encodeURIComponent(address)}?limit=0,100`
  )
  const list = body.data?.[address]?.utxo
  if (!Array.isArray(list)) throw new UtxoError(`Unexpected answer from the ${chain.name} API.`)
  return list
    .map((u) => ({ txid: String(u.transaction_hash ?? '').toLowerCase(), vout: Number(u.index), value: Number(u.value) }))
    .filter(isCoin)
}

/** Raise a rate below the chain's minimum to it; refuse one above its maximum. */
export function boundFeeRate(chain: Chain, raw: unknown): number {
  const p = paramsFor(chain)
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) throw new UtxoError(`Couldn’t get a ${chain.name} fee estimate.`, 'NO_FEE_RATE')
  const rate = Math.max(p.minFeeRate, Math.ceil(raw))
  if (rate > p.maxFeeRate) {
    throw new UtxoError(`${chain.name} fees are unusually high right now (${rate} per vbyte). Try again later.`, 'FEE_TOO_HIGH')
  }
  return rate
}

/** Base units per vbyte for confirmation within about three blocks. */
export async function fetchFeeRate(chain: Chain, settings: Settings): Promise<number> {
  const p = paramsFor(chain)
  if (p.api === 'esplora') {
    const estimates = await getJson<Record<string, number>>(chain.id, settings, '/fee-estimates')
    return boundFeeRate(chain, estimates?.['3'] ?? estimates?.['2'] ?? estimates?.['6'] ?? estimates?.['1'])
  }
  const stats = await getJson<{ data?: { suggested_transaction_fee_per_byte_sat?: number } }>(chain.id, settings, '/stats')
  return boundFeeRate(chain, stats.data?.suggested_transaction_fee_per_byte_sat)
}

/** A previous transaction, whole, for legacy inputs to prove their amounts. */
export async function rawTransaction(chain: Chain, settings: Settings, txid: string): Promise<Buffer> {
  const p = paramsFor(chain)
  let hex: string
  if (p.api === 'esplora') {
    hex = (await request(chain.id, settings, `/tx/${txid}/hex`)).trim()
  } else {
    const body = await getJson<{ data?: Record<string, { raw_transaction?: string }> }>(chain.id, settings, `/raw/transaction/${txid}`)
    hex = String(body.data?.[txid]?.raw_transaction ?? '').trim()
  }
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2) throw new UtxoError(`Unexpected answer from the ${chain.name} API.`)
  return Buffer.from(hex, 'hex')
}

/** Broadcast, and return the transaction id the API reports. */
export async function pushTransaction(chain: Chain, settings: Settings, hex: string): Promise<string> {
  const p = paramsFor(chain)
  if (p.api === 'esplora') {
    return (await request(chain.id, settings, '/tx', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: hex })).trim()
  }
  const text = await request(chain.id, settings, '/push/transaction', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ data: hex }).toString()
  })
  try {
    return String((JSON.parse(text) as { data?: { transaction_hash?: string } }).data?.transaction_hash ?? '')
  } catch {
    return ''
  }
}

/** 'confirmed' once in a block; 'pending' while in the mempool or unknown. */
export async function transactionStatus(chain: Chain, settings: Settings, txid: string): Promise<'confirmed' | 'pending'> {
  const p = paramsFor(chain)
  if (p.api === 'esplora') {
    const status = await getJson<{ confirmed?: boolean }>(chain.id, settings, `/tx/${txid}/status`)
    return status.confirmed ? 'confirmed' : 'pending'
  }
  const body = await getJson<{ data?: Record<string, { transaction?: { block_id?: number } }> }>(chain.id, settings, `/dashboards/transaction/${txid}`)
  return Number(body.data?.[txid]?.transaction?.block_id ?? -1) > 0 ? 'confirmed' : 'pending'
}
