import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { HDNodeWallet, Transaction, hashMessage, verifyMessage } from 'ethers'
import { describePath, isHardwarePath, listingPaths, pathFor, withDeadline, HardwareError } from '../src/main/hardware/index.ts'
import { explainLedger, explainTrezor, DECLINED } from '../src/main/hardware/errors.ts'
import { createLedger } from '../src/main/hardware/ledger.ts'
import { createTrezor, setTrezorPrompt } from '../src/main/hardware/trezor.ts'

// The real error classes Ledger's libraries throw, so the mapping is tested against what arrives.
const require = createRequire(import.meta.url)
const LE = require('@ledgerhq/errors')
const { EthAppPleaseEnableContractData } = require('@ledgerhq/hw-app-eth/lib/errors')

const PHRASE = 'test test test test test test test test test test test junk'
const keyAt = (path) => HDNodeWallet.fromPhrase(PHRASE, undefined, `m/${path}`)
const FRIEND = '0xde709f2102306220921060314715629080e2fb77'
/** What the send screen takes as the user saying no. Only real refusals may match it. */
const SOUNDS_DECLINED = /reject|denied|cancell?ed|declined/i

const FAST = { quick: 60, answer: 60, grace: 40 }

// ---- paths ------------------------------------------------------------------

test('Ledger lists Ledger Live and legacy (MEW, MyCrypto) accounts in turn; Trezor lists BIP-44', () => {
  assert.deepEqual(
    listingPaths('ledger', 0, 5).map((p) => p.path),
    ["44'/60'/0'/0/0", "44'/60'/0'/0", "44'/60'/1'/0/0", "44'/60'/0'/1", "44'/60'/2'/0/0"]
  )
  // Paging on from where the last page stopped continues the same list.
  assert.deepEqual(
    listingPaths('ledger', 5, 3).map((p) => p.path),
    ["44'/60'/0'/2", "44'/60'/3'/0/0", "44'/60'/0'/3"]
  )
  assert.deepEqual(
    listingPaths('trezor', 2, 2).map((p) => p.path),
    ["44'/60'/0'/0/2", "44'/60'/0'/0/3"]
  )
  assert.equal(pathFor('ledger', 3), "44'/60'/3'/0/0")
  assert.equal(pathFor('trezor', 3), "44'/60'/0'/0/3")
  const all = listingPaths('ledger', 0, 40).map((p) => p.path)
  assert.equal(new Set(all).size, all.length, 'no path listed twice')
})

test('every listed path is one the app accepts, and nothing else is', () => {
  for (const device of ['ledger', 'trezor']) for (const { path } of listingPaths(device, 0, 30)) assert.ok(isHardwarePath(path), path)
  for (const bad of ["m/44'/60'/0'/0/0", "44'/0'/0'/0/0", "44'/60'/1'/2", "44'/60'/0'/0/0/0", "44'/60'/0'", "44'/60'/0'/0/0\n", "44'/60'/12345'/0/0", '', "44'/60'/0'/1'"]) {
    assert.equal(isHardwarePath(bad), false, JSON.stringify(bad))
  }
})

test('paths have plain names', () => {
  assert.equal(describePath("44'/60'/0'/0/0"), 'Ledger Live account 1')
  assert.equal(describePath("44'/60'/4'/0/0"), 'Ledger Live account 5')
  assert.equal(describePath("44'/60'/0'/2"), 'Legacy account 3 (MEW, MyCrypto)')
  assert.equal(describePath("44'/60'/0'/0/7"), 'Account 8')
  // A Trezor's first account shares Ledger Live's first path, but is a plain account there.
  assert.equal(describePath("44'/60'/0'/0/0", 'trezor'), 'Account 1')
  assert.equal(describePath("44'/60'/0'/0/3", 'trezor'), 'Account 4')
})

// ---- Ledger errors ------------------------------------------------------------

const sign = { kind: 'sign', withData: true }
const plainSend = { kind: 'sign', withData: false }
const address = { kind: 'address' }

test('Ledger status words become plain instructions', () => {
  const status = (code, action = address) => explainLedger(new LE.TransportStatusError(code), action)
  assert.equal(status(0x6985, plainSend).code, DECLINED)
  assert.match(status(0x6985, plainSend).message, /declined it on your Ledger\. Nothing was sent/)
  assert.equal(status(0x5501).code, DECLINED)
  assert.doesNotMatch(status(0x6985, { kind: 'message' }).message, /sent/, 'signing in sends nothing anyway')

  // 0x5515 comes out of the library as LockedDeviceError.
  assert.equal(new LE.TransportStatusError(0x5515).name, 'LockedDeviceError')
  for (const code of [0x5515, 0x6982, 0x6b0c]) assert.equal(status(code).code, 'LOCKED', code.toString(16))
  for (const code of [0x6d00, 0x6e00, 0x6e01, 0x6511, 0x6a15]) {
    const e = status(code)
    assert.equal(e.code, 'APP_NOT_OPEN', code.toString(16))
    assert.equal(e.message, 'Open the Ethereum app on your Ledger, then try again.')
  }
  for (const code of [0x6a80, 0x6a83]) assert.equal(status(code).code, 'NOT_READY', code.toString(16))
  assert.match(status(0x6f00).message, /\(0x6f00\)/, 'unknown codes are shown, not hidden')
})

test('blind signing is only blamed when the transaction carries contract data', () => {
  const contractData = new EthAppPleaseEnableContractData('Please enable Blind signing or Contract data in the Ethereum app Settings')
  const blind = explainLedger(contractData, sign)
  assert.equal(blind.code, 'BLIND_SIGNING')
  assert.match(blind.message, /“Blind signing”/)
  assert.equal(explainLedger(new LE.TransportStatusError(0x6a80), sign).code, 'BLIND_SIGNING')
  assert.equal(explainLedger(contractData, plainSend).code, 'UPDATE_APP')
  assert.equal(explainLedger(new LE.TransportStatusError(0x6a80), address).code, 'NOT_READY')
})

test('Ledger connection trouble: unplugged, in use by Ledger Live, busy, missing', () => {
  assert.equal(explainLedger(new LE.DisconnectedDevice(), sign).code, 'DISCONNECTED')
  assert.equal(explainLedger(new LE.DisconnectedDeviceDuringOperation('read error'), sign).code, 'DISCONNECTED')
  assert.equal(explainLedger(new LE.TransportRaceCondition('An action was already pending on the Ledger device. Please deny or reconnect.'), sign).code, 'BUSY')
  assert.equal(explainLedger(new LE.TransportError('Ledger Device is busy (lock signTransaction)', 'TransportLocked'), sign).code, 'BUSY')
  assert.equal(explainLedger(new LE.TransportError('NoDevice', 'NoDevice'), address).code, 'NO_DEVICE')
  // What node-hid throws when another app (Ledger Live) holds the device.
  const held = explainLedger(new TypeError('cannot open device with path IOService:/AppleARMPE/whatever'), address)
  assert.equal(held.code, 'IN_USE')
  if (process.platform !== 'linux') assert.match(held.message, /Close Ledger Live/)
})

test('only a refusal on the device reads as one', () => {
  const ledgerErrors = [
    new LE.TransportStatusError(0x5515), new LE.TransportStatusError(0x6e00), new LE.TransportStatusError(0x6a80), new LE.TransportStatusError(0x6f00),
    new LE.DisconnectedDevice(), new LE.TransportRaceCondition('An action was already pending on the Ledger device. Please deny or reconnect.'),
    new LE.TransportError('NoDevice', 'NoDevice'), new Error('cannot open device with path x'), new EthAppPleaseEnableContractData()
  ]
  for (const e of ledgerErrors) for (const action of [sign, plainSend, address]) {
    const out = explainLedger(e, action)
    assert.notEqual(out.code, DECLINED)
    assert.doesNotMatch(out.message, SOUNDS_DECLINED, out.message)
  }
  const trezorErrors = ['Failure_PinInvalid', 'Failure_PinExpected', 'Failure_PinCancelled', 'Device_InvalidState', 'Device_UsedElsewhere', 'Device_CallInProgress', 'Device_Disconnected', 'Device_NotFound', 'Device_FwException', 'Device_ModeException']
  for (const code of trezorErrors) {
    const out = explainTrezor({ code, message: 'x' }, sign)
    assert.notEqual(out.code, DECLINED, code)
    assert.doesNotMatch(out.message, SOUNDS_DECLINED, code)
  }
})

// ---- Trezor errors ------------------------------------------------------------

test('Trezor Connect codes become plain instructions', () => {
  const t = (code, message = '') => explainTrezor({ code, message }, sign)
  assert.equal(t('Failure_ActionCancelled', 'Action cancelled by user').code, DECLINED)
  assert.equal(t('Method_Cancel', 'Canceled').code, DECLINED)
  assert.equal(t('Failure_PinInvalid', 'PIN invalid').code, 'BAD_PIN')
  assert.equal(t('Failure_PinExpected').code, 'LOCKED')
  assert.equal(t('Failure_PinCancelled').code, 'LOCKED')
  assert.equal(t('Device_InvalidState', 'Passphrase is incorrect').code, 'BAD_PASSPHRASE')
  const suite = t('Device_UsedElsewhere', 'Device is used in another window')
  assert.equal(suite.code, 'IN_USE')
  assert.match(suite.message, /Close Trezor Suite/)
  assert.equal(t('Device_CallInProgress', 'Device call in progress').code, 'BUSY')
  assert.equal(t('Device_Disconnected', 'Device disconnected').code, 'DISCONNECTED')
  assert.equal(t('', 'device disconnected during action').code, 'DISCONNECTED')
  assert.equal(t('Device_NotFound', 'Device not found').code, 'NO_DEVICE')
  const old = t('Device_FwException', 'ui-event_firmware_old')
  assert.equal(old.code, 'FIRMWARE')
  assert.match(old.message, /too old/)
  assert.match(t('Device_FwException', 'ui-event_firmware_not_installed').message, /no firmware/)
  assert.match(t('Device_ModeException', 'ui-event_device_in_bootloader').message, /update mode/)
  assert.match(t('Device_ModeException', 'ui-event_device_not_initialized').message, /set up/)
  assert.match(t('Runtime', 'something odd').message, /Your Trezor reported a problem: something odd/)
})

// ---- deadlines ------------------------------------------------------------------

test('a deadline calls the device off, lets it wind down, then says so', async () => {
  let stopped = false
  let release
  const work = new Promise((_, reject) => (release = reject))
  const late = new HardwareError('late', 'TIMEOUT')
  await assert.rejects(withDeadline(work, 20, () => { stopped = true; release(new Error('interrupted')) }, () => late, 200), (e) => e === late)
  assert.ok(stopped)
  assert.equal(await withDeadline(Promise.resolve(7), 50, () => assert.fail('not stopped'), () => late), 7)
  await assert.rejects(withDeadline(Promise.reject(new Error('own')), 50, () => assert.fail('not stopped'), () => late), /own/)
})

// ---- Ledger, end to end over a fake transport -------------------------------------

/**
 * A Ledger's Ethereum app over a fake USB connection. It derives real
 * addresses from a test phrase and signs with them; `hold` keeps a request
 * waiting the way a person who hasn't pressed anything does.
 */
function fakeLedger({ openError, failWith, hold = false, abortWorks = true } = {}) {
  const log = { opened: 0, closed: 0, aborted: 0, active: 0, maxActive: 0 }
  let pending = null
  const transport = () => {
    let busy = null
    return {
      async close() {
        await busy?.catch(() => undefined) // like the real transport, close waits on any exchange in flight
        log.closed++
      },
      run(fn) {
        log.active++
        log.maxActive = Math.max(log.maxActive, log.active)
        busy = (async () => {
          try {
            if (failWith) throw failWith
            if (hold) await new Promise((_, reject) => (pending = reject))
            return await fn()
          } finally {
            log.active--
          }
        })()
        return busy
      }
    }
  }
  const deps = {
    async open() {
      if (openError) throw openError
      log.opened++
      return transport()
    },
    app: (t) => ({
      getAddress: (path) => t.run(async () => ({ address: keyAt(path).address })),
      clearSignTransaction: (path, raw) =>
        t.run(async () => {
          const sig = keyAt(path).signingKey.sign(Transaction.from(`0x${raw}`).unsignedHash)
          return { r: sig.r.slice(2), s: sig.s.slice(2), v: sig.v.toString(16) }
        }),
      signPersonalMessage: (path, hex) =>
        t.run(async () => {
          const sig = keyAt(path).signingKey.sign(hashMessage(Buffer.from(hex, 'hex')))
          return { r: sig.r.slice(2), s: sig.s.slice(2), v: sig.v }
        })
    }),
    abort() {
      log.aborted++
      if (abortWorks && pending) pending(new LE.DisconnectedDevice())
    },
    present: async () => true,
    timeouts: FAST
  }
  return { deps, log, release: () => (hold = false) }
}

test('Ledger accounts come from both layouts, labelled, each on the path that derives it', async () => {
  const { deps, log } = fakeLedger()
  const ledger = createLedger(deps)
  const list = await ledger.accounts(0, 4)
  assert.deepEqual(list.map((a) => a.path), ["44'/60'/0'/0/0", "44'/60'/0'/0", "44'/60'/1'/0/0", "44'/60'/0'/1"])
  assert.deepEqual(list.map((a) => a.label), ['Ledger Live account 1', 'Legacy account 1 (MEW, MyCrypto)', 'Ledger Live account 2', 'Legacy account 2 (MEW, MyCrypto)'])
  for (const a of list) assert.equal(a.address, keyAt(a.path).address)
  assert.equal(log.closed, log.opened, 'every connection closed')
})

test('a Ledger that never answers times out, and the next request still gets through', async () => {
  const fake = fakeLedger({ hold: true })
  const ledger = createLedger(fake.deps)
  const tx = Transaction.from({ type: 2, chainId: 1, nonce: 0, to: FRIEND, value: 1n, gasLimit: 21000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n })
  await assert.rejects(ledger.signTransaction("44'/60'/0'/0/0", tx), (e) => {
    assert.equal(e.code, 'TIMEOUT')
    assert.match(e.message, /^No answer from your Ledger/)
    assert.doesNotMatch(e.message, SOUNDS_DECLINED)
    return true
  })
  assert.equal(fake.log.aborted, 1, 'the wait on the device was interrupted')
  assert.equal(fake.log.closed, 1, 'and the connection closed')
  fake.release()
  const sig = await ledger.signMessage("44'/60'/0'/0/0", `0x${Buffer.from('hi').toString('hex')}`)
  assert.equal(verifyMessage('hi', sig), keyAt("44'/60'/0'/0/0").address)
})

test('even if the device can’t be interrupted, the queue moves on', async () => {
  const fake = fakeLedger({ hold: true, abortWorks: false })
  const ledger = createLedger(fake.deps)
  const started = Date.now()
  await assert.rejects(ledger.accounts(0, 1), (e) => e.code === 'TIMEOUT')
  assert.ok(Date.now() - started < 1000)
  fake.release()
  const [a] = await ledger.accounts(0, 1)
  assert.equal(a.address, keyAt("44'/60'/0'/0/0").address)
})

test('Ledger requests never overlap on the device', async () => {
  const { deps, log } = fakeLedger()
  const ledger = createLedger(deps)
  await Promise.all([ledger.accounts(0, 2), ledger.accounts(2, 2), ledger.signMessage("44'/60'/0'/1", '0x6869')])
  assert.equal(log.maxActive, 1)
  assert.equal(log.closed, 3)
})

test('Ledger failures reach the app in plain words', async () => {
  const held = createLedger(fakeLedger({ openError: new TypeError('cannot open device with path x') }).deps)
  await assert.rejects(held.accounts(0, 1), (e) => e.code === 'IN_USE')
  const locked = createLedger(fakeLedger({ failWith: new LE.TransportStatusError(0x5515) }).deps)
  await assert.rejects(locked.accounts(0, 1), (e) => e.code === 'LOCKED')
  const refused = fakeLedger({ failWith: new LE.TransportStatusError(0x6985) })
  const tx = Transaction.from({ type: 0, chainId: 1, nonce: 0, to: FRIEND, value: 1n, gasLimit: 21000n, gasPrice: 1n })
  await assert.rejects(createLedger(refused.deps).signTransaction("44'/60'/0'/0/0", tx), (e) => e.code === DECLINED)
  assert.equal(refused.log.closed, 1)
  // Blind signing is only blamed for a transaction with data.
  const blind = fakeLedger({ failWith: new EthAppPleaseEnableContractData() })
  const withData = Transaction.from({ ...tx.toJSON(), data: '0xa9059cbb' + '0'.repeat(128) })
  await assert.rejects(createLedger(blind.deps).signTransaction("44'/60'/0'/0/0", withData), (e) => e.code === 'BLIND_SIGNING')
  await assert.rejects(createLedger(blind.deps).signTransaction("44'/60'/0'/0/0", tx), (e) => e.code === 'UPDATE_APP')
})

// ---- Trezor, end to end over a fake Connect -------------------------------------

function fakeConnect({ fail, hold = false, askPin = false, initError } = {}) {
  const log = { inits: 0, cancels: [], responses: [], calls: [] }
  let ui = null
  let pending = null
  let resume = null
  const respond = (payload) =>
    new Promise((resolve) => {
      pending = resolve
      const go = () => {
        if (fail) return resolve({ success: false, error: fail })
        if (!hold) resolve({ success: true, payload })
      }
      if (askPin) ui({ type: 'ui-request_pin' })
      else go()
      resume = go
    })
  const T = {
    async init() {
      log.inits++
      if (initError && log.inits === 1) throw initError
    },
    on: (event, cb) => event === 'UI_EVENT' && (ui = cb),
    uiResponse(r) {
      log.responses.push(r)
      if (r.type === 'ui-receive_pin') {
        askPin = false
        resume()
      }
    },
    cancel(reason) {
      log.cancels.push(reason)
      pending?.({ success: false, error: { code: 'Method_Cancel', message: 'Canceled' } })
    },
    ethereumGetAddress({ bundle }) {
      log.calls.push(bundle.map((b) => b.path))
      return respond(bundle.map((b) => ({ address: keyAt(b.path.slice(2)).address, serializedPath: b.path })))
    },
    ethereumSignTransaction({ path, transaction }) {
      log.calls.push([path, transaction])
      return respond({ v: '0x1', r: '0x' + '1'.repeat(64), s: '0x' + '2'.repeat(64) })
    },
    ethereumSignMessage({ path }) {
      log.calls.push([path])
      return respond({ signature: 'ab'.repeat(65) })
    }
  }
  return { deps: { load: async () => T, present: async () => true, timeouts: FAST }, log, release: () => (hold = false) }
}

test('Trezor accounts use BIP-44 paths, with labels', async () => {
  const fake = fakeConnect()
  const list = await createTrezor(fake.deps).accounts(0, 3)
  assert.deepEqual(fake.log.calls[0], ["m/44'/60'/0'/0/0", "m/44'/60'/0'/0/1", "m/44'/60'/0'/0/2"])
  assert.deepEqual(list.map((a) => a.path), ["44'/60'/0'/0/0", "44'/60'/0'/0/1", "44'/60'/0'/0/2"])
  assert.equal(list[2].label, 'Account 3')
  for (const a of list) assert.equal(a.address, keyAt(a.path).address)
})

test('a Trezor that never answers is cancelled, and the next request still gets through', async () => {
  const fake = fakeConnect({ hold: true })
  const trezor = createTrezor(fake.deps)
  await assert.rejects(trezor.signMessage("44'/60'/0'/0/0", '0x6869'), (e) => {
    assert.equal(e.code, 'TIMEOUT')
    assert.match(e.message, /^No answer from your Trezor/)
    return true
  })
  assert.deepEqual(fake.log.cancels, ['timeout'])
  fake.release()
  assert.equal(await trezor.signMessage("44'/60'/0'/0/0", '0x6869'), '0x' + 'ab'.repeat(65))
})

test('Trezor PIN: answered on the keypad, or called off without spending an attempt', async (t) => {
  t.after(() => setTrezorPrompt(async () => null))
  setTrezorPrompt(async () => '3719')
  const ok = fakeConnect({ askPin: true })
  await createTrezor(ok.deps).accounts(0, 1)
  assert.deepEqual(ok.log.responses, [{ type: 'ui-receive_pin', payload: '3719' }])

  setTrezorPrompt(async () => null)
  const none = fakeConnect({ askPin: true })
  await assert.rejects(createTrezor(none.deps).accounts(0, 1), (e) => {
    assert.equal(e.code, 'LOCKED')
    assert.match(e.message, /No PIN was entered/)
    return true
  })
  assert.deepEqual(none.log.responses, [], 'no empty PIN was sent to the device')
  assert.deepEqual(none.log.cancels, ['no-pin'])
})

test('Trezor failures reach the app in plain words', async () => {
  const suite = createTrezor(fakeConnect({ fail: { code: 'Device_UsedElsewhere', message: 'Device is used in another window' } }).deps)
  await assert.rejects(suite.accounts(0, 1), (e) => e.code === 'IN_USE')
  const no = createTrezor(fakeConnect({ fail: { code: 'Failure_ActionCancelled', message: 'Action cancelled by user' } }).deps)
  const tx = Transaction.from({ type: 2, chainId: 1, nonce: 0, to: FRIEND, value: 1n, gasLimit: 21000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n })
  await assert.rejects(no.signTransaction("44'/60'/0'/0/0", tx), (e) => e.code === DECLINED && /Nothing was sent/.test(e.message))
  const old = createTrezor(fakeConnect({ fail: { code: 'Device_FwException', message: 'ui-event_firmware_old' } }).deps)
  await assert.rejects(old.accounts(0, 1), (e) => e.code === 'FIRMWARE')
})

test('Trezor Connect that failed to start is started again next time', async () => {
  const fake = fakeConnect({ initError: Object.assign(new Error('Transport is missing'), { code: 'Transport_Missing' }) })
  const trezor = createTrezor(fake.deps)
  await assert.rejects(trezor.accounts(0, 1), (e) => e.code === 'NO_DEVICE')
  const [a] = await trezor.accounts(0, 1)
  assert.equal(a.address, keyAt("44'/60'/0'/0/0").address)
  assert.equal(fake.log.inits, 2)
})

