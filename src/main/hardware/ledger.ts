import { createRequire } from 'node:module'
import type { Transaction } from 'ethers'
import {
  ANSWER_TIMEOUT_MS,
  CLEANUP_GRACE_MS,
  QUICK_TIMEOUT_MS,
  describePath,
  listingPaths,
  settleWithin,
  withDeadline,
  type HardwareAccount,
  type HardwareSigner,
  type RawSignature
} from './index.ts'
import { explainLedger, ledgerTimeout, type DeviceAction } from './errors.ts'

/**
 * Ledger over USB HID. The libraries load only when a Ledger is used, so they
 * cost nothing at startup. One request reaches the device at a time, each on
 * a freshly opened connection that is closed afterwards, so a request that
 * failed or ran out of time never blocks the next one.
 */

const LEDGER_VENDOR = 0x2c97

// Ledger's ES module builds import files without extensions, which Node
// can't resolve; their CommonJS builds load fine.
const require = createRequire(import.meta.url)

export type EthApp = {
  getAddress(path: string, display?: boolean): Promise<{ address: string }>
  clearSignTransaction(path: string, rawTxHex: string, config: Record<string, boolean>, throwOnError?: boolean): Promise<{ r: string; s: string; v: string }>
  signPersonalMessage(path: string, messageHex: string): Promise<{ v: number; r: string; s: string }>
}

/** The part of a Ledger transport this file uses. */
export interface LedgerTransport {
  close(): Promise<void>
}

export interface LedgerDeps {
  /** Open the first Ledger found. */
  open(): Promise<LedgerTransport>
  /** The Ethereum app's API over that connection. */
  app(transport: LedgerTransport): EthApp
  /** Stop waiting on the device's answer, so the connection can close. */
  abort(transport: LedgerTransport): void
  present(): Promise<boolean>
  timeouts?: { quick?: number; answer?: number; grace?: number }
}

const realDeps: LedgerDeps = {
  async open() {
    const TransportNodeHid = (require('@ledgerhq/hw-transport-node-hid-noevents') as typeof import('@ledgerhq/hw-transport-node-hid-noevents')).default
    return TransportNodeHid.open('')
  },
  app(transport) {
    const Eth = (require('@ledgerhq/hw-app-eth') as typeof import('@ledgerhq/hw-app-eth')).default
    return new Eth(transport as never) as unknown as EthApp
  },
  abort(transport) {
    // TransportNodeHid waits on node-hid's read. Pausing the HID device
    // interrupts that read; the pending exchange then fails and releases the
    // transport's busy lock, which close() would otherwise wait on forever.
    ;(transport as { device?: { pause?: () => void } }).device?.pause?.()
  },
  async present() {
    try {
      const { default: HID } = await import('node-hid')
      return HID.devices(LEDGER_VENDOR, 0).length > 0
    } catch {
      return false
    }
  }
}

export function createLedger(deps: LedgerDeps = realDeps): HardwareSigner {
  const quick = deps.timeouts?.quick ?? QUICK_TIMEOUT_MS
  const answer = deps.timeouts?.answer ?? ANSWER_TIMEOUT_MS
  const grace = deps.timeouts?.grace ?? CLEANUP_GRACE_MS
  let queue: Promise<unknown> = Promise.resolve()

  function withEth<T>(action: DeviceAction, fn: (eth: EthApp) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      let transport: LedgerTransport
      try {
        transport = await deps.open()
      } catch (error) {
        throw explainLedger(error, action)
      }
      try {
        const work = Promise.resolve().then(() => fn(deps.app(transport)))
        const ms = action.kind === 'address' ? quick : answer
        return await withDeadline(work, ms, () => deps.abort(transport), () => ledgerTimeout(action), grace)
      } catch (error) {
        throw explainLedger(error, action)
      } finally {
        // close() waits for any exchange still in flight; don't let a stuck
        // one hold up the queue.
        await settleWithin(Promise.resolve().then(() => transport.close()), grace)
      }
    }
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  return {
    present: () => deps.present(),

    async accounts(start, count) {
      return withEth({ kind: 'address' }, async (eth) => {
        const out: HardwareAccount[] = []
        for (const { path } of listingPaths('ledger', start, count)) {
          const { address } = await eth.getAddress(path, false)
          out.push({ address, path, label: describePath(path) })
        }
        return out
      })
    },

    async signTransaction(path: string, tx: Transaction): Promise<RawSignature> {
      // Clear signing for token transfers where Ledger knows the token; blind
      // signing otherwise, which the device asks the user to allow.
      const withData = !!tx.data && tx.data !== '0x'
      return withEth({ kind: 'sign', withData }, (eth) =>
        eth.clearSignTransaction(path, tx.unsignedSerialized.slice(2), { erc20: true, externalPlugins: false, nft: false }, false)
      )
    },

    async signMessage(path, messageHex) {
      const { r, s, v } = await withEth({ kind: 'message' }, (eth) => eth.signPersonalMessage(path, messageHex.replace(/^0x/, '')))
      return `0x${r}${s}${v.toString(16).padStart(2, '0')}`
    }
  }
}

export const ledger: HardwareSigner = createLedger()
