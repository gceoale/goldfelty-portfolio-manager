import { formatUnits, getAddress, isAddress } from 'ethers'
import { feeRatePpm, feeUnits, feeUsd } from '../shared/fees.ts'
import { CHAIN_BY_ID, chainsOfFamily } from '../shared/chains.ts'
import { sameAddress, validateFor } from './addresses.ts'
import type { ChainFamily, TokenDef } from '../shared/types.ts'

/**
 * Where the send fee goes, and how much it is.
 *
 * The schedule (shared/fees.ts) is built into the app. Nothing is fetched to
 * decide it, so no server, including goldfelty.com, can raise it. The only
 * outside input is the token's USD price, which can only lower the rate as a
 * send gets bigger, and the $150 cap holds whatever it says.
 *
 * The recipients are fixed when the app is built (the GOLDFELTY_FEE_ADDRESS
 * repository variables: one for EVM networks, and _BTC, _SOL and _TRX for
 * Bitcoin, Solana and Tron). They are never fetched at runtime either.
 */

type FeeFamily = 'evm' | 'utxo' | 'solana' | 'tron'

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env

/**
 * One address per chain family, all from the same Exodus wallet. Each is set
 * at build time; a family without one charges no fee.
 */
const BUILT_IN: Record<FeeFamily, string> = {
  evm: (env?.MAIN_VITE_GOLDFELTY_FEE_ADDRESS || process.env.GOLDFELTY_FEE_ADDRESS || '').trim(),
  utxo: (env?.MAIN_VITE_GOLDFELTY_FEE_ADDRESS_BTC || process.env.GOLDFELTY_FEE_ADDRESS_BTC || '').trim(),
  solana: (env?.MAIN_VITE_GOLDFELTY_FEE_ADDRESS_SOL || process.env.GOLDFELTY_FEE_ADDRESS_SOL || '').trim(),
  tron: (env?.MAIN_VITE_GOLDFELTY_FEE_ADDRESS_TRX || process.env.GOLDFELTY_FEE_ADDRESS_TRX || '').trim()
}

const overrides = new Map<ChainFamily, string | null>()

/** The fee address for a chain family, or null when this build has none (no fee there). */
export function feeRecipient(family: ChainFamily = 'evm'): string | null {
  const raw = overrides.has(family) ? overrides.get(family) : (BUILT_IN as Record<string, string>)[family]
  if (!raw) return null
  try {
    if (family === 'evm') return isAddress(raw) ? getAddress(raw) : null
    const chain = chainsOfFamily(family)[0]
    return chain ? validateFor(family, chain.key, raw) : null
  } catch {
    return null
  }
}

/** Whether this build charges a fee anywhere. */
export function feesEnabled(): boolean {
  return (['evm', 'utxo', 'solana', 'tron'] as const).some((f) => feeRecipient(f) !== null)
}

/** For tests only. `undefined` restores the built-in address. */
export function setFeeRecipientForTests(address: string | null | undefined, family: ChainFamily = 'evm'): void {
  if (address === undefined) overrides.delete(family)
  else overrides.set(family, address)
}

export interface FeePlan {
  /** Effective rate, in parts per million. */
  ppm: number
  recipient: string
  units: bigint
  /** The fee's value in USD, at the price it was worked out with. */
  usd: number
}

/**
 * The fee for sending `units` of `token` from `from`, worth `usdPrice` per
 * token, or null when none is charged: no fee address for this chain family in
 * this build, a testnet, a token with no price, an amount too small to carry a
 * fee, or the owner sending from the fee address itself.
 */
export function planFee(token: TokenDef, units: bigint, from: string, usdPrice: number): FeePlan | null {
  const chain = CHAIN_BY_ID.get(token.chainId)
  if (!chain || chain.testnet || !chain.canSend) return null
  if (!Number.isFinite(usdPrice) || usdPrice <= 0) return null
  const recipient = feeRecipient(chain.family)
  if (!recipient) return null
  if (sameAddress(chain.family, from, recipient)) return null
  const valueUsd = Number(formatUnits(units, token.decimals)) * usdPrice
  const ppm = feeRatePpm(valueUsd)
  const fee = feeUnits(units, ppm)
  if (fee <= 0n) return null
  // A Bitcoin output this small is "dust" and the network won't relay it.
  if (chain.family === 'utxo' && fee < BTC_DUST) return null
  return { ppm, recipient, units: fee, usd: Math.min(feeUsd(valueUsd), Number(formatUnits(fee, token.decimals)) * usdPrice) }
}

/**
 * Never charge more than the review screen showed. `shown` is the fee in base
 * units from the quote; if prices moved since, the lower of the two is charged.
 */
export function limitToShown(plan: FeePlan | null, shown: bigint): FeePlan | null {
  if (!plan || shown <= 0n) return null
  if (plan.units <= shown) return plan
  return { ...plan, units: shown, usd: (plan.usd * Number(shown)) / Number(plan.units) }
}

/** The smallest Bitcoin output the network relays, in satoshis. */
export const BTC_DUST = 546n
