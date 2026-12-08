import { createRequire } from 'node:module'
import type { Transaction } from 'ethers'
import { HardwareError, pathFor, type HardwareAccount, type HardwareSigner, type RawSignature } from './index.ts'

/**
 * Ledger over USB HID. The libraries load only when a Ledger is used, so they
 * cost nothing at startup. One request reaches the device at a time.
 */

const LEDGER_VENDOR = 0x2c97

// Ledger's ES module builds import files without extensions, which Node
// can't resolve; their CommonJS builds load fine.
const require = createRequire(import.meta.url)

type EthApp = {
  getAddress(path: string, display?: boolean): Promise<{ address: string }>
  clearSignTransaction(path: string, rawTxHex: string, config: Record<string, boolean>, throwOnError?: boolean): Promise<{ r: string; s: string; v: string }>
  signPersonalMessage(path: string, messageHex: string): Promise<{ v: number; r: string; s: string }>
}

let queue: Promise<unknown> = Promise.resolve()

/** Turn the device's status words into something a person can act on. */
function explain(error: unknown): HardwareError {
  const e = error as { statusCode?: number; name?: string; message?: string }
  const status = e.statusCode
  if (status === 0x6985 || status === 0x5501) return new HardwareError('You declined it on your Ledger. Nothing was sent.', 4001)
  if (status === 0x5515 || status === 0x6982) return new HardwareError('Unlock your Ledger with its PIN, then try again.', 'LOCKED')
  if (status === 0x6e00 || status === 0x6d00 || status === 0x6511 || status === 0x6e01) {
    return new HardwareError('Open the Ethereum app on your Ledger, then try again.', 'APP_NOT_OPEN')
  }
  if (status === 0x6a80) return new HardwareError('Turn on “Blind signing” in the Ethereum app’s settings on your Ledger to approve this, then try again.', 'BLIND_SIGNING')
  if (/NoDevice|cannot open device|no device/i.test(`${e.name} ${e.message}`)) {
    return new HardwareError(`Plug in your Ledger and unlock it.${process.platform === 'linux' ? ' On Linux, Ledger’s udev rules must be installed first (see https://support.ledger.com).' : ''}`, 'NO_DEVICE')
  }
  return new HardwareError(`Your Ledger reported a problem: ${e.message ?? String(error)}`)
}

async function withEth<T>(fn: (eth: EthApp) => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const TransportNodeHid = (require('@ledgerhq/hw-transport-node-hid-noevents') as typeof import('@ledgerhq/hw-transport-node-hid-noevents')).default
    const Eth = (require('@ledgerhq/hw-app-eth') as typeof import('@ledgerhq/hw-app-eth')).default
    let transport
    try {
      transport = await TransportNodeHid.open('')
    } catch (error) {
      throw explain(error)
    }
    try {
      return await fn(new Eth(transport) as unknown as EthApp)
    } catch (error) {
      throw error instanceof HardwareError ? error : explain(error)
    } finally {
      await transport.close().catch(() => undefined)
    }
  }
  const next = queue.then(run, run)
  queue = next.catch(() => undefined)
  return next
}

export const ledger: HardwareSigner = {
  async present() {
    try {
      const { default: HID } = await import('node-hid')
      return HID.devices(LEDGER_VENDOR, 0).length > 0
    } catch {
      return false
    }
  },

  async accounts(start, count) {
    return withEth(async (eth) => {
      const out: HardwareAccount[] = []
      for (let i = start; i < start + count; i++) {
        const path = pathFor('ledger', i)
        const { address } = await eth.getAddress(path, false)
        out.push({ address, path })
      }
      return out
    })
  },

  async signTransaction(path: string, tx: Transaction): Promise<RawSignature> {
    // Clear signing for token transfers where Ledger knows the token; blind
    // signing otherwise, which the device asks the user to allow.
    return withEth((eth) => eth.clearSignTransaction(path, tx.unsignedSerialized.slice(2), { erc20: true, externalPlugins: false, nft: false }, false))
  },

  async signMessage(path, messageHex) {
    const { r, s, v } = await withEth((eth) => eth.signPersonalMessage(path, messageHex.replace(/^0x/, '')))
    return `0x${r}${s}${v.toString(16).padStart(2, '0')}`
  }
}
