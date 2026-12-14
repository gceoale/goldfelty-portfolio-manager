import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Wallet } from 'ethers'
import worker, { d1 } from '../src/worker.js'
import { handleRequest, statementFor, deletionStatementFor, emailProblem, searchParams, MAX_AGE_MS } from '../src/accounts.js'
import { isValidAddress, checksumAddress } from '../src/verify.js'
import { sha256hex } from '../src/http.js'

const ADMIN = 'the-owner-admin-token-0123456789'
const API = 'https://api.goldfelty.com'

/** Real SQL over SQLite, shaped like the D1 binding (batch included). */
function fakeD1() {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
  db.exec('PRAGMA foreign_keys = ON')
  const prepare = (sql) => {
    let args = []
    const stmt = db.prepare(sql)
    return {
      bind(...values) { args = values; return this },
      async first() { return stmt.get(...args) ?? null },
      async run() { stmt.run(...args); return { success: true } },
      async all() { return { results: stmt.all(...args) } }
    }
  }
  return {
    raw: db,
    prepare,
    async batch(statements) {
      db.exec('BEGIN')
      try {
        for (const s of statements) await s.run()
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
  }
}

function setup() {
  const database = fakeD1()
  const db = d1(database)
  let ip = 1
  const call = async (method, path, { body, token, headers = {}, now = Date.now(), from } = {}) => {
    const h = { 'cf-connecting-ip': from ?? `192.0.2.${ip++ % 250}`, ...headers }
    if (token) h.authorization = `Bearer ${token}`
    if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json'
    const res = await handleRequest(
      db,
      new Request(`${API}${path}`, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }),
      now,
      { adminToken: ADMIN }
    )
    const text = await res.text()
    return { res, status: res.status, json: text ? JSON.parse(text) : null }
  }
  const register = async (username, wallet = Wallet.createRandom(), extra = {}, opts = {}) => {
    const body = { username, email: `${username}@example.com`, address: wallet.address, issuedAt: new Date(opts.now ?? Date.now()).toISOString(), ...extra }
    body.signature = await wallet.signMessage(statementFor(body))
    const out = await call('POST', '/v1/accounts', { body, ...opts })
    return { ...out, wallet }
  }
  const deletion = async (wallet, account, username, overrides = {}) => {
    const body = {
      account,
      username,
      address: wallet.address,
      issuedAt: new Date().toISOString(),
      nonce: Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString('base64url'),
      ...overrides
    }
    body.signature = overrides.signature ?? (await (overrides.signer ?? wallet).signMessage(deletionStatementFor(body)))
    delete body.signer
    return body
  }
  return { database, db, call, register, deletion }
}

/* ---- errors, methods, headers ----------------------------------------------- */

test('errors share one shape, keeping the top-level message the 1.3.0 app reads', async () => {
  const { call } = setup()
  const missing = await call('GET', '/v1/nope')
  assert.equal(missing.status, 404)
  assert.deepEqual(missing.json, { message: 'Not found.', error: { code: 'not_found', message: 'Not found.' } })
  const bad = await call('POST', '/v1/accounts', { body: { username: 'ab' } })
  assert.equal(bad.status, 400)
  assert.equal(bad.json.error.code, 'invalid_username')
  assert.equal(bad.json.message, bad.json.error.message)
})

test('a known path with the wrong method is a 405 naming the right ones', async () => {
  const { call } = setup()
  const r = await call('GET', '/v1/accounts')
  assert.equal(r.status, 405)
  assert.equal(r.json.error.code, 'method_not_allowed')
  assert.match(r.res.headers.get('allow'), /POST/)
  assert.equal((await call('PUT', '/v1/reports')).status, 405)
  assert.match((await call('POST', '/v1/health')).res.headers.get('allow'), /GET/)
  assert.equal((await call('POST', '/v1/admin/stats')).status, 405)
  // Prototype names are not routes.
  assert.equal((await call('GET', '/constructor')).status, 404)
  assert.equal((await call('POST', '/v1/accounts/username-available', { body: {} })).status, 405)
})

test('every kind of response is hardened and never cached', async () => {
  const { call, register } = setup()
  const created = await register('hana')
  const responses = [created.res, (await call('GET', '/v1/nope')).res, (await call('GET', '/v1/admin/stats', { token: 'x'.repeat(20) })).res]
  for (const res of responses) {
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  }
})

test('the Worker’s own 500s use the error shape and leak nothing', async () => {
  const broken = { prepare() { throw new Error('secret internals') } }
  const original = console.error
  console.error = () => {}
  try {
    const res = await worker.fetch(new Request(`${API}/v1/accounts/username-available?username=abc`), { DB: broken })
    assert.equal(res.status, 500)
    const body = await res.json()
    assert.equal(body.error.code, 'server_error')
    assert.doesNotMatch(JSON.stringify(body), /secret/)
    const none = await worker.fetch(new Request(`${API}/v1/health`), {})
    assert.equal(none.status, 500)
  } finally {
    console.error = original
  }
})

/* ---- bodies and validation ----------------------------------------------------- */

test('bodies are bounded even when streamed without a length', async () => {
  const { db } = setup()
  const big = new ReadableStream({
    start(c) {
      for (let i = 0; i < 10; i++) c.enqueue(new TextEncoder().encode('x'.repeat(1000)))
      c.close()
    }
  })
  const res = await handleRequest(db, new Request(`${API}/v1/accounts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: big, duplex: 'half' }))
  assert.equal(res.status, 413)
  assert.equal((await res.json()).error.code, 'too_large')
  const declared = await handleRequest(
    db,
    new Request(`${API}/v1/reports`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '99999' }, body: '{}' })
  )
  assert.equal(declared.status, 413)
})

test('bodies must be JSON objects in UTF-8', async () => {
  const { call } = setup()
  for (const body of ['[]', 'null', '"text"', '42']) {
    const r = await call('POST', '/v1/accounts', { body })
    assert.equal(r.status, 400, body)
    assert.equal(r.json.error.code, 'malformed_body')
  }
  assert.equal((await call('POST', '/v1/accounts', { body: '{}', headers: { 'content-type': 'text/plain' } })).status, 415)
  assert.equal((await call('POST', '/v1/accounts', { body: '{}', headers: { 'content-type': 'application/jsonp' } })).status, 415)
  assert.equal((await call('POST', '/v1/accounts', { body: '{}', headers: { 'content-type': 'application/json; charset=utf-8' } })).status, 400)
})

test('unknown fields are ignored and never stored', async () => {
  const { call, register, database } = setup()
  const r = await register('ivo', Wallet.createRandom(), { admin: true, id: 'gf_mine' })
  assert.equal(r.status, 201)
  assert.notEqual(r.json.id, 'gf_mine')
  const rep = await call('POST', '/v1/reports', { token: r.json.token, body: { value: 5, currency: 'USD', wallets: 1, addresses: ['0xabc'], holdings: 'x' } })
  assert.equal(rep.status, 204)
  const row = database.raw.prepare('SELECT * FROM reports').get()
  assert.deepEqual(Object.keys(row).sort(), ['account_id', 'currency', 'reported_at', 'value', 'wallets'])
})

test('addresses with a wrong checksum are refused; plain lowercase is fine', async () => {
  const wallet = Wallet.createRandom()
  const good = wallet.address
  // A mixed-case address with one letter's case flipped.
  const hex = good.slice(2)
  const i = [...hex].findIndex((c) => /[a-fA-F]/.test(c))
  const flipped = '0x' + hex.slice(0, i) + (hex[i] === hex[i].toUpperCase() ? hex[i].toLowerCase() : hex[i].toUpperCase()) + hex.slice(i + 1)
  assert.equal(isValidAddress(good), true)
  assert.equal(isValidAddress(good.toLowerCase()), true)
  assert.equal(isValidAddress('0x' + hex.toUpperCase()), true)
  assert.equal(isValidAddress('0x' + 'g'.repeat(40)), false)
  assert.equal(checksumAddress(good.toLowerCase()), good)

  const { call } = setup()
  const send = async (address) => {
    // The statement always names the checksummed form, whatever is sent.
    const body = { username: 'joan', email: 'joan@example.com', address: good, issuedAt: new Date().toISOString() }
    body.signature = await wallet.signMessage(statementFor(body))
    return call('POST', '/v1/accounts', { body: { ...body, address } })
  }
  const mixed = flipped.slice(2) !== flipped.slice(2).toLowerCase() && flipped.slice(2) !== flipped.slice(2).toUpperCase()
  if (mixed) {
    assert.equal(isValidAddress(flipped), false)
    assert.equal((await send(flipped)).json.error.code, 'invalid_address')
  }
  assert.equal((await send(good.toLowerCase())).status, 201)
})

test('email checks refuse control characters and over-long local parts', () => {
  assert.equal(emailProblem('a@example.com'), null)
  assert.ok(emailProblem('a\u0000b@example.com'))
  assert.ok(emailProblem(`${'a'.repeat(65)}@example.com`))
  assert.ok(emailProblem(`a@${'b'.repeat(250)}.com`))
  assert.ok(emailProblem(42))
})

test('a username lookup needs a username, and long ones are just unavailable', async () => {
  const { call } = setup()
  const none = await call('GET', '/v1/accounts/username-available')
  assert.equal(none.status, 400)
  assert.equal(none.json.error.code, 'invalid_username')
  const long = await call('GET', `/v1/accounts/username-available?username=${'a'.repeat(500)}`)
  assert.equal(long.status, 200)
  assert.equal(long.json.available, false)
})

/* ---- per-account rate limits ------------------------------------------------- */

test('sign-ins are limited per account, across IPs, and only after the signature checks out', async () => {
  const { register, call } = setup()
  const wallet = Wallet.createRandom()
  // Someone without the key sends junk for this address from many IPs.
  for (let i = 0; i < 15; i++) {
    const body = { username: 'kim', email: 'kim@example.com', address: wallet.address, issuedAt: new Date().toISOString() }
    body.signature = await Wallet.createRandom().signMessage(statementFor(body))
    assert.equal((await call('POST', '/v1/accounts', { body })).status, 401)
  }
  // The holder still gets their ten.
  for (let i = 0; i < 10; i++) assert.ok([200, 201].includes((await register('kim', wallet)).status))
  const over = await register('kim', wallet)
  assert.equal(over.status, 429)
  assert.equal(over.json.error.code, 'rate_limited')
  assert.ok(Number(over.res.headers.get('retry-after')) > 0)
  assert.equal((await register('lee')).status, 201, 'other accounts are unaffected')
})

test('reports are limited per account as well as per IP', async () => {
  const { register, call } = setup()
  const { json } = await register('max')
  const send = () => call('POST', '/v1/reports', { token: json.token, body: { value: 1, currency: 'USD', wallets: 1 } })
  for (let i = 0; i < 20; i++) assert.equal((await send()).status, 204)
  assert.equal((await send()).status, 429)
  assert.equal((await call('DELETE', '/v1/reports', { token: json.token })).status, 429)
})

test('stopping sharing is limited per IP too', async () => {
  const { call } = setup()
  let last
  for (let i = 0; i < 31; i++) last = await call('DELETE', '/v1/reports', { token: 'y'.repeat(43), from: '198.51.100.7' })
  assert.equal(last.status, 429)
})

/* ---- account deletion -------------------------------------------------------- */

test('the holder can delete their account and everything with it', async () => {
  const { register, call, deletion, database } = setup()
  const { json, wallet } = await register('nia')
  await call('POST', '/v1/reports', { token: json.token, body: { value: 10, currency: 'USD', wallets: 2 } })
  await register('other')

  const body = await deletion(wallet, json.id, 'nia')
  const r = await call('POST', '/v1/accounts/delete', { body })
  assert.equal(r.status, 200)
  assert.deepEqual(r.json, { deleted: true })

  const count = (table) => database.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n
  assert.equal(count('accounts'), 1, 'only the other account is left')
  assert.equal(count('api_tokens'), 1)
  assert.equal(count('reports'), 0)
  assert.equal(database.raw.prepare('SELECT COUNT(*) AS n FROM accounts WHERE address = ?').get(wallet.address).n, 0)
  assert.equal((await call('POST', '/v1/reports', { token: json.token, body: { value: 1, currency: 'USD', wallets: 1 } })).status, 401, 'the token is gone')
  assert.equal((await call('GET', '/v1/accounts/username-available?username=nia')).json.available, true)

  // Replaying the same body: the account is gone, and a new one at the same
  // address has a different id, so the old signature can't touch it.
  assert.equal((await call('POST', '/v1/accounts/delete', { body })).status, 404)
  const again = await register('nia', wallet)
  assert.equal(again.status, 201)
  const replay = await call('POST', '/v1/accounts/delete', { body })
  assert.equal(replay.status, 409)
  assert.equal(replay.json.error.code, 'account_mismatch')
})

test('a deletion nonce works once', async () => {
  const { register, call, deletion, db } = setup()
  const { json, wallet } = await register('oli')
  const body = await deletion(wallet, json.id, 'oli')
  // Mark this nonce as used, as if an earlier copy had gone through.
  assert.equal(await db.useNonce(await sha256hex(`${wallet.address}\n${body.nonce}`), Date.now()), true)
  const r = await call('POST', '/v1/accounts/delete', { body })
  assert.equal(r.status, 409)
  assert.equal(r.json.error.code, 'replayed')
  assert.equal((await call('POST', '/v1/accounts/delete', { body: await deletion(wallet, json.id, 'oli') })).status, 200)
})

test('deletion refuses other signers, stale requests and mismatched accounts', async () => {
  const { register, call, deletion } = setup()
  const { json, wallet } = await register('pia')
  const send = (body) => call('POST', '/v1/accounts/delete', { body })

  const impostor = await send(await deletion(wallet, json.id, 'pia', { signer: Wallet.createRandom() }))
  assert.equal(impostor.status, 401)
  assert.equal(impostor.json.error.code, 'signature_mismatch')
  const old = await send(await deletion(wallet, json.id, 'pia', { issuedAt: new Date(Date.now() - MAX_AGE_MS - 60_000).toISOString() }))
  assert.equal(old.json.error.code, 'expired')
  assert.equal((await send(await deletion(wallet, json.id, 'pia', { issuedAt: new Date(Date.now() + 5 * 60_000).toISOString() }))).status, 400)
  assert.equal((await send(await deletion(wallet, json.id, 'someone'))).json.error.code, 'account_mismatch')
  assert.equal((await send(await deletion(wallet, 'gf_00000000-0000-0000-0000-000000000000', 'pia'))).json.error.code, 'account_mismatch')
  const stranger = Wallet.createRandom()
  assert.equal((await send(await deletion(stranger, json.id, 'pia'))).status, 404)

  for (const [field, value] of [['account', 'nope'], ['nonce', 'short'], ['nonce', 'x'.repeat(200)], ['username', 'UP'], ['address', '0x12'], ['signature', '0x00']]) {
    const body = await deletion(wallet, json.id, 'pia')
    body[field] = value
    assert.equal((await send(body)).status, 400, `${field}=${value}`)
  }
  // Signed over a different nonce than the one sent.
  const swapped = await deletion(wallet, json.id, 'pia')
  swapped.nonce = 'A'.repeat(24)
  assert.equal((await send(swapped)).status, 401)
  assert.equal((await call('GET', '/v1/accounts/username-available?username=pia')).json.available, false, 'still there')
})

test('deletion is rate limited per IP', async () => {
  const { call } = setup()
  let last
  for (let i = 0; i < 11; i++) last = await call('POST', '/v1/accounts/delete', { body: {}, from: '203.0.113.50' })
  assert.equal(last.status, 429)
})

test('the deletion statement is exactly what the README documents', () => {
  assert.equal(
    deletionStatementFor({ account: 'gf_1', username: 'u', address: '0xA', issuedAt: 'T', nonce: 'N' }),
    'Goldfelty account deletion\naccount: gf_1\nusername: u\naddress: 0xA\nissued: T\nnonce: N\n\nSigning this deletes the account and everything goldfelty.com stores for it.'
  )
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.ok(readme.includes('Signing this deletes the account and everything goldfelty.com stores for it.'))
})

/* ---- admin -------------------------------------------------------------------- */

test('only wrong admin tokens count towards the guessing limit', async () => {
  const { call } = setup()
  const from = '198.51.100.20'
  for (let i = 0; i < 40; i++) assert.equal((await call('GET', '/v1/admin/stats', { token: ADMIN, from })).status, 200)
  for (let i = 0; i < 10; i++) assert.equal((await call('GET', '/v1/admin/stats', { token: `wrong-token-${i}-xxxxx`, from })).status, 401)
  assert.equal((await call('GET', '/v1/admin/stats', { token: ADMIN, from })).status, 429, 'after ten wrong guesses even the right token waits')
  assert.equal((await call('GET', '/v1/admin/stats', { token: ADMIN, from: '198.51.100.21' })).status, 200)
  assert.equal((await call('GET', '/v1/admin/stats', { token: ADMIN, from, now: Date.now() + 15 * 60_000 + 1 })).status, 200)
})

test('wrong tokens on the social routes count towards the same limit', async () => {
  const { call } = setup()
  const from = '198.51.100.30'
  for (let i = 0; i < 10; i++) assert.equal((await call('GET', '/v1/admin/social', { token: `wrong-social-${i}-xxxxx`, from })).status, 401)
  assert.equal((await call('GET', '/v1/admin/stats', { token: ADMIN, from })).status, 429)
  assert.equal((await call('GET', '/v1/admin/social', { token: ADMIN, from })).status, 429)
})

test('right-token admin use has its own, larger allowance', async () => {
  const { call } = setup()
  const from = '198.51.100.40'
  let last
  for (let i = 0; i < 301; i++) last = await call('GET', '/v1/admin/accounts?limit=1', { token: ADMIN, from })
  assert.equal(last.status, 429)
})

test('admin search finds accounts by username, email or address, a page at a time', async () => {
  const { call, register } = setup()
  const walletA = Wallet.createRandom()
  await register('quinn', walletA, { email: 'Quinn.Q@Example.com' })
  await register('rosa')
  await register('rosalind')
  await register('under_score')
  const search = async (q, extra = '') => (await call('GET', `/v1/admin/accounts?q=${encodeURIComponent(q)}${extra}`, { token: ADMIN })).json

  assert.deepEqual((await search('rosa')).accounts.map((a) => a.username).sort(), ['rosa', 'rosalind'])
  assert.deepEqual((await search('QUINN.q@')).accounts.map((a) => a.username), ['quinn'], 'email, any case')
  const byAddress = await search(walletA.address.slice(5, 20).toUpperCase())
  assert.deepEqual(byAddress.accounts.map((a) => a.username), ['quinn'], 'address, any case')
  assert.equal(byAddress.accounts[0].address, walletA.address)
  assert.equal((await search('_')).total, 1, 'LIKE wildcards are matched literally')
  assert.equal((await search('%')).total, 0)

  const all = await search('')
  assert.equal(all.total, 4)
  const page1 = await search('', '&limit=2&offset=0')
  const page2 = await search('', '&limit=2&offset=2')
  assert.equal(page1.accounts.length, 2)
  assert.equal(page2.accounts.length, 2)
  assert.deepEqual(new Set([...page1.accounts, ...page2.accounts].map((a) => a.username)).size, 4)
  assert.deepEqual(Object.keys(all.accounts[0]).sort(), ['address', 'createdAt', 'currency', 'email', 'reportedAt', 'username', 'value', 'wallets'])
})

test('admin search checks its parameters and needs the token', async () => {
  const { call } = setup()
  assert.equal((await call('GET', '/v1/admin/accounts?q=a')).status, 401)
  for (const qs of ['limit=0', 'limit=1001', 'limit=abc', 'offset=-1', 'offset=1.5', `q=${'a'.repeat(101)}`, 'q=%00']) {
    const r = await call('GET', `/v1/admin/accounts?${qs}`, { token: ADMIN })
    assert.equal(r.status, 400, qs)
    assert.equal(r.json.error.code, 'invalid_query')
  }
  assert.deepEqual(searchParams(new URL(`${API}/v1/admin/accounts?q=%20Ab%20`)), [{ q: 'ab', limit: 500, offset: 0 }, null])
})

test('the stats list now includes each account’s address', async () => {
  const { call, register } = setup()
  const { wallet } = await register('sam')
  const stats = (await call('GET', '/v1/admin/stats', { token: ADMIN })).json
  assert.equal(stats.accounts[0].address, wallet.address)
})

test('the Worker entry point serves deletion and search end to end', async () => {
  const env = { DB: fakeD1(), ADMIN_TOKEN: ADMIN }
  const wallet = Wallet.createRandom()
  const reg = { username: 'tess', email: 'tess@example.com', address: wallet.address, issuedAt: new Date().toISOString() }
  reg.signature = await wallet.signMessage(statementFor(reg))
  const post = (path, body) => worker.fetch(new Request(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), env)
  const created = await (await post('/v1/accounts', reg)).json()
  const found = await worker.fetch(new Request(`${API}/v1/admin/accounts?q=tess`, { headers: { authorization: `Bearer ${ADMIN}` } }), env)
  assert.equal((await found.json()).total, 1)
  const del = { account: created.id, username: 'tess', address: wallet.address, issuedAt: new Date().toISOString(), nonce: 'n'.repeat(22) }
  del.signature = await wallet.signMessage(deletionStatementFor(del))
  assert.equal((await post('/v1/accounts/delete', del)).status, 200)
  const after = await worker.fetch(new Request(`${API}/v1/admin/accounts?q=tess`, { headers: { authorization: `Bearer ${ADMIN}` } }), env)
  assert.equal((await after.json()).total, 0)
})
