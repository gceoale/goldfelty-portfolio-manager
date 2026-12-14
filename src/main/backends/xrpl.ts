import { BackendError, xrplCall } from './http.ts'
import type { Settings } from '../../shared/types.ts'

/**
 * XRP Ledger accounts and reserves.
 *
 * Every XRP account must keep a reserve that can't be sent: a base amount,
 * plus an amount for each object it owns (trust lines, offers, escrows).
 * Both are set by validator vote and read from the ledger, never assumed.
 */

/** Account flags this app reads (lsf*). */
export const XRP_FLAGS = {
  requireDestTag: 0x0002_0000,
  disallowXrp: 0x0008_0000,
  depositAuth: 0x0100_0000
} as const

export interface XrpReserves {
  /** Drops every account must keep. */
  base: bigint
  /** Drops more for each object the account owns. */
  perObject: bigint
}

export interface XrpAccount {
  exists: boolean
  /** Drops. */
  balance: bigint
  ownerCount: number
  flags: number
  sequence: number
  /** The ledger the answer is from. */
  ledgerIndex: number
}

/** Reserves above these would mean a broken or hostile server: the real ones have only ever gone down. */
const MAX_BASE_RESERVE = 100_000_000n
const MAX_OBJECT_RESERVE = 50_000_000n

const drops = (value: unknown): bigint | null => {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value)
  if (typeof value === 'string' && /^\d{1,20}$/.test(value)) return BigInt(value)
  return null
}

/** The current reserves, from the last validated ledger. */
export async function xrpReserves(chainId: number, settings: Settings): Promise<XrpReserves> {
  const r = await xrplCall<{ state?: { validated_ledger?: { reserve_base?: number; reserve_inc?: number } } }>(chainId, settings, 'server_state', {})
  const base = drops(r.state?.validated_ledger?.reserve_base)
  const perObject = drops(r.state?.validated_ledger?.reserve_inc)
  if (base === null || perObject === null || base > MAX_BASE_RESERVE || perObject > MAX_OBJECT_RESERVE) {
    throw new BackendError('Couldn’t read the XRP Ledger’s reserve.')
  }
  return { base, perObject }
}

/** An account as of the last validated ledger ('validated') or including pending transactions ('current'). */
export async function readXrpAccount(chainId: number, settings: Settings, address: string, ledger: 'validated' | 'current' = 'validated'): Promise<XrpAccount> {
  const r = await xrplCall<{
    account_data?: { Balance?: string; OwnerCount?: number; Flags?: number; Sequence?: number }
    ledger_index?: number
    ledger_current_index?: number
  }>(chainId, settings, 'account_info', { account: address, ledger_index: ledger })
  const at = Number(r.ledger_current_index ?? r.ledger_index ?? 0)
  const ledgerIndex = Number.isSafeInteger(at) && at > 0 ? at : 0
  // An address that was never funded doesn't exist on the ledger yet.
  if (r.error === 'actNotFound') return { exists: false, balance: 0n, ownerCount: 0, flags: 0, sequence: 0, ledgerIndex }
  if (r.error) throw new BackendError(`The XRP Ledger said: ${String(r.error).slice(0, 80)}`)
  const data = r.account_data
  const balance = drops(data?.Balance)
  if (!data || balance === null) throw new BackendError('Unexpected answer from the XRP Ledger.')
  return {
    exists: true,
    balance,
    ownerCount: Number.isSafeInteger(data.OwnerCount) ? Number(data.OwnerCount) : 0,
    flags: Number.isSafeInteger(data.Flags) ? Number(data.Flags) : 0,
    sequence: Number.isSafeInteger(data.Sequence) ? Number(data.Sequence) : 0,
    ledgerIndex
  }
}

/** Drops an account must keep. Nothing for one that doesn't exist yet. */
export function xrpReserveOf(account: Pick<XrpAccount, 'exists' | 'ownerCount'>, reserves: XrpReserves): bigint {
  return account.exists ? reserves.base + BigInt(account.ownerCount) * reserves.perObject : 0n
}

/** Drops that can actually be sent: the balance less the reserve, never below zero. */
export function xrpSpendable(account: Pick<XrpAccount, 'exists' | 'ownerCount' | 'balance'>, reserves: XrpReserves): bigint {
  const free = account.balance - xrpReserveOf(account, reserves)
  return free > 0n ? free : 0n
}

/** Balance, reserve and what can be sent, for an address. */
export async function xrpBalanceDetail(chainId: number, settings: Settings, address: string): Promise<{ balance: bigint; reserve: bigint; spendable: bigint }> {
  const [account, reserves] = await Promise.all([readXrpAccount(chainId, settings, address), xrpReserves(chainId, settings)])
  return { balance: account.balance, reserve: xrpReserveOf(account, reserves), spendable: xrpSpendable(account, reserves) }
}
