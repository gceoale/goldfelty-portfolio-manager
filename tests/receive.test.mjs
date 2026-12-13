import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addressGroups,
  clipboardText,
  initialWallet,
  networksFor,
  pickRoute,
  receiveGuidance,
  routeKey,
  shouldCopyOnShortcut,
  walletChoices
} from '../src/renderer/src/lib/receive.ts'
import { CHAINS, CHAIN_BY_ID } from '../src/shared/chains.ts'

const EVM = '0x52908400098527886E0F7030069857D2E4169EE7'
const BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'

function route(walletId, chainId, extra = {}) {
  const chain = CHAIN_BY_ID.get(chainId)
  return {
    walletId,
    walletLabel: `Wallet ${walletId}`,
    walletColor: '#888',
    walletKind: 'browser',
    providerName: 'MetaMask',
    providerId: null,
    chainId,
    chainName: chain.name,
    chainColor: chain.color,
    tokenKey: `${chainId}:native`,
    address: EVM,
    amount: 0,
    value: 0,
    sufficient: true,
    reachable: true,
    ...extra
  }
}

const chainByKey = (key) => CHAINS.find((c) => c.key === key)

test('addressGroups splits EVM addresses after 0x and others from the start', () => {
  const evm = addressGroups(EVM)
  assert.equal(evm[0], '0x')
  assert.equal(evm.length, 11)
  assert.equal(evm.join(''), EVM)
  assert.ok(evm.slice(1).every((g) => g.length === 4))

  const btc = addressGroups(BTC)
  assert.equal(btc[0], 'bc1q')
  assert.equal(btc.join(''), BTC)
  assert.ok(!btc.includes('0x'))
})

test('clipboardText removes the reading spaces and line breaks', () => {
  assert.equal(clipboardText('0x 5290 8400\n0985 2788'), '0x5290840009852788')
  assert.equal(clipboardText(addressGroups(BTC).join(' ')), BTC)
})

test('walletChoices lists each wallet once with its network count', () => {
  const routes = [route('a', 1), route('a', 8453), route('b', 1, { address: '0xabc' })]
  const wallets = walletChoices(routes)
  assert.deepEqual(
    wallets.map((w) => [w.walletId, w.networks]),
    [
      ['a', 2],
      ['b', 1]
    ]
  )
  assert.equal(wallets[1].address, '0xabc')
})

test('networksFor returns one wallet’s networks by name', () => {
  const routes = [route('a', 8453), route('a', 1), route('b', 10)]
  assert.deepEqual(
    networksFor(routes, 'a').map((r) => r.chainName),
    ['Base', 'Ethereum']
  )
  assert.deepEqual(networksFor(routes, null), [])
})

test('pickRoute keeps the chosen network, picks a lone one, and otherwise asks', () => {
  const routes = [route('a', 1), route('a', 8453), route('b', 8453), route('c', 1)]
  assert.equal(pickRoute(routes, 'b', 1), routeKey(routes[2]), 'only network')
  assert.equal(pickRoute(routes, 'a', 8453), routeKey(routes[1]), 'same network kept')
  assert.equal(pickRoute(routes, 'a', null), null, 'several networks: no guess')
  assert.equal(pickRoute(routes, 'a', 10), null, 'previous network not offered: no guess')
  assert.equal(pickRoute(routes, null, 1), null)
})

test('initialWallet only preselects when there is one wallet', () => {
  assert.equal(initialWallet([route('a', 1), route('a', 10)]), 'a')
  assert.equal(initialWallet([route('a', 1), route('b', 1)]), null)
  assert.equal(initialWallet([]), null)
})

test('guidance names the asset and network in the headline', () => {
  const g = receiveGuidance({ symbol: 'ETH', chain: chainByKey('base'), walletKind: 'browser', providerName: 'MetaMask' })
  assert.equal(g.headline, 'Send only ETH on Base to this address.')
  assert.match(g.consequence, /won’t arrive on Base/)
})

test('EVM guidance explains the shared address and asks for the chosen network', () => {
  const g = receiveGuidance({ symbol: 'USDC', chain: chainByKey('arbitrum'), token: { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' }, walletKind: 'browser', providerName: null })
  assert.ok(g.notes.some((n) => /same on every EVM network/.test(n) && /choose Arbitrum/.test(n)))
})

test('non-EVM guidance has no EVM note, and adds what the network needs', () => {
  const btc = receiveGuidance({ symbol: 'BTC', chain: chainByKey('bitcoin'), walletKind: 'browser', providerName: 'Phantom' })
  assert.ok(!btc.notes.some((n) => /EVM/.test(n)))
  assert.ok(btc.notes.some((n) => /Lightning/.test(n)))

  const xrp = receiveGuidance({ symbol: 'XRP', chain: chainByKey('xrp'), walletKind: 'hardware', providerName: 'Ledger' })
  assert.ok(xrp.notes.some((n) => /reserve/.test(n)))
  assert.ok(xrp.notes.some((n) => /Ledger Live/.test(n)), 'hardware wallets get the on-device check')

  const usdt = receiveGuidance({ symbol: 'USDT', chain: chainByKey('tron'), token: { address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' }, walletKind: 'browser', providerName: null })
  assert.ok(usdt.notes.some((n) => /TRC-20/.test(n) && /TRX/.test(n)))
  const trx = receiveGuidance({ symbol: 'TRX', chain: chainByKey('tron'), walletKind: 'browser', providerName: null })
  assert.ok(!trx.notes.some((n) => /TRC-20/.test(n)))
})

test('the copy shortcut uses the platform key and stays out of the way', () => {
  const base = { key: 'c', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isMac: false, hasSelection: false, inEditable: false }
  assert.equal(shouldCopyOnShortcut({ ...base, ctrlKey: true }), true)
  assert.equal(shouldCopyOnShortcut({ ...base, key: 'C', ctrlKey: true }), true)
  assert.equal(shouldCopyOnShortcut({ ...base, metaKey: true }), false, 'Cmd is not the copy key off a Mac')
  assert.equal(shouldCopyOnShortcut({ ...base, isMac: true, metaKey: true }), true)
  assert.equal(shouldCopyOnShortcut({ ...base, isMac: true, ctrlKey: true }), false)
  assert.equal(shouldCopyOnShortcut({ ...base, ctrlKey: true, hasSelection: true }), false, 'a selection copies normally')
  assert.equal(shouldCopyOnShortcut({ ...base, ctrlKey: true, inEditable: true }), false, 'text fields copy normally')
  assert.equal(shouldCopyOnShortcut({ ...base, ctrlKey: true, shiftKey: true }), false)
  assert.equal(shouldCopyOnShortcut({ ...base, key: 'v', ctrlKey: true }), false)
})
