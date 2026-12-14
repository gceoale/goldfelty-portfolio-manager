import { HardwareError } from './index.ts'

/**
 * What went wrong on a Ledger or Trezor, in a sentence a person can act on.
 *
 * The send screen treats any message mentioning a refusal (“declined”,
 * “cancelled” and the like) as the user saying no, so only real refusals use
 * those words.
 */

/** What the device was asked to do, which changes what some answers mean. */
export interface DeviceAction {
  kind: 'address' | 'sign' | 'message'
  /** For `sign`: whether the transaction carries contract data (a token transfer, say). */
  withData?: boolean
}

/** The code the app uses for “the person said no”, as wallets do (EIP-1193). */
export const DECLINED = 4001

const declined = (device: string, action: DeviceAction): HardwareError =>
  new HardwareError(`You declined it on your ${device}.${action.kind === 'sign' ? ' Nothing was sent.' : ''}`, DECLINED)

const linux = (): boolean => process.platform === 'linux'

// ---- Ledger -----------------------------------------------------------------

/**
 * Ledger status words (see StatusCodes in @ledgerhq/errors and the Ethereum
 * app's own codes).
 */
const LEDGER_DECLINED = new Set([
  0x6985, // CONDITIONS_OF_USE_NOT_SATISFIED: the user said no on the device
  0x5501 // USER_REFUSED_ON_DEVICE
])
const LEDGER_LOCKED = new Set([
  0x5515, // LOCKED_DEVICE
  0x6982, // SECURITY_STATUS_NOT_SATISFIED: locked, on older firmware
  0x6b0c // locked, as some firmware reports it to an open app
])
const LEDGER_APP_NOT_OPEN = new Set([
  0x6d00, // INS_NOT_SUPPORTED: another app is open
  0x6e00, // CLA_NOT_SUPPORTED: another app is open
  0x6e01, // CLA_NOT_SUPPORTED_BOOTLOADER: on the dashboard
  0x6511, // no app open (newer firmware)
  0x6a15, // wrong app open (newer firmware)
  0x6d02 // UNKNOWN_APDU: on the dashboard
])
const LEDGER_WRONG_STATE = new Set([
  0x6a80, // INCORRECT_DATA, outside of signing
  0x6a83, // the app isn't in a state to answer
  0xb007 // SW_BAD_STATE
])

const LEDGER_NAMES_DECLINED = new Set(['UserRefusedOnDevice', 'UserRefusedAddress'])
const LEDGER_NAMES_DISCONNECTED = new Set(['DisconnectedDevice', 'DisconnectedDeviceDuringOperation'])
const LEDGER_NAMES_BUSY = new Set(['TransportRaceCondition', 'TransportLocked'])

const hex4 = (n: number): string => `0x${n.toString(16).padStart(4, '0')}`

export function explainLedger(error: unknown, action: DeviceAction): HardwareError {
  if (error instanceof HardwareError) return error
  const e = (error ?? {}) as { statusCode?: unknown; name?: unknown; id?: unknown; message?: unknown }
  const status = typeof e.statusCode === 'number' ? e.statusCode : null
  const name = typeof e.name === 'string' ? e.name : ''
  const id = typeof e.id === 'string' ? e.id : ''
  const message = typeof e.message === 'string' ? e.message : String(error)

  if ((status !== null && LEDGER_DECLINED.has(status)) || LEDGER_NAMES_DECLINED.has(name)) return declined('Ledger', action)

  if ((status !== null && LEDGER_LOCKED.has(status)) || name === 'LockedDeviceError' || name === 'ManagerDeviceLocked') {
    return new HardwareError('Your Ledger is locked. Unlock it with its PIN, then try again.', 'LOCKED')
  }

  // hw-app-eth turns 0x6a80 during signing into EthAppPleaseEnableContractData.
  // A plain ETH transfer never needs blind signing, so only blame it when the
  // transaction carries contract data; otherwise the app didn't understand
  // the transaction, which an update fixes.
  if (action.kind === 'sign' && (name === 'EthAppPleaseEnableContractData' || status === 0x6a80)) {
    return action.withData === false
      ? new HardwareError('Your Ledger couldn’t read this transaction. Update the Ethereum app in Ledger Live, then try again.', 'UPDATE_APP')
      : new HardwareError('Turn on “Blind signing” in the Ethereum app’s settings on your Ledger, then try again.', 'BLIND_SIGNING')
  }

  if (status !== null && LEDGER_APP_NOT_OPEN.has(status)) {
    return new HardwareError('Open the Ethereum app on your Ledger, then try again.', 'APP_NOT_OPEN')
  }

  if ((status !== null && LEDGER_WRONG_STATE.has(status)) || name === 'EthAppPleaseEnableContractData') {
    // Outside signing (the case above), these mean the app wasn't ready.
    return new HardwareError('Your Ledger isn’t ready. Unlock it and open the Ethereum app, then try again.', 'NOT_READY')
  }

  if (LEDGER_NAMES_BUSY.has(name) || id === 'TransportLocked') {
    return new HardwareError('Your Ledger is still busy with an earlier request. Clear it on the device, then try again.', 'BUSY')
  }

  if (LEDGER_NAMES_DISCONNECTED.has(name)) {
    return new HardwareError('Your Ledger was disconnected. Plug it back in, unlock it, then try again.', 'DISCONNECTED')
  }

  if (id === 'NoDevice' || name === 'NoDevice' || /^NoDevice$|no device/i.test(message)) {
    return new HardwareError(
      `Plug in your Ledger, unlock it and open the Ethereum app.${linux() ? ' On Linux, Ledger’s udev rules must be installed first (see support.ledger.com).' : ''}`,
      'NO_DEVICE'
    )
  }

  // node-hid can't open a Ledger it can see: another app has it (Ledger Live
  // holds it while open), or on Linux the udev rules are missing.
  if (/cannot open device|could not open|Unable to open|exclusive access|LIBUSB_ERROR_(ACCESS|BUSY)/i.test(message) || name === 'CantOpenDevice') {
    return new HardwareError(
      linux()
        ? 'Goldfelty can’t reach your Ledger. Close Ledger Live and other wallet apps, and make sure Ledger’s udev rules are installed (see support.ledger.com).'
        : 'Another app is using your Ledger. Close Ledger Live and other wallet apps, then try again.',
      'IN_USE'
    )
  }

  if (status !== null) return new HardwareError(`Your Ledger reported a problem (${hex4(status)}). Unplug it, plug it back in, then try again.`)
  return new HardwareError(`Your Ledger reported a problem: ${message}`)
}

/** Time ran out waiting on the Ledger. */
export function ledgerTimeout(action: DeviceAction): HardwareError {
  return action.kind === 'address'
    ? new HardwareError('No answer from your Ledger. Unplug it, plug it back in, unlock it, then try again.', 'TIMEOUT')
    : new HardwareError('No answer from your Ledger in time. If it still shows the request, clear it there, then try again.', 'TIMEOUT')
}

// ---- Trezor -----------------------------------------------------------------

/** What @trezor/connect returns when a call fails: `code` is one of its ERROR_CODES keys or a device FailureType. */
export interface TrezorFailure {
  message?: string
  code?: string
}

const TREZOR_DECLINED = new Set(['Failure_ActionCancelled', 'Method_Cancel', 'Method_Interrupted', 'Method_PermissionsNotGranted'])
const TREZOR_LOCKED = new Set(['Failure_PinExpected', 'Failure_PinCancelled'])
const TREZOR_BAD_PIN = new Set(['Failure_PinInvalid', 'Failure_PinMismatch'])
const TREZOR_BUSY = new Set(['Device_CallInProgress', 'Failure_Busy', 'Failure_InProgress'])
const TREZOR_GONE = new Set(['Device_NotFound', 'Transport_Missing'])

export function explainTrezor(error: TrezorFailure | null | undefined, action: DeviceAction): HardwareError {
  const code = error?.code ?? ''
  const message = error?.message ?? 'unknown error'

  if (TREZOR_DECLINED.has(code) || /action cancell?ed/i.test(message)) return declined('Trezor', action)
  if (TREZOR_BAD_PIN.has(code)) return new HardwareError('Wrong PIN. Match the keypad to your Trezor’s screen, then try again.', 'BAD_PIN')
  if (TREZOR_LOCKED.has(code)) return new HardwareError('Your Trezor is locked. Unlock it with its PIN, then try again.', 'LOCKED')
  if (code === 'Device_InvalidState') {
    return new HardwareError('That passphrase opens a different wallet from the one you connected. Try again with the same passphrase.', 'BAD_PASSPHRASE')
  }

  if (code === 'Device_FwException') {
    if (/not_installed/.test(message)) return new HardwareError('Your Trezor has no firmware yet. Set it up in Trezor Suite first.', 'FIRMWARE')
    if (/not_compatible/.test(message)) return new HardwareError('Your Trezor’s firmware is newer than this version of Goldfelty supports. Update Goldfelty, then try again.', 'FIRMWARE')
    return new HardwareError('Your Trezor’s firmware is too old. Update it in Trezor Suite, then try again.', 'FIRMWARE')
  }
  if (code === 'Device_ModeException' || code === 'Failure_NotInitialized') {
    if (/bootloader/.test(message)) return new HardwareError('Your Trezor is in update mode. Unplug it, plug it back in, then try again.', 'NOT_READY')
    return new HardwareError('Your Trezor isn’t set up yet. Set it up in Trezor Suite first.', 'NOT_READY')
  }
  if (code === 'Method_DataOverflowModelOne') {
    return new HardwareError('A Trezor Model One can’t sign a transaction with this much data.', 'UNSUPPORTED')
  }

  if (code === 'Device_UsedElsewhere' || /other call in progress|wrong previous session|Unable to open device|LIBUSB_ERROR_(ACCESS|BUSY)/i.test(message)) {
    return new HardwareError(
      linux() && /LIBUSB_ERROR_ACCESS/i.test(message)
        ? 'Goldfelty can’t reach your Trezor. Make sure Trezor’s udev rules are installed (see trezor.io/learn), then try again.'
        : 'Another app is using your Trezor. Close Trezor Suite and other wallet apps, then try again.',
      'IN_USE'
    )
  }
  if (TREZOR_BUSY.has(code)) return new HardwareError('Your Trezor is still busy with an earlier request. Finish it on the device, then try again.', 'BUSY')

  if (code === 'Device_Disconnected' || /disconnected during action|device disconnected/i.test(message)) {
    return new HardwareError('Your Trezor was disconnected. Plug it back in, unlock it, then try again.', 'DISCONNECTED')
  }
  if (TREZOR_GONE.has(code) || /device not found|no device/i.test(message)) {
    return new HardwareError(`Plug in your Trezor and unlock it.${linux() ? ' On Linux, Trezor’s udev rules must be installed first (see trezor.io/learn).' : ''}`, 'NO_DEVICE')
  }

  return new HardwareError(`Your Trezor reported a problem: ${message}`)
}

/** Time ran out waiting on the Trezor. */
export function trezorTimeout(): HardwareError {
  return new HardwareError('No answer from your Trezor in time. Unlock it and confirm on its screen when asked, then try again.', 'TIMEOUT')
}

/** The PIN keypad was closed without a PIN, or nobody answered it. */
export function trezorNoPin(): HardwareError {
  return new HardwareError('No PIN was entered. Unlock your Trezor, then try again.', 'LOCKED')
}
