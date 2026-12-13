import type { Transaction } from 'ethers'
import {
  ANSWER_TIMEOUT_MS,
  CLEANUP_GRACE_MS,
  HardwareError,
  describePath,
  listingPaths,
  withDeadline,
  type HardwareAccount,
  type HardwareSigner,
  type RawSignature
} from './index.ts'
import { explainTrezor, trezorNoPin, trezorTimeout, type DeviceAction, type TrezorFailure } from './errors.ts'

/**
 * Trezor over USB, through Trezor's own Connect library running inside the
 * app (Trezor Bridge if it's running, direct USB otherwise). Loaded only
 * when a Trezor is used. One request reaches the device at a time.
 */

/** Questions only the person at the computer can answer. */
export type TrezorPrompt = { kind: 'pin' }

type Ask = (prompt: TrezorPrompt) => Promise<string | null>
let ask: Ask = async () => null

/** How the app asks for a Trezor One's PIN (entered on a scrambled keypad matching the device). */
export function setTrezorPrompt(fn: Ask): void {
  ask = fn
}

type Ok<T> = { success: true; payload: T }
type Err = { success: false; error?: TrezorFailure; payload?: TrezorFailure }
export type TrezorConnect = {
  init(settings: Record<string, unknown>): Promise<void>
  on(event: string, cb: (e: { type: string; payload?: unknown }) => void): void
  uiResponse(response: { type: string; payload: unknown }): void
  cancel(reason?: string): void
  ethereumGetAddress(params: { bundle: Array<{ path: string; showOnTrezor: boolean }> }): Promise<Ok<Array<{ address: string; serializedPath: string }>> | Err>
  ethereumSignTransaction(params: { path: string; transaction: Record<string, unknown> }): Promise<Ok<{ v: string; r: string; s: string }> | Err>
  ethereumSignMessage(params: { path: string; message: string; hex: boolean }): Promise<Ok<{ signature: string }> | Err>
}

export interface TrezorDeps {
  /** Load Trezor Connect (not yet initialised). */
  load(): Promise<TrezorConnect>
  present(): Promise<boolean>
  timeouts?: { answer?: number; grace?: number }
}

const realDeps: TrezorDeps = {
  async load() {
    const mod = (await import('@trezor/connect')) as unknown as { default: TrezorConnect }
    return mod.default
  },
  async present() {
    try {
      const usb = (await import('usb')) as unknown as { getDeviceList(): Array<{ deviceDescriptor: { idVendor: number; idProduct: number } }> }
      return usb.getDeviceList().some((d) => (d.deviceDescriptor.idVendor === 0x1209 && d.deviceDescriptor.idProduct === 0x53c1) || d.deviceDescriptor.idVendor === 0x534c)
    } catch {
      // No USB access from here (Trezor Bridge may still reach it).
      return false
    }
  }
}

/** Connect 10 reports failures as `error: { message, code }`; earlier versions as `payload: { error, code }`. */
function failureOf(res: Err): TrezorFailure {
  const p = (res.error ?? res.payload ?? {}) as TrezorFailure & { error?: string }
  return { message: p.message ?? p.error, code: p.code }
}

const hex = (n: bigint | null | undefined): string => `0x${(n ?? 0n).toString(16)}`

export function createTrezor(deps: TrezorDeps = realDeps): HardwareSigner {
  const answer = deps.timeouts?.answer ?? ANSWER_TIMEOUT_MS
  const grace = deps.timeouts?.grace ?? CLEANUP_GRACE_MS
  let ready: Promise<TrezorConnect> | null = null
  let queue: Promise<unknown> = Promise.resolve()
  /** Set while a call runs: whether it was called off for want of a PIN. */
  let current: { noPin: boolean } | null = null

  function connect(): Promise<TrezorConnect> {
    ready ??= (async () => {
      const T = await deps.load()
      try {
        await T.init({
          manifest: { appName: 'Goldfelty', appUrl: 'https://goldfelty.com', email: 'support@goldfelty.com' },
          lazyLoad: false,
          debug: false
        })
      } catch (error) {
        // A retry after a failed first attempt can find it already running.
        if ((error as TrezorFailure)?.code !== 'Init_AlreadyInitialized') throw error
      }
      T.on('UI_EVENT', (event) => {
        if (event.type === 'ui-request_pin') {
          const call = current
          void ask({ kind: 'pin' })
            .catch(() => null)
            .then((pin) => {
              if (pin) return T.uiResponse({ type: 'ui-receive_pin', payload: pin })
              // An empty PIN would count as a wrong one on the device; call it off instead.
              if (call) call.noPin = true
              T.cancel('no-pin')
            })
        } else if (event.type === 'ui-request_passphrase') {
          // The standard wallet. A hidden wallet's passphrase is typed on the
          // device where it can be, never in this app.
          T.uiResponse({ type: 'ui-receive_passphrase', payload: { value: '', passphraseOnDevice: false, save: true } })
        }
      })
      return T
    })().catch((error) => {
      ready = null
      throw error
    })
    return ready
  }

  /** Run one Connect call: one at a time, with a deadline, failures in plain words. */
  function call<T>(action: DeviceAction, fn: (T: TrezorConnect) => Promise<Ok<T> | Err>): Promise<T> {
    const run = async (): Promise<T> => {
      let T: TrezorConnect
      try {
        T = await connect()
      } catch (error) {
        throw explainTrezor(error as TrezorFailure, action)
      }
      const state = { noPin: false }
      current = state
      try {
        const res = await withDeadline(
          Promise.resolve().then(() => fn(T)),
          answer,
          // Cancel tells the device to drop the request and frees Connect for the next call.
          () => T.cancel('timeout'),
          () => trezorTimeout(),
          grace
        )
        if (res.success) return res.payload
        if (state.noPin) throw trezorNoPin()
        throw explainTrezor(failureOf(res), action)
      } finally {
        if (current === state) current = null
      }
    }
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  return {
    present: () => deps.present(),

    async accounts(start, count) {
      // No timeout difference here: a locked Trezor asks for its PIN first.
      const paths = listingPaths('trezor', start, count)
      const payload = await call({ kind: 'address' }, (T) => T.ethereumGetAddress({ bundle: paths.map((p) => ({ path: `m/${p.path}`, showOnTrezor: false })) }))
      if (!Array.isArray(payload) || payload.length !== paths.length) throw new HardwareError('Your Trezor gave an unexpected answer. Try again.')
      return payload.map((a, i): HardwareAccount => ({ address: a.address, path: paths[i].path, label: describePath(paths[i].path, 'trezor') }))
    },

    async signTransaction(path: string, tx: Transaction): Promise<RawSignature> {
      const base = { to: tx.to, value: hex(tx.value), gasLimit: hex(tx.gasLimit), nonce: hex(BigInt(tx.nonce)), data: tx.data || '0x', chainId: Number(tx.chainId) }
      const transaction =
        tx.type === 2
          ? { ...base, maxFeePerGas: hex(tx.maxFeePerGas), maxPriorityFeePerGas: hex(tx.maxPriorityFeePerGas) }
          : { ...base, gasPrice: hex(tx.gasPrice) }
      const withData = !!tx.data && tx.data !== '0x'
      return call({ kind: 'sign', withData }, (T) => T.ethereumSignTransaction({ path: `m/${path}`, transaction }))
    },

    async signMessage(path, messageHex) {
      const payload = await call({ kind: 'message' }, (T) => T.ethereumSignMessage({ path: `m/${path}`, message: messageHex.replace(/^0x/, ''), hex: true }))
      const sig = payload.signature
      return sig.startsWith('0x') ? sig : `0x${sig}`
    }
  }
}

export const trezor: HardwareSigner = createTrezor()
