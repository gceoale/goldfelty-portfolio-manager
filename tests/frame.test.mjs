import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { WebSocketServer } from 'ws'
import { FrameConnector, FrameUnavailableError, FrameRequestError } from '../src/main/connections/frame.ts'
import { ConnectionManager } from '../src/main/connections/index.ts'
import { Store } from '../src/main/store.ts'

const ACCOUNT = '0x52908400098527886E0F7030069857D2E4169EE7'
const OTHER = '0x8ba1f109551bD432803012645Ac136ddd64DBA72'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function until(check, ms = 3_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return
    await sleep(5)
  }
  assert.fail('condition not met in time')
}

/**
 * A stand-in for Frame's socket that can be stopped and started again on the
 * same port, as when Frame restarts. `silent` methods never get an answer.
 * While stopped it keeps the port and refuses every connection, so another
 * test running alongside can't take the port and answer in Frame's place.
 */
function fakeFrame(t, { chain = 1, accounts = [ACCOUNT.toLowerCase()], silent = [] } = {}) {
  const frame = { chain, accounts, port: 0, wss: null, down: false, sockets: new Set(), calls: [], connections: 0 }
  frame.start = async () => {
    if (frame.wss) {
      frame.down = false
      return
    }
    const wss = new WebSocketServer({
      port: frame.port,
      host: '127.0.0.1',
      verifyClient: (_info, done) => (frame.down ? done(false, 503) : done(true))
    })
    await new Promise((r) => wss.once('listening', r))
    frame.port = wss.address().port
    frame.wss = wss
    wss.on('connection', (socket) => {
      frame.connections++
      frame.sockets.add(socket)
      socket.on('close', () => frame.sockets.delete(socket))
      socket.on('message', (raw) => {
        const msg = JSON.parse(raw.toString())
        frame.calls.push(msg.method)
        if (silent.includes(msg.method)) return
        const reply = (result) => socket.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
        switch (msg.method) {
          case 'eth_subscribe':
            return reply(`sub-${msg.params[0]}`)
          case 'eth_chainId':
            return reply(`0x${frame.chain.toString(16)}`)
          case 'eth_accounts':
          case 'eth_requestAccounts':
            return reply(frame.accounts)
          default:
            return socket.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: 4001, message: 'User rejected the request.' } }))
        }
      })
    })
  }
  frame.stop = async () => {
    frame.down = true
    for (const s of frame.sockets) s.terminate()
  }
  frame.close = async () => {
    for (const s of frame.sockets) s.terminate()
    await new Promise((r) => frame.wss.close(r))
    frame.wss = null
  }
  frame.push = (type, result) => {
    for (const s of frame.sockets) s.send(JSON.stringify({ jsonrpc: '2.0', method: 'eth_subscription', params: { subscription: `sub-${type}`, result } }))
  }
  t.after(async () => {
    if (frame.wss) await frame.close()
  })
  return frame
}

function connector(t, url, options = {}) {
  const frame = new FrameConnector(url, { reconnectMs: { first: 10, max: 50 }, ...options })
  const events = []
  frame.onEvent((type, data) => events.push({ type, data }))
  t.after(() => frame.close())
  return { frame, events }
}

async function freePort() {
  const server = createTcpServer()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  await new Promise((r) => server.close(r))
  return port
}

test('Frame not running: a plain message saying to open it', async (t) => {
  const port = await freePort()
  const { frame } = connector(t, `ws://127.0.0.1:${port}`)
  assert.equal(await frame.detect(), false)
  await assert.rejects(
    frame.request('eth_chainId'),
    (e) => e instanceof FrameUnavailableError && e.code === 'FRAME_UNAVAILABLE' && e.reason === 'not-running' && e.message === 'Frame isn’t running on this computer. Open Frame and try again.'
  )
})

test('something else on Frame’s port is named as such', async (t) => {
  const server = createServer((req, res) => res.writeHead(404).end('nope'))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise((r) => server.close(r)))
  const { port } = server.address()
  const { frame } = connector(t, `ws://127.0.0.1:${port}`)
  await assert.rejects(frame.connect(), (e) => e instanceof FrameUnavailableError && e.reason === 'not-frame' && e.message.includes(`(${port})`))
})

test('a socket that never answers the handshake says Frame isn’t answering', async (t) => {
  const server = createTcpServer(() => {})
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.unref()
    server.close()
  })
  const { port } = server.address()
  const { frame } = connector(t, `ws://127.0.0.1:${port}`, { connectMs: 80 })
  await assert.rejects(frame.connect(), (e) => e instanceof FrameUnavailableError && e.reason === 'not-answering')
})

test('subscribes on connect and reads the network and accounts', async (t) => {
  const fake = fakeFrame(t, { chain: 8453 })
  await fake.start()
  const { frame, events } = connector(t, `ws://127.0.0.1:${fake.port}`)
  assert.equal(await frame.detect(), true)
  await until(() => frame.chainId === 8453 && frame.accounts.length === 1)
  assert.ok(fake.calls.filter((m) => m === 'eth_subscribe').length === 2)
  assert.deepEqual(frame.accounts, [ACCOUNT])
  assert.ok(events.some((e) => e.type === 'connected'))
  assert.deepEqual(events.find((e) => e.type === 'chainChanged').data, 8453)
})

test('network and account changes arrive as events, checksummed and without repeats', async (t) => {
  const fake = fakeFrame(t)
  await fake.start()
  const { frame, events } = connector(t, `ws://127.0.0.1:${fake.port}`)
  await frame.connect()
  await until(() => frame.chainId === 1 && frame.accounts.length === 1)
  events.length = 0

  fake.push('chainChanged', '0xa')
  fake.push('chainChanged', '0xa')
  fake.push('chainChanged', 'garbage')
  fake.push('accountsChanged', [OTHER.toLowerCase(), 'not-an-address'])
  await until(() => events.length >= 2)
  await sleep(20)
  assert.deepEqual(events, [
    { type: 'chainChanged', data: 10 },
    { type: 'accountsChanged', data: [OTHER] }
  ])
  assert.equal(frame.chainId, 10)
  assert.deepEqual(frame.accounts, [OTHER])
})

test('reconnects with backoff when Frame restarts, and notices what changed meanwhile', async (t) => {
  const fake = fakeFrame(t, { silent: ['eth_sendTransaction'] })
  await fake.start()
  const { frame, events } = connector(t, `ws://127.0.0.1:${fake.port}`)
  await frame.connect()
  await until(() => frame.chainId === 1)

  const waiting = frame.request('eth_sendTransaction', [{}])
  await until(() => fake.calls.includes('eth_sendTransaction'))
  await fake.stop()
  await assert.rejects(waiting, (e) => e instanceof FrameRequestError && e.code === 'FRAME_CLOSED')
  await until(() => events.some((e) => e.type === 'closed'))
  assert.equal(frame.active, false)

  // Down for a while: several attempts fail.
  await sleep(80)
  fake.chain = 137
  fake.calls.length = 0
  events.length = 0
  await fake.start()
  await until(() => frame.active && frame.chainId === 137)
  assert.equal(fake.connections, 2)
  assert.equal(fake.calls.filter((m) => m === 'eth_subscribe').length, 2, 'subscriptions renewed')
  assert.ok(events.some((e) => e.type === 'connected'))
  assert.ok(events.some((e) => e.type === 'chainChanged' && e.data === 137))

  // Events flow again on the new socket. One round trip first: replies come
  // back in order, so the renewed subscriptions and the re-read of the
  // accounts have been handled before the change is pushed.
  await frame.request('eth_chainId')
  fake.push('accountsChanged', [OTHER])
  await until(() => frame.accounts[0] === OTHER)
})

test('close() stops reconnecting', async (t) => {
  const fake = fakeFrame(t)
  await fake.start()
  const { frame } = connector(t, `ws://127.0.0.1:${fake.port}`)
  await frame.connect()
  frame.close()
  await fake.stop()
  await fake.start()
  await sleep(120)
  assert.equal(fake.connections, 1)
  assert.equal(frame.active, false)
})

test('requests time out with a message for what was asked', async (t) => {
  const fake = fakeFrame(t, { silent: ['eth_sendTransaction', 'eth_chainId'] })
  await fake.start()
  const { frame } = connector(t, `ws://127.0.0.1:${fake.port}`, { requestMs: 60, readMs: 30 })
  await assert.rejects(frame.request('eth_sendTransaction', [{}]), (e) => e.code === 'TIMEOUT' && /Check Frame for a request waiting for you/.test(e.message))
  await assert.rejects(frame.request('eth_chainId'), (e) => e.code === 'TIMEOUT' && /Check that it’s still open/.test(e.message))
})

test('declining in Frame keeps its 4001', async (t) => {
  const fake = fakeFrame(t)
  await fake.start()
  const { frame } = connector(t, `ws://127.0.0.1:${fake.port}`)
  await assert.rejects(frame.request('personal_sign', ['0x00', ACCOUNT]), (e) => e.code === 4001)
})

test('the connection manager follows Frame’s account changes', async (t) => {
  const fake = fakeFrame(t)
  await fake.start()
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-frame-'))
  const frame = new FrameConnector(`ws://127.0.0.1:${fake.port}`, { reconnectMs: { first: 10, max: 50 } })
  const manager = new ConnectionManager(dir, async () => {}, frame)
  const store = new Store(dir)
  store.open(randomBytes(32))
  manager.attach(store)
  t.after(async () => {
    await manager.shutdown()
    rmSync(dir, { recursive: true, force: true })
  })
  await manager.connectFrame(() => {})
  assert.deepEqual(store.connection('frame').accounts, [ACCOUNT])
  await until(() => frame.accounts.length === 1) // its first read is in
  fake.push('accountsChanged', [OTHER.toLowerCase()])
  await until(() => store.connection('frame').accounts[0] === OTHER)

  await fake.stop()
  await until(() => !manager.isActive(store.connection('frame')))
  await fake.start()
  await until(() => manager.isActive(store.connection('frame')))
})
