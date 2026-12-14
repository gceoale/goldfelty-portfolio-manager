import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  WalletConnectService,
  WalletConnectError,
  proposalNamespaces,
  MAX_WC_CHAINS,
  WC_OPTIONAL_METHODS,
  wcConnectionId
} from '../src/main/connections/walletconnect.ts'
import { CHAINS } from '../src/shared/chains.ts'

// The service's timers are unref'd so they never hold the app open. Here they
// are all a test is waiting on, so keep the event loop alive until the file ends.
const keepAlive = setInterval(() => undefined, 1_000)
after(() => clearInterval(keepAlive))

const ACCOUNT = '0x52908400098527886E0F7030069857D2E4169EE7'
const METHODS = [...WC_OPTIONAL_METHODS]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function until(check, ms = 2_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return
    await sleep(5)
  }
  assert.fail('condition not met in time')
}

function session(topic, { chains = [1, 8453], expiry = Math.floor(Date.now() / 1000) + 86_400, methods = METHODS, name = 'Rainbow' } = {}) {
  return {
    topic,
    expiry,
    peer: { metadata: { name, icons: [], description: '', url: '' } },
    namespaces: {
      eip155: {
        chains: chains.map((c) => `eip155:${c}`),
        accounts: chains.map((c) => `eip155:${c}:${ACCOUNT.toLowerCase()}`),
        methods,
        events: ['chainChanged', 'accountsChanged']
      }
    }
  }
}

class FakeRelayer extends EventEmitter {
  connected = true
  opens = 0
  failOpens = 0
  closes = 0
  async transportOpen() {
    this.opens++
    if (this.failOpens > 0) {
      this.failOpens--
      throw new Error('Couldn’t establish socket connection to the relay server')
    }
    this.connected = true
    this.emit('relayer_connect')
  }
  async transportClose() {
    this.closes++
    this.connected = false
  }
}

/** A stand-in for the sign client: just the parts Goldfelty uses. */
function fakeClient(sessions = []) {
  const events = new EventEmitter()
  const store = new Map(sessions.map((s) => [s.topic, s]))
  const client = {
    core: { relayer: new FakeRelayer() },
    session: {
      getAll: () => [...store.values()],
      get: (topic) => {
        const s = store.get(topic)
        if (!s) throw new Error(`No matching key. session: ${topic}`)
        return s
      }
    },
    on: (event, fn) => events.on(event, fn),
    fire: (event, args) => events.emit(event, args),
    proposals: [],
    connectError: null,
    async connect(params) {
      if (client.connectError) throw client.connectError
      client.proposals.push(params)
      let resolve, reject
      const p = new Promise((res, rej) => ((resolve = res), (reject = rej)))
      p.catch(() => undefined)
      client.approve = (s) => {
        store.set(s.topic, s)
        resolve(s)
      }
      client.decline = (e) => reject(e)
      return { uri: `wc:pairing${client.proposals.length}@2?relay-protocol=irn&symKey=00`, approval: () => p }
    },
    requests: [],
    respond: null,
    request(args) {
      client.requests.push(args)
      return client.respond ? client.respond(args) : new Promise(() => {})
    },
    disconnects: [],
    async disconnect(args) {
      client.disconnects.push(args)
      store.delete(args.topic)
    },
    store
  }
  return client
}

function service(t, client, options = {}) {
  const inits = []
  const wc = new WalletConnectService('/tmp/goldfelty-test', {
    init: async (opts) => {
      inits.push(opts)
      if (options.initFails && options.initFails.count-- > 0) throw new Error('No internet connection detected. Please restart your network and try again.')
      return typeof client === 'function' ? client() : client
    },
    pairingTimeoutMs: 200,
    requestTimeoutMs: 150,
    readTimeoutMs: 60,
    reconnectMs: { first: 10, max: 40 },
    expirySweepMs: 20,
    ...options
  })
  wc.setProjectId('test-project')
  t.after(() => wc.shutdown())
  return { wc, inits }
}

test('proposes EVM only: one required chain, the rest optional and capped', () => {
  const all = CHAINS.map((c) => c.id)
  const { requiredNamespaces, optionalNamespaces } = proposalNamespaces(all)
  assert.deepEqual(Object.keys(requiredNamespaces), ['eip155'])
  assert.deepEqual(Object.keys(optionalNamespaces), ['eip155'])
  assert.deepEqual(requiredNamespaces.eip155.chains, ['eip155:1'])
  assert.deepEqual(requiredNamespaces.eip155.methods, ['eth_sendTransaction', 'personal_sign'])
  const chains = optionalNamespaces.eip155.chains
  assert.equal(chains.length, MAX_WC_CHAINS)
  assert.equal(chains[0], 'eip155:1')
  assert.ok(chains.every((c) => /^eip155:[1-9]\d*$/.test(c)), 'no Bitcoin, Solana or other negative ids')
  assert.equal(new Set(chains).size, chains.length)
  assert.deepEqual(optionalNamespaces.eip155.methods, ['eth_sendTransaction', 'personal_sign', 'wallet_getCapabilities', 'wallet_sendCalls', 'wallet_getCallsStatus'])
  assert.ok(!optionalNamespaces.eip155.methods.includes('wallet_switchEthereumChain'), 'nothing Goldfelty never sends')
  assert.deepEqual(optionalNamespaces.eip155.events, ['chainChanged', 'accountsChanged'])
})

test('proposal keeps the user’s networks, drops unknown and non-EVM ones, and always has Ethereum', () => {
  const { optionalNamespaces } = proposalNamespaces([8453, -1, -501, 999_999_999, 42161, 8453])
  assert.deepEqual(optionalNamespaces.eip155.chains, ['eip155:1', 'eip155:8453', 'eip155:42161'])
})

test('resumes sessions saved by a previous run, and skips expired ones', async (t) => {
  const live = session('live')
  const stale = session('stale', { expiry: Math.floor(Date.now() / 1000) - 10 })
  const { wc, inits } = service(t, fakeClient([live, stale]))
  await wc.resume()
  assert.equal(inits.length, 1)
  assert.equal(inits[0].projectId, 'test-project')
  assert.equal(inits[0].telemetryEnabled, false)
  assert.match(inits[0].storageOptions.database, /walletconnect\.db$/)
  assert.equal(wc.isActive('live'), true)
  assert.equal(wc.isActive('stale'), false)
  assert.equal(wc.relayConnected, true)
})

test('resume keeps trying with backoff while offline', async (t) => {
  const { wc, inits } = service(t, fakeClient([session('a')]), { initFails: { count: 2 } })
  await wc.resume()
  assert.equal(wc.isActive('a'), false)
  await until(() => wc.isActive('a'))
  assert.equal(inits.length, 3)
})

test('a request sent before resume has finished still reaches the phone', async (t) => {
  const client = fakeClient([session('a')])
  client.respond = async () => '0x' + 'ab'.repeat(32)
  const { wc } = service(t, client)
  const hash = await wc.request('a', 8453, 'eth_sendTransaction', [{ to: ACCOUNT }])
  assert.equal(hash, '0x' + 'ab'.repeat(32))
  assert.deepEqual(client.requests[0], { topic: 'a', chainId: 'eip155:8453', request: { method: 'eth_sendTransaction', params: [{ to: ACCOUNT }] } })
})

test('the phone ending the session fails waiting requests at once, and later ones say how to reconnect', async (t) => {
  const client = fakeClient([session('a')])
  const { wc } = service(t, client, { requestTimeoutMs: 60_000 })
  await wc.resume()
  let changes = 0
  wc.onChange(() => changes++)
  const waiting = wc.request('a', 1, 'personal_sign', ['0x00', ACCOUNT])
  await until(() => client.requests.length === 1)
  client.fire('session_delete', { id: 1, topic: 'a' })
  await assert.rejects(waiting, (e) => e.code === 'WC_DISCONNECTED' && /Rainbow ended the connection from your phone\. Reconnect it in Settings\./.test(e.message))
  assert.equal(wc.isActive('a'), false)
  assert.ok(changes > 0)
  await assert.rejects(wc.request('a', 1, 'personal_sign', []), (e) => e.code === 'WC_DISCONNECTED')
  assert.equal(client.requests.length, 1, 'nothing more sent to the relay')
})

test('an expired session says it expired', async (t) => {
  const client = fakeClient([session('a')])
  const { wc } = service(t, client)
  await wc.resume()
  client.fire('session_expire', { topic: 'a' })
  assert.equal(wc.isActive('a'), false)
  await assert.rejects(wc.request('a', 1, 'personal_sign', []), (e) => e.code === 'WC_EXPIRED' && /has expired\. Reconnect it in Settings/.test(e.message))
})

test('expiry is noticed even without the client’s event', async (t) => {
  let now = Date.now()
  const client = fakeClient([session('a', { expiry: Math.floor(now / 1000) + 60 })])
  const { wc } = service(t, client, { now: () => now })
  await wc.resume()
  assert.equal(wc.isActive('a'), true)
  let changed = false
  wc.onChange(() => (changed = true))
  now += 61_000
  assert.equal(wc.isActive('a'), false)
  await until(() => changed)
  await assert.rejects(wc.request('a', 1, 'personal_sign', []), (e) => e.code === 'WC_EXPIRED')
})

test('a request the phone never answers times out and says to check the phone', async (t) => {
  const client = fakeClient([session('a')])
  const { wc } = service(t, client)
  await wc.resume()
  await assert.rejects(
    wc.request('a', 1, 'eth_sendTransaction', [{}]),
    (e) => e instanceof WalletConnectError && e.code === 'TIMEOUT' && /Rainbow didn’t answer in time\. Check your phone/.test(e.message)
  )
  const started = Date.now()
  await assert.rejects(wc.request('a', 1, 'wallet_getCallsStatus', ['x']), (e) => e.code === 'TIMEOUT' && /Check your phone: the wallet app needs to be open/.test(e.message))
  assert.ok(Date.now() - started < 140, 'reads give up sooner')
})

test('the relay’s own expiry is reported the same way', async (t) => {
  const client = fakeClient([session('a')])
  client.respond = async () => {
    throw new Error('Request expired. Please try again.')
  }
  const { wc } = service(t, client)
  await assert.rejects(wc.request('a', 1, 'personal_sign', []), (e) => e.code === 'TIMEOUT' && /Check your phone/.test(e.message))
})

test('declining on the phone is a 4001 that says nothing happened', async (t) => {
  const client = fakeClient([session('a')])
  client.respond = async () => {
    throw { code: 5000, message: 'User rejected.' }
  }
  const { wc } = service(t, client)
  await assert.rejects(wc.request('a', 1, 'eth_sendTransaction', [{}]), (e) => e.code === 4001 && e.message === 'You declined it on your phone. Nothing was sent.')
  client.respond = async () => {
    throw { code: 4001, message: 'User denied message signature' }
  }
  await assert.rejects(wc.request('a', 1, 'personal_sign', []), (e) => e.code === 4001 && /Nothing was signed/.test(e.message))
})

test('a network or method the session doesn’t cover is refused before anything is sent', async (t) => {
  const client = fakeClient([session('a', { chains: [1], methods: ['eth_sendTransaction', 'personal_sign'] })])
  const { wc } = service(t, client)
  await assert.rejects(wc.request('a', 8453, 'eth_sendTransaction', [{}]), (e) => e.code === 'CHAIN_MISMATCH' && /Base/.test(e.message))
  await assert.rejects(wc.request('a', 1, 'wallet_sendCalls', [{}]), (e) => e.code === 'UNSUPPORTED_METHOD')
  assert.equal(client.requests.length, 0)
})

test('other wallet errors keep their message and code', async (t) => {
  const client = fakeClient([session('a')])
  client.respond = async () => {
    throw { code: -32000, message: 'insufficient funds for gas' }
  }
  const { wc } = service(t, client)
  await assert.rejects(wc.request('a', 1, 'eth_sendTransaction', [{}]), (e) => e.code === -32000 && e.message === 'insufficient funds for gas')
})

test('pairing: approval records the session with checksummed accounts', async (t) => {
  const client = fakeClient()
  const { wc } = service(t, client)
  const before = Date.now()
  const { pending, approved } = await wc.connect([1, 8453])
  assert.match(pending.uri, /^wc:/)
  assert.ok(pending.expiresAt >= before + 200)
  assert.deepEqual(client.proposals[0].requiredNamespaces.eip155.chains, ['eip155:1'])
  client.approve(session('new', { name: 'MetaMask' }))
  const connection = await approved
  assert.equal(connection.id, wcConnectionId('new'))
  assert.equal(connection.name, 'MetaMask')
  assert.deepEqual(connection.accounts, [ACCOUNT])
  assert.deepEqual(connection.chainIds, [1, 8453])
  assert.equal(wc.isActive('new'), true)
})

test('pairing: declining on the phone says nothing was connected', async (t) => {
  const client = fakeClient()
  const { wc } = service(t, client)
  const { approved } = await wc.connect([1])
  client.decline({ code: 5000, message: 'User rejected.' })
  await assert.rejects(approved, (e) => e.code === 4001 && /declined the connection on your phone\. Nothing was connected\./.test(e.message))
})

test('pairing: a wallet that can’t do the networks says so', async (t) => {
  const client = fakeClient()
  const { wc } = service(t, client)
  const { approved } = await wc.connect([1])
  client.decline({ code: 5100, message: 'Unsupported chains.' })
  await assert.rejects(approved, (e) => e.code === 'UNSUPPORTED')
})

test('pairing: an unscanned code times out, and a late approval is not left behind', async (t) => {
  const client = fakeClient()
  const { wc } = service(t, client, { pairingTimeoutMs: 40 })
  const { approved } = await wc.connect([1])
  await assert.rejects(approved, (e) => e.code === 'TIMEOUT' && /Scan the new code/.test(e.message))
  client.approve(session('late'))
  await until(() => client.disconnects.length === 1)
  assert.equal(client.disconnects[0].topic, 'late')
  assert.equal(wc.isActive('late'), false)
})

test('pairing: a code replaced by a newer one fails quietly', async (t) => {
  const client = fakeClient()
  const { wc } = service(t, client, { pairingTimeoutMs: 40 })
  const first = await wc.connect([1])
  let firstSettled = false
  first.approved.then(
    () => (firstSettled = true),
    () => (firstSettled = true)
  )
  const second = await wc.connect([1])
  await assert.rejects(second.approved, (e) => e.code === 'TIMEOUT')
  await sleep(20)
  assert.equal(firstSettled, false)
})

test('pairing offline says to check the connection', async (t) => {
  const client = fakeClient()
  client.connectError = new Error('No internet connection detected. Please restart your network and try again.')
  const { wc } = service(t, client)
  await assert.rejects(wc.connect([1]), (e) => e.code === 'WC_OFFLINE' && /Check your internet connection/.test(e.message))
})

test('a dropped relay is reopened with backoff while a session is live', async (t) => {
  const client = fakeClient([session('a')])
  const { wc } = service(t, client)
  await wc.resume()
  const relayer = client.core.relayer
  relayer.failOpens = 2
  relayer.connected = false
  relayer.emit('relayer_disconnect')
  assert.equal(wc.relayConnected, false)
  await until(() => wc.relayConnected)
  assert.equal(relayer.opens, 3)
})

test('a dropped relay with no live session waits for the next use', async (t) => {
  const client = fakeClient([])
  const { wc } = service(t, client)
  await wc.resume()
  const relayer = client.core.relayer
  relayer.connected = false
  relayer.emit('relayer_disconnect')
  await sleep(60)
  assert.equal(relayer.opens, 0)
})

test('changing the project ID closes the old client and starts a new one', async (t) => {
  const clients = [fakeClient([session('a')]), fakeClient([session('a')])]
  let n = 0
  const { wc, inits } = service(t, () => clients[n++])
  await wc.resume()
  wc.setProjectId('other-project')
  assert.equal(clients[0].core.relayer.closes, 1)
  await wc.resume()
  assert.equal(inits.length, 2)
  assert.equal(inits[1].projectId, 'other-project')
  // Events from the old client no longer count.
  clients[0].fire('session_delete', { id: 1, topic: 'a' })
  assert.equal(wc.isActive('a'), true)
})

test('disconnecting fails waiting requests and tells the phone', async (t) => {
  const client = fakeClient([session('a')])
  const { wc } = service(t, client, { requestTimeoutMs: 60_000 })
  await wc.resume()
  const waiting = wc.request('a', 1, 'personal_sign', [])
  await until(() => client.requests.length === 1)
  await wc.disconnect('a')
  await assert.rejects(waiting, (e) => e.code === 'WC_DISCONNECTED')
  assert.equal(client.disconnects[0].topic, 'a')
  assert.equal(wc.isActive('a'), false)
})
