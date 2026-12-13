/**
 * The send form's checks and arithmetic, kept apart from the view so they can
 * be tested. None of this decides what is sent: the main process parses the
 * amount and checks the address again for its chain, and the fee is whatever
 * the quote says. These only catch mistakes early and explain them.
 */

export type AmountParse = { ok: true; value: string } | { ok: false; error: string } | { ok: null }

/** Keep only what can be part of a number while typing: digits, dots and commas. */
export function amountKeystrokes(text: string): string {
  return text.replace(/[^0-9.,]/g, '')
}

/**
 * Turn what was typed into a plain decimal string, or say why it isn't one.
 * A comma is never guessed at: "0,5" could be a half or a typo for 5, and
 * guessing wrong moves ten times the money. Thousands separators are only
 * accepted where they can't be read any other way ("1,250.5", "1,000,000").
 */
export function parseAmount(text: string): AmountParse {
  let s = text.trim()
  if (!s) return { ok: null }
  if (s.includes(',')) {
    const grouped = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)
    const unambiguous = grouped && (s.includes('.') || (s.match(/,/g) ?? []).length > 1)
    if (!unambiguous) return { ok: false, error: 'Use a dot for decimals, like 0.5, and no thousands separators.' }
    s = s.replace(/,/g, '')
  }
  if (s.startsWith('.')) s = `0${s}`
  if (s.endsWith('.')) s = s.slice(0, -1)
  if (!/^\d+(\.\d+)?$/.test(s)) return { ok: false, error: 'Enter a number, like 0.25.' }
  s = s.replace(/^0+(?=\d)/, '')
  return { ok: true, value: s }
}

/** Places after the dot in a plain decimal string. */
export function decimalPlaces(value: string): number {
  const dot = value.indexOf('.')
  return dot === -1 ? 0 : value.length - dot - 1
}

/**
 * Round a number down to `places` decimals and write it out in full, never
 * in exponent form ("1e-7"), which no wallet would accept.
 */
export function floorDecimal(value: number, places: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  const p = Math.max(0, Math.min(places, 18))
  const scale = 10 ** p
  // A hair of tolerance so 0.29 doesn't become 0.28999999 through binary rounding.
  const floored = Math.floor(value * scale + 1e-6) / scale
  const fixed = floored.toFixed(p)
  return p > 0 ? fixed.replace(/\.?0+$/, '') : fixed
}

/** How many places to show or accept for a token: its own decimals, but no more than eight. */
export function usefulPlaces(decimals: number): number {
  return Math.max(0, Math.min(decimals, 8))
}

/** The over-balance message, so the view can add what is available. */
export const OVER_BALANCE = 'That’s more than this wallet holds.'

/**
 * Problems with a token amount the form can see for itself. The available
 * balance is the last one Goldfelty read; the wallet has the final say.
 */
export function amountProblem(value: string, opts: { decimals: number; symbol: string; available: number | null }): string | null {
  const n = Number(value)
  if (!(n > 0)) return 'Enter an amount above zero.'
  if (decimalPlaces(value) > opts.decimals) {
    return opts.decimals === 0
      ? `${opts.symbol} can’t be split; enter a whole number.`
      : `${opts.symbol} has at most ${opts.decimals} decimal places.`
  }
  if (opts.available !== null && n > opts.available) return OVER_BALANCE
  return null
}

/** The token amount for a fiat amount at `price`, rounded down so it never exceeds what was typed. */
export function fiatToToken(fiat: number, price: number, decimals: number): string {
  if (!(price > 0) || !(fiat > 0)) return '0'
  return floorDecimal(fiat / price, usefulPlaces(decimals))
}

/** A token amount in fiat, to the cent, for when the unit is switched. */
export function tokenToFiat(amount: number, price: number): string {
  if (!(price > 0) || !(amount > 0)) return ''
  return (Math.round(amount * price * 100) / 100).toFixed(2)
}

/**
 * The most that can be sent from `balance` and still leave room for
 * Goldfelty's fee (at its highest rate) and, for the chain's own coin, the
 * network fee. Rounded down.
 */
export function maxSendable(balance: number, opts: { feeBps: number; decimals: number; networkFee?: number }): string {
  const spendable = balance - (opts.networkFee ?? 0)
  if (!(spendable > 0)) return '0'
  return floorDecimal(spendable / (1 + opts.feeBps / 10_000), usefulPlaces(opts.decimals))
}

/**
 * What a reviewed send takes out of the wallet in the asset being sent, and
 * whether the wallet holds it. The network fee counts only when it is paid in
 * the same coin (ETH sent on Ethereum, BTC, SOL).
 */
export function shortfall(opts: {
  available: number
  amount: number
  fee: number
  networkFee: number
  networkFeeInSameAsset: boolean
}): { needed: number; short: boolean } {
  const needed = opts.amount + opts.fee + (opts.networkFeeInSameAsset ? opts.networkFee : 0)
  // Allow for float noise at the last decimal.
  return { needed, short: needed > opts.available * (1 + 1e-9) + 1e-12 }
}

/**
 * What the review adds up to. The Goldfelty fee is always paid in the asset
 * being sent; the network fee only counts towards the total when it is paid
 * in that same coin (ETH on Ethereum, BTC, SOL), so the total stays in one unit.
 */
export function reviewTotals(
  quote: {
    symbol: string
    amount: number
    totalValue: number
    networkFee: number
    networkFeeSymbol: string
    networkFeeValue: number
    fee: { amount: number; value: number } | null
  },
  nativeCoin: boolean
): { sameAsset: boolean; total: number; totalValue: number } {
  const sameAsset = nativeCoin && quote.networkFeeSymbol === quote.symbol
  const total = quote.amount + (quote.fee?.amount ?? 0) + (sameAsset ? quote.networkFee : 0)
  const totalValue = quote.totalValue + (quote.fee?.value ?? 0) + (sameAsset ? quote.networkFeeValue : 0)
  return { sameAsset, total, totalValue }
}

/**
 * The quote's own "doesn’t have enough X" warning, for when the review
 * already says the same about X with a way out, so it isn't said twice.
 */
export function isBalanceWarningFor(warning: string, symbol: string): boolean {
  const m = /doesn’t have enough (\S+)/.exec(warning)
  return !!m && m[1] === symbol
}

const ENS = /^(?:[a-z0-9-]+\.)+eth$/i

const FAMILY_NAME: Record<string, string> = { evm: 'Ethereum-style', utxo: 'Bitcoin', solana: 'Solana', tron: 'Tron', xrp: 'XRP' }

/** A first look only; the main process checks the address properly for its chain. */
export function looksLikeAddress(family: string, text: string): boolean {
  if (family === 'evm') return /^0x[0-9a-fA-F]{40}$/.test(text) || ENS.test(text)
  return /^[0-9A-Za-z]{25,90}$/.test(text)
}

/**
 * Why the recipient can't be right, in words that say what to do. Null when
 * it looks plausible (or is empty). `chainName` is the network being sent on.
 */
export function recipientProblem(family: string, chainName: string, raw: string): string | null {
  const text = raw.trim()
  if (!text) return null
  const evmLike = /^0x/i.test(text)

  if (family === 'evm') {
    if (ENS.test(text)) return null
    if (text.includes('.')) return 'Only ENS names ending in .eth can be looked up. Paste the address instead.'
    if (!evmLike) return `That isn’t an address for ${chainName}. Addresses here start with 0x.`
    const body = text.slice(2)
    if (/[^0-9a-fA-F]/.test(body)) return 'An address uses only 0–9 and a–f after the 0x. Check for a typo.'
    if (body.length < 40) return `Too short: an address is 0x and 40 characters; this has ${body.length}. Paste the whole address.`
    if (body.length > 40) return `Too long: an address is 0x and 40 characters; this has ${body.length}.`
    return null
  }

  const own = FAMILY_NAME[family] ?? chainName
  if (ENS.test(text)) return `ENS names only work on Ethereum-style networks. Paste the ${chainName} address.`
  if (evmLike) return `That’s an Ethereum-style address. ${chainName} can only be sent to a ${own} address.`
  if (/[^0-9A-Za-z]/.test(text)) return `A ${chainName} address has only letters and digits. Check for a stray space or character.`
  if (text.length < 25) return `Too short for a ${chainName} address. Paste the whole address.`
  if (text.length > 90) return `Too long for a ${chainName} address.`
  return null
}

/** An address in groups of four, the way people compare them. Keeps the 0x apart. */
export function addressGroups(address: string): string[] {
  const prefix = /^0x/i.test(address) ? address.slice(0, 2) : ''
  const body = address.slice(prefix.length)
  const groups = prefix ? [prefix] : []
  for (let i = 0; i < body.length; i += 4) groups.push(body.slice(i, i + 4))
  return groups
}

/**
 * Quote warnings about where the money goes, which the user must tick before
 * sending: a lookalike of an address they use, a token's own contract, or an
 * address nothing can spend from. Others (fee guesses, simulation) only inform.
 */
export function isRecipientDanger(warning: string): boolean {
  return /lookalike|looks like .* but it’s a different address|contract itself|Nothing can move funds out of it/i.test(warning)
}
