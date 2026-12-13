import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { HDNodeWallet, Transaction, Wallet as EthersWallet, verifyMessage } from 'ethers'
import { ConnectionManager } from '../src/main/connections/index.ts'
import { attachSignature, isHardwarePath } from '../src/main/hardware/index.ts'
import { createLedger } from '../src/main/hardware/ledger.ts'
import { Store } from '../src/main/store.ts'
import { disposeProviders, useOnlyCustomEndpointsForTests } from '../src/main/rpc.ts'

useOnlyCustomEndpointsForTests(true)
test.after(() => disposeProviders())

const KEY = new EthersWallet('0x' + '11'.repeat(32))
const OTHER = new EthersWallet('0x' + '22'.repeat(32))
const FRIEND = '0xde709f2102306220921060314715629080e2fb77'

/** A device that holds `key`, signing whatever it's shown, the way a Ledger or Trezor would. */
function fakeDevice(key, { decline = false, truncateV = false } = {}) {
  return {
    present: async () => true,
    accounts: async (start, count) => Array.from({ length: count }, (_, i) => ({ address: key.address, path: `44'/60'/${start + i}'/0/0` })),
    signTransaction: async (_path, tx) => {
      if (decline) throw Object.assign(new Error('You declined it on your Ledger. Nothing was sent.'), { code: 4001 })
      const sig = key.signingKey.sign(tx.unsignedHash)
      // Older Ledger apps send v cut to one byte on big chain ids; the recovery must not depend on it.
      return { r: sig.r.slice(2), s: sig.s.slice(2), v: truncateV ? 'ff' : sig.v }
    },
    signMessage: async (_path, hex) => key.signMessage(Buffer.from(hex.slice(2), 'hex'))
  }
}

async function chain(t) {
  const state = { raw: null }
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const one = (m) => {
        const result = {
          eth_chainId: '0x2105',
          eth_getTransactionCount: '0x7',
          eth_estimateGas: '0x5208',
          eth_gasPrice: '0x3b9aca00',
          eth_maxPriorityFeePerGas: '0x3b9aca00',
          eth_getBlockByNumber: { number: '0x10', baseFeePerGas: '0x3b9aca00', timestamp: '0x1', hash: '0x' + '0'.repeat(64), parentHash: '0x' + '0'.repeat(64), transactions: [], gasLimit: '0x1c9c380', gasUsed: '0x0', miner: '0x' + '0'.repeat(40), extraData: '0x', difficulty: '0x0', nonce: '0x0000000000000000' },
          eth_blockNumber: '0x10'
        }[m.method]
        if (m.method === 'eth_sendRawTransaction') {
          state.raw = m.params[0]
          return { jsonrpc: '2.0', id: m.id, result: Transaction.from(m.params[0]).hash }
        }
        return { jsonrpc: '2.0', id: m.id, result: result ?? null }
      }
      const parsed = JSON.parse(body)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { url: `http://127.0.0.1:${server.address().port}`, state }
}

function setup(t, device, url) {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-hw-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir)
  store.open(randomBytes(32))
  store.updateSettings({ customRpc: { 8453: url } })
  const manager = new ConnectionManager(dir, async () => {})
  manager.hardware = { ledger: device, trezor: device }
  manager.attach(store)
  t.after(() => manager.attach(null))
  return { store, manager }
}

test('a hardware wallet signs, Goldfelty checks the signer and broadcasts', async (t) => {
  const { url, state } = await chain(t)
  const { manager } = setup(t, fakeDevice(KEY), url)
  const [account] = await manager.hardwareAccounts('ledger', 0, 1)
  const connection = manager.connectHardware('ledger', [account], [8453])
  assert.equal(connection.kind, 'hardware')

  const hash = await manager.sendTransaction(connection.id, 8453, { from: KEY.address, to: FRIEND, value: '0x2386f26fc10000' })
  const sent = Transaction.from(state.raw)
  assert.equal(sent.hash, hash)
  assert.equal(sent.from, KEY.address, 'signed by the account chosen')
  assert.equal(sent.to.toLowerCase(), FRIEND)
  assert.equal(sent.value, 10n ** 16n)
  assert.equal(sent.chainId, 8453n)
  assert.equal(sent.nonce, 7)
})

test('a device that signs with another key is refused, and nothing is broadcast', async (t) => {
  const { url, state } = await chain(t)
  const { manager } = setup(t, fakeDevice(OTHER), url)
  const connection = manager.connectHardware('ledger', [{ address: KEY.address, path: "44'/60'/0'/0/0" }], [8453])
  await assert.rejects(manager.sendTransaction(connection.id, 8453, { from: KEY.address, to: FRIEND, value: '0x1' }), (e) => e.code === 'KEY_MISMATCH')
  assert.equal(state.raw, null)
})

test('declining on the device sends nothing', async (t) => {
  const { url, state } = await chain(t)
  const { manager } = setup(t, fakeDevice(KEY, { decline: true }), url)
  const connection = manager.connectHardware('trezor', [{ address: KEY.address, path: "44'/60'/0'/0/0" }], [8453])
  await assert.rejects(manager.sendTransaction(connection.id, 8453, { from: KEY.address, to: FRIEND, value: '0x1' }), (e) => e.code === 4001)
  assert.equal(state.raw, null)
})

test('the recovery id is found from the signer, whatever v the device reports', () => {
  const tx = Transaction.from({ type: 0, chainId: 1313161554, nonce: 1, to: FRIEND, value: 1n, gasLimit: 21000n, gasPrice: 1n })
  const sig = KEY.signingKey.sign(tx.unsignedHash)
  const signed = attachSignature(tx, { r: sig.r.slice(2), s: sig.s.slice(2), v: 'ff' }, KEY.address)
  assert.equal(signed.from, KEY.address)
  const onWire = Transaction.from(signed.serialized)
  assert.equal(onWire.from, KEY.address, 'the broadcast bytes recover to the sender')
  assert.ok(onWire.signature.networkV > 255n, 'full EIP-155 v on a big chain id')
})

test('signing a message (for goldfelty.com sign-in) goes to the device', async (t) => {
  const { url } = await chain(t)
  const { manager } = setup(t, fakeDevice(KEY), url)
  const connection = manager.connectHardware('ledger', [{ address: KEY.address, path: "44'/60'/0'/0/0" }], [8453])
  const sig = await manager.signMessage(connection.id, KEY.address, 'Sign in to goldfelty.com')
  assert.equal(verifyMessage('Sign in to goldfelty.com', sig), KEY.address)
})

test('an account on the legacy Ledger path (MEW, MyCrypto) is listed, connected and signs on that path', async (t) => {
  const keyAt = (path) => HDNodeWallet.fromPhrase('test test test test test test test test test test test junk', undefined, `m/${path}`)
  const signedWith = []
  let open = 0
  const device = createLedger({
    open: async () => {
      open++
      return { close: async () => void open-- }
    },
    app: () => ({
      getAddress: async (path) => ({ address: keyAt(path).address }),
      clearSignTransaction: async (path, raw) => {
        signedWith.push(path)
        const sig = keyAt(path).signingKey.sign(Transaction.from(`0x${raw}`).unsignedHash)
        return { r: sig.r.slice(2), s: sig.s.slice(2), v: sig.v.toString(16) }
      },
      signPersonalMessage: async () => assert.fail('not used')
    }),
    abort: () => undefined,
    present: async () => true
  })
  const { url, state } = await chain(t)
  const { manager } = setup(t, device, url)
  const listed = await manager.hardwareAccounts('ledger', 0, 2)
  const legacy = listed.find((a) => a.path === "44'/60'/0'/0")
  assert.ok(legacy, 'the legacy account is offered')
  assert.equal(legacy.address, keyAt("44'/60'/0'/0").address)
  assert.ok(isHardwarePath(legacy.path), 'and the app accepts its path when connecting')
  const connection = manager.connectHardware('ledger', [legacy], [8453])
  await manager.sendTransaction(connection.id, 8453, { from: legacy.address, to: FRIEND, value: '0x1' })
  assert.deepEqual(signedWith, ["44'/60'/0'/0"])
  assert.equal(Transaction.from(state.raw).from, legacy.address, 'signed by the legacy account, checked before broadcast')
  assert.equal(open, 0, 'every connection to the device was closed')
})
