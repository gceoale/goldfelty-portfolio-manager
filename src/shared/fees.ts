/**
 * The Goldfelty send fee, as the Terms of Service describe it.
 *
 * - Tiered by the US-dollar value of each send, like tax brackets: 0.5% of
 *   the first $10,000 and 0.3% of anything above it, never more than $150 on
 *   a single send. A bigger send never costs a higher rate than a smaller one.
 * - Paid by the sender on top of the amount the recipient gets.
 * - Fixed in the app. Nothing outside it, including goldfelty.com, can change
 *   it; a different schedule would need a new release, announced in the
 *   Terms and the release notes before it applied.
 * - Always shown on the review screen before anything is sent, and approved
 *   in the user's own wallet.
 * - Charged on every mainnet Goldfelty can send on. Testnets are free, and so
 *   is any token Goldfelty can't price, because without a price the cap
 *   couldn't be honoured.
 */

export interface FeeTier {
  /** This rate applies to the part of a send's value up to here, in USD. */
  upToUsd: number
  bps: number
}

/** Marginal rates, in basis points (100 = 1%). */
export const FEE_TIERS: readonly FeeTier[] = [
  { upToUsd: 10_000, bps: 50 },
  { upToUsd: Number.POSITIVE_INFINITY, bps: 30 }
]

/** The most a single send is ever charged, in USD. */
export const FEE_CAP_USD = 150

/** The highest rate in the schedule: no send is ever charged more than this share. */
export const FEE_BPS = Math.max(...FEE_TIERS.map((t) => t.bps))

/** Rates are carried in parts per million so effective rates like 0.4167% stay exact enough. */
export const PPM = 1_000_000

/** The fee on a send worth `valueUsd`, in USD. */
export function feeUsd(valueUsd: number): number {
  if (!Number.isFinite(valueUsd) || valueUsd <= 0) return 0
  let fee = 0
  let from = 0
  for (const tier of FEE_TIERS) {
    const slice = Math.min(valueUsd, tier.upToUsd) - from
    if (slice > 0) fee += (slice * tier.bps) / 10_000
    from = tier.upToUsd
    if (valueUsd <= tier.upToUsd) break
  }
  return Math.min(fee, FEE_CAP_USD)
}

/**
 * The effective rate on a send worth `valueUsd`, in parts per million, rounded
 * down. 0 when the value is unknown.
 */
export function feeRatePpm(valueUsd: number): number {
  if (!Number.isFinite(valueUsd) || valueUsd <= 0) return 0
  const ppm = Math.floor((feeUsd(valueUsd) / valueUsd) * PPM)
  return Math.max(0, Math.min(ppm, (FEE_BPS * PPM) / 10_000))
}

/** The fee on `amount` base units at `ppm`, rounded down so it never exceeds the rate. */
export function feeUnits(amount: bigint, ppm: number): bigint {
  if (amount <= 0n) return 0n
  const rate = Math.max(0, Math.min(Math.floor(ppm), (FEE_BPS * PPM) / 10_000))
  return (amount * BigInt(rate)) / BigInt(PPM)
}

/** "0.5%", "0.42%". */
export function formatFeeRate(ppm: number): string {
  return `${Number((ppm / 10_000).toFixed(2))}%`
}

/** The schedule in a sentence, for Settings and the review screen. */
export function describeSchedule(): string {
  const [first, rest] = FEE_TIERS
  return `${first.bps / 100}% of the first $${first.upToUsd.toLocaleString('en-US')}, ${rest.bps / 100}% above that, and never more than $${FEE_CAP_USD} per send`
}
