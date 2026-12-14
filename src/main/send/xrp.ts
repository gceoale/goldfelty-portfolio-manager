import { BackendError, xrplCall } from '../backends/http.ts'
import { XRP_FLAGS, readXrpAccount, xrpReserveOf, xrpReserves } from '../backends/xrpl.ts'
import { isXrpAddress, parseXrpTag } from '../addresses.ts'
import type { Chain, Settings } from '../../shared/types.ts'

/**
 * XRP payments, planned and checked before any wallet sees them.
 *
 * The XRP Ledger keeps a reserve in every account that can't be sent: a
 * base amount plus a little for each object the account owns. A payment
 * here never dips into it. An address that has never been funded doesn't
 * exist yet, and the first payment to it must be at least the base reserve
 * or the ledger refuses it. Exchanges share one address between customers
 * and tell them apart by destination tag, so a tag is carried when given and
 * required when the recipient's account says it must be.
 */

export class XrpError extends Error {
  readonly code: string
  constructor(message: string, code = 'XRP_FAILED') {
    super(message)
    this.code = code
  }
}

/** Drops per XRP. */
const DROPS = 1_000_000n
/** The ledger never takes less than this per transaction. */
const MIN_FEE_DROPS = 10n
/** A fee above this (0.1 XRP) means something is wrong with the server or the network. */
export const MAX_FEE_DROPS = 100_000n
/** More XRP than exists: no payment can be larger. */
const MAX_DROPS = 100_000_000_000n * DROPS
/** Ledgers the payment stays valid for, about a minute and a half. */
const VALID_FOR_LEDGERS = 20

/** Drops as XRP, with no trailing zeros: 1000000 -> "1", 1200000 -> "1.2". */
export function formatXrp(drops: bigint): string {
  const sign = drops < 0n ? '-' : ''
  const abs = drops < 0n ? -drops : drops
  const whole = abs / DROPS
  const frac = (abs % DROPS).toString().padStart(6, '0').replace(/0+$/, '')
  return `${sign}${whole}${frac ? `.${frac}` : ''}`
}

/** The fee the network wants now, in drops, within sane bounds. */
export async function xrpNetworkFee(chain: Chain, settings: Settings): Promise<bigint> {
  const r = await xrplCall<{ drops?: { base_fee?: string; open_ledger_fee?: string } }>(chain.id, settings, 'fee', {})
  const read = (v: unknown): bigint | null => (typeof v === 'string' && /^\d{1,12}$/.test(v) ? BigInt(v) : null)
  const base = read(r.drops?.base_fee)
  const open = read(r.drops?.open_ledger_fee)
  if (base === null && open === null) throw new BackendError('Couldn’t get an XRP Ledger fee.')
  let fee = (base ?? 0n) > (open ?? 0n) ? base! : open!
  if (fee < MIN_FEE_DROPS) fee = MIN_FEE_DROPS
  if (fee > MAX_FEE_DROPS) throw new XrpError('XRP Ledger fees are unusually high right now. Try again later.', 'FEE_TOO_HIGH')
  return fee
}

export interface XrpPayment {
  TransactionType: 'Payment'
  Account: string
  Destination: string
  /** Drops, as the ledger writes them. */
  Amount: string
  Fee: string
  Sequence: number
  LastLedgerSequence: number
  Flags: 0
  DestinationTag?: number
}

export interface XrpPlan {
  tx: XrpPayment
  /** Drops. */
  networkFee: bigint
  /** Drops the sender must keep. */
  reserve: bigint
  /** Drops the sender could send before this payment, after the reserve and the network fee. */
  spendable: bigint
  warnings: string[]
}

/**
 * Plan a payment of `units` drops from `from` to `to`. Throws, with the
 * reason in plain words, if the ledger would refuse it or it would touch
 * the sender's reserve.
 */
export async function planXrp(
  chain: Chain,
  settings: Settings,
  from: string,
  to: string,
  units: bigint,
  options: { destinationTag?: number | string | null } = {}
): Promise<XrpPlan> {
  if (!isXrpAddress(from) || !isXrpAddress(to)) throw new XrpError('That isn’t a valid XRP address.', 'BAD_ADDRESS')
  if (from === to) throw new XrpError('An XRP account can’t pay itself.', 'BAD_ADDRESS')
  if (units <= 0n || units > MAX_DROPS) throw new XrpError('That amount can’t be sent.', 'BAD_AMOUNT')
  let tag: number | null
  try {
    tag = parseXrpTag(options.destinationTag)
  } catch (error) {
    throw new XrpError((error as Error).message, 'BAD_TAG')
  }

  // 'current' for the sender: its sequence and balance after anything still pending.
  const [sender, recipient, reserves, networkFee] = await Promise.all([
    readXrpAccount(chain.id, settings, from, 'current'),
    readXrpAccount(chain.id, settings, to, 'current'),
    xrpReserves(chain.id, settings),
    xrpNetworkFee(chain, settings)
  ])
  const warnings: string[] = []

  if (!sender.exists) throw new XrpError('This XRP address hasn’t been activated yet, so it has nothing to send.', 'NO_ACCOUNT')
  const reserve = xrpReserveOf(sender, reserves)
  const free = sender.balance - reserve - networkFee
  const spendable = free > 0n ? free : 0n
  if (units > spendable) {
    throw new XrpError(
      `This address must keep ${formatXrp(reserve)} XRP in reserve, so it can send at most ${formatXrp(spendable)} XRP after the network fee.`,
      'INSUFFICIENT'
    )
  }

  if (!recipient.exists) {
    if (units < reserves.base) {
      throw new XrpError(`That address hasn’t been activated yet. The first payment to it must be at least ${formatXrp(reserves.base)} XRP.`, 'BELOW_RESERVE')
    }
    warnings.push(`That address hasn’t been activated yet. This payment activates it, and ${formatXrp(reserves.base)} XRP of it stays there as its reserve.`)
  } else {
    if (recipient.flags & XRP_FLAGS.requireDestTag && tag === null) {
      throw new XrpError('That address needs a destination tag. Copy it from wherever you got the address; without it the payment can’t be matched to an account.', 'NEEDS_TAG')
    }
    if (recipient.flags & XRP_FLAGS.disallowXrp) warnings.push('That account has asked not to be sent XRP. Check it’s the right address.')
    if (recipient.flags & XRP_FLAGS.depositAuth) warnings.push('That account only accepts payments from senders it has approved. This payment may be refused.')
  }

  const ledger = Math.max(sender.ledgerIndex, recipient.ledgerIndex)
  if (!ledger) throw new BackendError('Unexpected answer from the XRP Ledger.')
  const tx: XrpPayment = {
    TransactionType: 'Payment',
    Account: from,
    Destination: to,
    Amount: units.toString(),
    Fee: networkFee.toString(),
    Sequence: sender.sequence,
    LastLedgerSequence: ledger + VALID_FOR_LEDGERS,
    Flags: 0
  }
  if (tag !== null) tx.DestinationTag = tag
  return { tx, networkFee, reserve, spendable, warnings }
}
