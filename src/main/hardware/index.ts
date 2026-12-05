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

/** The default path for account `i`: Ledger Live's layout on Ledger, the BIP-44 standard on Trezor. */
export function pathFor(device: HardwareDevice, i: number): string {
  return device === 'ledger' ? `44'/60'/${i}'/0/0` : `44'/60'/0'/0/${i}`
}
