import type { Transaction } from 'ethers'
import { HardwareError, pathFor, type HardwareAccount, type HardwareSigner, type RawSignature } from './index.ts'

/**
 * Trezor over USB, through Trezor's own Connect library running inside the
 * app (Trezor Bridge if it's running, direct USB otherwise). Loaded only
 * when a Trezor is used.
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
type Err = { success: false; error: { message: string; code?: string } }
type Connect = {
  init(settings: Record<string, unknown>): Promise<void>
  on(event: string, cb: (e: { type: string; payload?: unknown }) => void): void
  uiResponse(response: { type: string; payload: unknown }): void
  ethereumGetAddress(params: { bundle: Array<{ path: string; showOnTrezor: boolean }> }): Promise<Ok<Array<{ address: string; serializedPath: string }>> | Err>
  ethereumSignTransaction(params: { path: string; transaction: Record<string, unknown> }): Promise<Ok<{ v: string; r: string; s: string }> | Err>
  ethereumSignMessage(params: { path: string; message: string; hex: boolean }): Promise<Ok<{ signature: string }> | Err>
}

let ready: Promise<Connect> | null = null

function connect(): Promise<Connect> {
  ready ??= (async () => {
    const mod = (await import('@trezor/connect')) as unknown as { default: Connect }
    const T = mod.default
    await T.init({
      manifest: { appName: 'Goldfelty', appUrl: 'https://goldfelty.com', email: 'support@goldfelty.com' },
      lazyLoad: false,
      debug: false
    })
    T.on('UI_EVENT', (event) => {
      if (event.type === 'ui-request_pin') {
        void ask({ kind: 'pin' }).then((pin) => T.uiResponse({ type: 'ui-receive_pin', payload: pin ?? '' }))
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

function fail(error: Err['error']): HardwareError {
  const text = `${error?.message ?? 'unknown error'} ${error?.code ?? ''}`
  if (/cancel|denied|rejected|Action cancelled/i.test(text)) return new HardwareError('You declined it on your Trezor. Nothing was sent.', 4001)
  if (/PIN/i.test(text)) return new HardwareError('The PIN wasn’t accepted. Try again.', 'BAD_PIN')
  if (/device not found|Device_NotFound|no device|Device disconnected|Transport/i.test(text)) return new HardwareError(`Plug in your Trezor and unlock it.${process.platform === 'linux' ? ' On Linux, Trezor’s udev rules must be installed first (see https://trezor.io/learn).' : ''}`, 'NO_DEVICE')
  return new HardwareError(`Your Trezor reported a problem: ${text}`)
}

const hex = (n: bigint | null | undefined): string => `0x${(n ?? 0n).toString(16)}`

export const trezor: HardwareSigner = {
  async present() {
    try {
      const usb = (await import('usb')) as unknown as { getDeviceList(): Array<{ deviceDescriptor: { idVendor: number; idProduct: number } }> }
      return usb.getDeviceList().some((d) => (d.deviceDescriptor.idVendor === 0x1209 && d.deviceDescriptor.idProduct === 0x53c1) || d.deviceDescriptor.idVendor === 0x534c)
    } catch {
      // No USB access from here (Trezor Bridge may still reach it).
      return false
    }
  },

  async accounts(start, count) {
    const T = await connect()
    const bundle = Array.from({ length: count }, (_, i) => ({ path: `m/${pathFor('trezor', start + i)}`, showOnTrezor: false }))
    const res = await T.ethereumGetAddress({ bundle })
    if (!res.success) throw fail(res.error)
    return res.payload.map((a, i): HardwareAccount => ({ address: a.address, path: pathFor('trezor', start + i) }))
  },

  async signTransaction(path: string, tx: Transaction): Promise<RawSignature> {
    const T = await connect()
    const base = { to: tx.to, value: hex(tx.value), gasLimit: hex(tx.gasLimit), nonce: hex(BigInt(tx.nonce)), data: tx.data || '0x', chainId: Number(tx.chainId) }
    const transaction =
      tx.type === 2
        ? { ...base, maxFeePerGas: hex(tx.maxFeePerGas), maxPriorityFeePerGas: hex(tx.maxPriorityFeePerGas) }
        : { ...base, gasPrice: hex(tx.gasPrice) }
    const res = await T.ethereumSignTransaction({ path: `m/${path}`, transaction })
    if (!res.success) throw fail(res.error)
    return res.payload
  },

  async signMessage(path, messageHex) {
    const T = await connect()
    const res = await T.ethereumSignMessage({ path: `m/${path}`, message: messageHex.replace(/^0x/, ''), hex: true })
    if (!res.success) throw fail(res.error)
    const sig = res.payload.signature
    return sig.startsWith('0x') ? sig : `0x${sig}`
  }
}
