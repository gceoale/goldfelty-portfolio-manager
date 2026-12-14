import { Signature, Transaction, getAddress } from 'ethers'

/**
 * Hardware wallets plugged into this computer, used directly over USB.
 *
 * The key never leaves the device. Goldfelty builds each transaction, the
 * device shows it and signs it once the user confirms on its screen, and
 * Goldfelty broadcasts what comes back. Ethereum and every EVM network share
 * one address per account.
 */

export type HardwareDevice = 'ledger' | 'trezor'

export const HARDWARE_NAMES: Record<HardwareDevice, string> = { ledger: 'Ledger', trezor: 'Trezor' }

export interface HardwareAccount {
  address: string
  /** BIP-32 path, e.g. "44'/60'/0'/0/0". */
  path: string
  /** What to call it, e.g. “Ledger Live account 1”. */
  label?: string
}

export interface RawSignature {
  r: string
  s: string
  /** As the device returns it; only used to narrow the recovery id. */
  v?: string | number
}

export interface HardwareSigner {
  /** Whether a device of this kind is plugged in. Cheap; no prompts. */
  present(): Promise<boolean>
  accounts(start: number, count: number): Promise<HardwareAccount[]>
  signTransaction(path: string, tx: Transaction): Promise<RawSignature>
  /** personal_sign over `messageHex` (0x-prefixed); returns a 65-byte 0x signature. */
  signMessage(path: string, messageHex: string): Promise<string>
}

/** A hardware failure in words the app can show, with a code the send screen understands. */
export class HardwareError extends Error {
  readonly code: string | number
  constructor(message: string, code: string | number = 'HARDWARE') {
    super(message)
    this.code = code
  }
}

const strip0x = (h: string): string => (h.startsWith('0x') ? h.slice(2) : h)
const pad64 = (h: string): string => `0x${strip0x(h).padStart(64, '0')}`

/**
 * Attach the device's signature to `tx`, and check it really is `from`'s.
 *
 * Devices report v in different shapes (parity, 27/28, EIP-155, or EIP-155
 * cut to one byte by older Ledger apps), so rather than decode v the
 * recovery id is the one that gives back the sender. A signature that
 * recovers to anyone else is refused.
 */
export function attachSignature(tx: Transaction, sig: RawSignature, from: string): Transaction {
  const want = getAddress(from)
  for (const yParity of [0, 1] as const) {
    const candidate = tx.clone()
    candidate.signature = Signature.from({ r: pad64(sig.r), s: pad64(sig.s), yParity })
    if (candidate.from && getAddress(candidate.from) === want) return candidate
  }
  throw new HardwareError('The device signed for a different account than the one chosen. Nothing was sent.', 'KEY_MISMATCH')
}

/**
 * Derivation paths. Ledger Live puts each account on its own branch
 * (44'/60'/i'/0/0); MyEtherWallet and MyCrypto used Ledger's older layout
 * (44'/60'/0'/i); Trezor Suite and most wallets use the BIP-44 standard
 * (44'/60'/0'/0/i). The first Ledger Live account and the first BIP-44
 * account are the same address.
 */
export type PathScheme = 'ledger-live' | 'legacy' | 'bip44'

export function pathOf(scheme: PathScheme, i: number): string {
  if (scheme === 'ledger-live') return `44'/60'/${i}'/0/0`
  if (scheme === 'legacy') return `44'/60'/0'/${i}`
  return `44'/60'/0'/0/${i}`
}

/** The default path for account `i`: Ledger Live's layout on Ledger, the BIP-44 standard on Trezor. */
export function pathFor(device: HardwareDevice, i: number): string {
  return pathOf(device === 'ledger' ? 'ledger-live' : 'bip44', i)
}

/**
 * The paths to list, as positions `start` to `start + count - 1` of one
 * endless list, so the app can keep asking for more. A Ledger alternates
 * Ledger Live accounts with legacy (MEW, MyCrypto) ones, so either kind of
 * user finds their funds on the first page; a Trezor lists BIP-44 accounts.
 */
export function listingPaths(device: HardwareDevice, start: number, count: number): Array<{ path: string; scheme: PathScheme; index: number }> {
  return Array.from({ length: count }, (_, k) => {
    const n = start + k
    if (device === 'trezor') return { path: pathOf('bip44', n), scheme: 'bip44' as const, index: n }
    const scheme: PathScheme = n % 2 === 0 ? 'ledger-live' : 'legacy'
    const index = Math.floor(n / 2)
    return { path: pathOf(scheme, index), scheme, index }
  })
}

/** Whether `path` is an Ethereum account path in one of the layouts above (no "m/"). */
export function isHardwarePath(path: string): boolean {
  return /^44'\/60'\/\d{1,4}'\/0\/\d{1,4}$/.test(path) || /^44'\/60'\/0'\/\d{1,4}$/.test(path)
}

/** A short name for an account path, e.g. “Ledger Live account 2” or “Legacy account 1 (MEW, MyCrypto)”. */
export function describePath(path: string, device: HardwareDevice = 'ledger'): string {
  // Trezor uses the BIP-44 standard throughout; its first account shares
  // Ledger Live's first path, so it must not be called a Ledger Live account.
  if (device === 'trezor') {
    const standard = /^44'\/60'\/0'\/0\/(\d+)$/.exec(path)
    return standard ? `Account ${Number(standard[1]) + 1}` : path
  }
  const legacy = /^44'\/60'\/0'\/(\d+)$/.exec(path)
  if (legacy) return `Legacy account ${Number(legacy[1]) + 1} (MEW, MyCrypto)`
  const live = /^44'\/60'\/(\d+)'\/0\/0$/.exec(path)
  if (live) return `Ledger Live account ${Number(live[1]) + 1}`
  const bip44 = /^44'\/60'\/0'\/0\/(\d+)$/.exec(path)
  if (bip44) return `Account ${Number(bip44[1]) + 1}`
  return path
}

/**
 * How long to wait. A person reading a transaction on a small screen gets
 * two minutes; a device asked something it answers by itself (an address,
 * without showing it) gets thirty seconds.
 */
export const ANSWER_TIMEOUT_MS = 120_000
export const QUICK_TIMEOUT_MS = 30_000
/** After giving up, how long to let the device's library tidy up before moving on regardless. */
export const CLEANUP_GRACE_MS = 5_000

/** Wait for `promise`, but at most `ms`. Never rejects. */
export async function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([promise.then(noop, noop), new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))])
  clearTimeout(timer)
}

const noop = (): void => undefined

/**
 * Wait for `work`, but at most `ms`. When time runs out, `stop` is called to
 * call the device off, `work` gets a short grace period to wind down (so the
 * USB connection is free for the next attempt), and `late()` is thrown.
 */
export async function withDeadline<T>(work: Promise<T>, ms: number, stop: () => unknown, late: () => HardwareError, grace = CLEANUP_GRACE_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = Symbol('expired')
  const clock = new Promise<typeof expired>((resolve) => (timer = setTimeout(() => resolve(expired), ms)))
  try {
    const first = await Promise.race([work, clock])
    if (first !== expired) return first as T
  } finally {
    clearTimeout(timer)
  }
  try {
    await stop()
  } catch {
    // Calling it off is best effort; the grace period below still applies.
  }
  await settleWithin(work, grace)
  throw late()
}
