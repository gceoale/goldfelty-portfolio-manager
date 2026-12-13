import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { Interface, parseUnits } from 'ethers'
import { TOKENS, tokenKey } from '../src/shared/chains.ts'
import { parseAmount as parseTyped, amountProblem } from '../src/renderer/src/lib/sendForm.ts'

/*
 * Amounts, from what the user types to the base units the wallet is asked to
 * send, and the lookalike-address warning. The main process parses the amount
 * itself (transfers.ts); the form's parser only catches mistakes early.
 */

const USER = '0x52908400098527886E0F7030069857D2E4169EE7'
const FRIEND = '0xde709f2102306220921060314715629080e2fb77'

// A local server playing the price API and a JSON-RPC node, so nothing leaves this machine.
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  if (req.url.startsWith('/simple/price')) {
    const q = new URL(req.url, 'http://x').searchParams
    const cur = q.get('vs_currencies') ?? 'usd'
    const PRICES = { ethereum: 2_000, 'usd-coin': 1, tether: 1 }
    return res.end(JSON.stringify(Object.fromEntries((q.get('ids') ?? '').split(',').filter((id) => PRICES[id]).map((id) => [id, { [cur]: PRICES[id], [`${cur}_24h_change`]: 0 }]))))
  }
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const one = (m) => ({ jsonrpc: '2.0', id: m.id, result: m.method === 'eth_blockNumber' ? '0x1' : m.method === 'eth_chainId' ? '0x1' : null })
    const parsed = JSON.parse(body || '{}')
    res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)))
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))

const { executeTransfer, quoteTransfer, lookalikeOf, SendError } = await import('../src/main/transfers.ts')
const { Store } = await import('../src/main/store.ts')
const { registerConnectionAccounts } = await import('../src/main/wallets.ts')
const { DEFAULT_SETTINGS } = await import('../src/main/settings.ts')
const { disposeProviders, useOnlyCustomEndpointsForTests } = await import('../src/main/rpc.ts')
const { setFeeRecipientForTests } = await import('../src/main/fees.ts')

const local = `http://127.0.0.1:${server.address().port}`
const SETTINGS = { ...DEFAULT_SETTINGS, priceProviderUrl: local, customRpc: { 1: local } }
useOnlyCustomEndpointsForTests(true)
setFeeRecipientForTests(null) // amounts only: no fee transaction to account for

test.after(() => {
  setFeeRecipientForTests(undefined)
  useOnlyCustomEndpointsForTests(false)
  disposeProviders()
  server.closeAllConnections()
  server.close()
})

const ETH = TOKENS.find((t) => t.key === tokenKey(1, null))
// Any 6-decimal token on Ethereum (USDC, USDT, …): which one doesn't matter.
const SIX = TOKENS.find((t) => t.chainId === 1 && t.address !== null && t.decimals === 6)
const erc20 = new Interface(['function transfer(address,uint256)'])

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-amounts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir)
  store.open(randomBytes(32))
  const [wallet] = registerConnectionAccounts(
    store,
    { id: 'frame', kind: 'frame', family: 'evm', name: 'Frame', providerId: 'frame-desktop', rdns: null, icon: null, accounts: [USER], chainIds: [1], connectedAt: 1, active: true, topic: null },
    [1]
  )
  const sent = []
  const sender = { isReachable: () => true, sendTransaction: async (_c, _chain, tx) => (sent.push(tx), '0x' + 'a'.repeat(64)) }
  const send = (token, amount, to = FRIEND) => executeTransfer(store, SETTINGS, sender, { walletId: wallet.id, tokenKey: token.key, to, amount, feeUnits: '0' })
  return { store, wallet, sent, send }
}

/** The base units the wallet was asked to move. */
function unitsOf(tx) {
  if (tx.data) return erc20.decodeFunctionData('transfer', tx.data)[1]
  return BigInt(tx.value)
}

/* ---- Decimal strings to base units ----------------------------------------- */

test('decimal amounts become exact base units', async (t) => {
  const { sent, send } = setup(t)
  const cases = [
    [ETH, '1', 10n ** 18n],
    [ETH, '1.5', 15n * 10n ** 17n],
    [ETH, '0.000000000000000001', 1n],
    [ETH, '.5', 5n * 10n ** 17n],
    [ETH, '  2.25  ', 225n * 10n ** 16n],
    [ETH, '007', 7n * 10n ** 18n],
    // Far beyond what a float holds exactly: no precision is lost on the way.
    [ETH, '123456789012345678.123456789012345678', 123456789012345678123456789012345678n],
    [ETH, '1.100000000000000000', 11n * 10n ** 17n]
  ]
  for (const [token, amount, expected] of cases) {
    sent.length = 0
    await send(token, amount)
    assert.equal(sent.length, 1, amount)
    assert.equal(unitsOf(sent[0]), expected, `${amount} ${token.symbol}`)
  }
})

test('a 6-decimal token is counted in its own decimals', async (t) => {
  if (!SIX) return t.skip('no 6-decimal token on Ethereum in the list')
  const { sent, send } = setup(t)
  await send(SIX, '1.5')
  assert.equal(unitsOf(sent[0]), 1_500_000n)
  assert.equal(sent[0].to.toLowerCase(), SIX.address.toLowerCase(), 'sent through the token contract')
  sent.length = 0
  await send(SIX, '0.000001')
  assert.equal(unitsOf(sent[0]), 1n)
})

async function refused(send, token, amount) {
  await assert.rejects(
    send(token, amount),
    (e) => e instanceof SendError && e.code === 'BAD_AMOUNT',
    `${JSON.stringify(amount)} should be refused as BAD_AMOUNT`
  )
}

test('anything that isn’t a plain positive decimal is refused before the wallet is asked', async (t) => {
  const { sent, send } = setup(t)
  for (const amount of [
    '',
    '   ',
    '0',
    '0.0',
    '-0',
    '-1',
    '-0.5',
    '+1',
    '1,000', // thousands separator
    '1,5', // decimal comma
    '1 000',
    '1e18', // exponent
    '1E2',
    '1e-6',
    '0x10',
    'Infinity',
    'NaN',
    'abc',
    '1.2.3',
    '1_000',
    '١'
  ]) {
    await refused(send, ETH, amount)
  }
  assert.equal(sent.length, 0, 'nothing reached the wallet')
})

test('more decimals than the token has is refused, not rounded', async (t) => {
  const { sent, send } = setup(t)
  await refused(send, ETH, '0.0000000000000000001') // 19 places
  if (SIX) await refused(send, SIX, '1.1234567')
  assert.equal(sent.length, 0)
})

test('the quote refuses the same bad amounts', async (t) => {
  const { store, wallet } = setup(t)
  for (const amount of ['', '0', '-1', '1,5', '1e3']) {
    await assert.rejects(quoteTransfer(store, SETTINGS, { walletId: wallet.id, tokenKey: ETH.key, to: FRIEND, amount }), (e) => e.code === 'BAD_AMOUNT', amount)
  }
})

test('amounts past the largest on-chain value are refused as BAD_AMOUNT', async (t) => {
  const { sent, send } = setup(t)
  // 2^256 wei, written in ETH: one more than any wallet could hold.
  const tooBig = formatUnitsExact(2n ** 256n, 18)
  await refused(send, ETH, tooBig)
  assert.equal(sent.length, 0)
})

function formatUnitsExact(units, decimals) {
  const s = units.toString().padStart(decimals + 1, '0')
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`
}

/* ---- The form and the main process agree ----------------------------------- */

test('whatever the form accepts, the main process reads as the same amount', () => {
  const typed = ['0.25', ' 1.5 ', '.5', '3.', '007.5', '1,250.50', '1,000,000', '0.000001', '123456789.123456789']
  for (const text of typed) {
    const parsed = parseTyped(text)
    assert.equal(parsed.ok, true, text)
    // The form sends `value`; the main process parses it with the token's decimals.
    const units = parseUnits(parsed.value, 18)
    assert.ok(units > 0n, text)
    const plain = text.trim().replace(/,/g, '')
    assert.equal(units, parseUnits(plain.startsWith('.') ? `0${plain}` : plain.endsWith('.') ? plain.slice(0, -1) : plain, 18), text)
  }
})

test('what the form refuses, it refuses for the same reasons the main process would', () => {
  for (const text of ['0,5', '1,000', '1e18', '-1', '+1', 'abc', '1.2.3']) {
    assert.equal(parseTyped(text).ok, false, text)
  }
  // Valid numbers with too many places or no value are caught by amountProblem.
  assert.match(amountProblem('1.1234567', { decimals: 6, symbol: 'USDC', available: null }), /6 decimal places/)
  assert.match(amountProblem('0', { decimals: 6, symbol: 'USDC', available: null }), /above zero/)
})

/* ---- Lookalike addresses ---------------------------------------------------- */

const KNOWN = '0xde709f2102306220921060314715629080e2fb77'
// Same first four hex digits and last four, different in between: what a poisoner generates.
const LOOKALIKE = '0xde70' + '1'.repeat(32) + '2fb77'.slice(1)

test('a recipient matching a known address’s start and end, but not the rest, is flagged', () => {
  assert.equal(LOOKALIKE.length, KNOWN.length)
  assert.equal(lookalikeOf(LOOKALIKE, [KNOWN]), KNOWN)
  assert.equal(lookalikeOf(LOOKALIKE.toUpperCase().replace('0X', '0x'), [KNOWN]), KNOWN, 'case doesn’t hide it')
})

test('the known address itself, in any case, is never a lookalike', () => {
  assert.equal(lookalikeOf(KNOWN, [KNOWN]), null)
  assert.equal(lookalikeOf(KNOWN.toUpperCase().replace('0X', '0x'), [KNOWN]), null)
  // Even when it also resembles another address you've used.
  assert.equal(lookalikeOf(KNOWN, [LOOKALIKE, KNOWN]), null)
})

test('different starts or ends, or nothing known, are not lookalikes', () => {
  assert.equal(lookalikeOf(LOOKALIKE, []), null)
  const otherStart = '0xdf70' + LOOKALIKE.slice(6)
  const otherEnd = LOOKALIKE.slice(0, -1) + '8'
  assert.equal(lookalikeOf(otherStart, [KNOWN]), null)
  assert.equal(lookalikeOf(otherEnd, [KNOWN]), null)
  assert.equal(lookalikeOf(FRIEND, [USER]), null)
})

test('lookalikes are caught on other chains’ formats too', () => {
  const sol = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const solLike = 'EPjFWd' + 'x'.repeat(sol.length - 10) + 'Dt1v'
  assert.equal(lookalikeOf(solLike, [sol]), sol)
  assert.equal(lookalikeOf(sol, [sol]), null)
})

test('a base58 address that differs only in letter case is a lookalike, not the same address', () => {
  const sol = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const caseOnly = sol.slice(0, 10) + sol.slice(10, 20).toLowerCase() + sol.slice(20)
  assert.notEqual(caseOnly, sol)
  assert.equal(lookalikeOf(caseOnly, [sol], 'solana'), sol)
  assert.equal(lookalikeOf(sol, [sol], 'solana'), null)
  // EVM checksums are only letter case, so there it is the same address.
  assert.equal(lookalikeOf(KNOWN.toLowerCase(), [KNOWN], 'evm'), null)
})

test('the quote warns about a lookalike of an address you’ve sent to, and not about that address', async (t) => {
  const { store, wallet } = setup(t)
  store.addTransfer({ id: 't1', direction: 'out', walletId: wallet.id, chainId: 1, symbol: 'ETH', amount: 1, value: 0, counterparty: KNOWN, hash: '0x' + '1'.repeat(64), at: 1, status: 'confirmed', kind: 'transfer' })
  const quote = (to) => quoteTransfer(store, SETTINGS, { walletId: wallet.id, tokenKey: ETH.key, to, amount: '0.1' })

  const flagged = await quote(LOOKALIKE)
  const warning = flagged.warnings.find((w) => /lookalike/i.test(w))
  assert.ok(warning, flagged.warnings.join(' | '))
  assert.ok(warning.includes(KNOWN.slice(0, 6)) && warning.includes(KNOWN.slice(-4)), 'names the address it resembles')

  const fine = await quote(KNOWN)
  assert.equal(fine.warnings.some((w) => /lookalike/i.test(w)), false, fine.warnings.join(' | '))
})

test('a lookalike of one of your own wallets is flagged too', async (t) => {
  const { store, wallet } = setup(t)
  const ownLike = (USER.slice(0, 6) + '0'.repeat(32) + USER.slice(-4)).toLowerCase()
  const q = await quoteTransfer(store, SETTINGS, { walletId: wallet.id, tokenKey: ETH.key, to: ownLike, amount: '0.1' })
  assert.ok(q.warnings.some((w) => /lookalike/i.test(w)), q.warnings.join(' | '))
})
