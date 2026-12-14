import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHAINS, CHAIN_BY_ID, DEFAULT_CHAIN_IDS } from '../src/shared/chains.ts'
import {
  addressExplorerUrl,
  balancesByNetwork,
  explorerHost,
  isReadOn,
  kindLabel,
  networkChange,
  reachability,
  walletNetworks
} from '../src/renderer/src/lib/walletDetail.ts'

const EVM = '0x52908400098527886E0F7030069857D2E4169EE7'
const chain = (key) => CHAINS.find((c) => c.key === key)

function wallet(over = {}) {
  return {
    kind: 'browser',
    family: 'evm',
    providerName: 'MetaMask',
    connectionId: 'c1',
    chainIds: [...DEFAULT_CHAIN_IDS],
    ...over
  }
}

function balance(chainId, symbol, value, amount = 1) {
  return { walletId: 'w', tokenKey: `${chainId}:${symbol}`, chainId, symbol, raw: '1', amount, value, stale: false }
}

test('explorer links point at the address page on every kind of chain', () => {
  assert.equal(addressExplorerUrl(CHAIN_BY_ID.get(1), EVM), `https://etherscan.io/address/${EVM}`)
  assert.equal(addressExplorerUrl(chain('astar'), EVM), `https://astar.subscan.io/account/${EVM}`)
  assert.equal(addressExplorerUrl(chain('bitcoin'), 'bc1qxyz'), 'https://mempool.space/address/bc1qxyz')
  assert.equal(addressExplorerUrl(chain('dogecoin'), 'DAbc'), 'https://blockchair.com/dogecoin/address/DAbc')
  assert.equal(addressExplorerUrl(chain('solana'), 'So1'), 'https://solscan.io/account/So1')
  assert.equal(addressExplorerUrl(chain('tron'), 'T9y'), 'https://tronscan.org/#/address/T9y')
  assert.equal(addressExplorerUrl(chain('xrp'), 'rAbc'), 'https://livenet.xrpl.org/accounts/rAbc')
  // Every chain gives an https link, which is all the main process will open.
  for (const c of CHAINS) assert.match(addressExplorerUrl(c, EVM), /^https:\/\/[^/]+\/.+/, c.key)
  assert.equal(explorerHost(CHAIN_BY_ID.get(1)), 'etherscan.io')
  assert.equal(explorerHost({ explorer: 'not a url' }), 'block explorer')
})

test('kind labels say where the key lives', () => {
  assert.equal(kindLabel(wallet()), 'MetaMask, in your browser')
  assert.equal(kindLabel(wallet({ kind: 'walletconnect', providerName: 'Rainbow' })), 'Rainbow, on your phone')
  assert.equal(kindLabel(wallet({ kind: 'frame' })), 'Frame, on this computer')
  assert.equal(kindLabel(wallet({ kind: 'hardware', providerName: 'Ledger' }), { device: 'trezor' }), 'Trezor over USB')
  assert.equal(kindLabel(wallet({ kind: 'hardware', providerName: null })), 'Hardware wallet over USB')
  assert.equal(kindLabel(wallet({ kind: 'readonly', providerName: null })), 'Tracked address, read-only')
  assert.equal(kindLabel(wallet({ kind: 'readonly', providerName: 'Exodus' })), 'Exodus address, tracked read-only')
})

test('reachability explains each state and what to do', () => {
  const ro = reachability(wallet({ kind: 'readonly', connectionId: null }))
  assert.equal(ro.state, 'readonly')
  assert.equal(ro.canSend, false)

  const unlinked = reachability(wallet({ connectionId: null }))
  assert.equal(unlinked.state, 'unlinked')
  assert.equal(unlinked.action, 'connect')
  assert.equal(unlinked.canSend, false)
  // A connection id that no longer resolves is the same as none.
  assert.equal(reachability(wallet(), undefined).state, 'unlinked')

  const live = reachability(wallet(), { active: true })
  assert.deepEqual([live.state, live.title, live.canSend], ['reachable', 'Reachable through MetaMask', true])

  // A browser wallet with its connector closed can still send: the connector reopens.
  const browserAway = reachability(wallet(), { active: false })
  assert.deepEqual([browserAway.state, browserAway.action, browserAway.canSend], ['away', 'open-connector', true])

  const usb = reachability(wallet({ kind: 'hardware', providerName: 'Ledger' }), { active: false, device: 'ledger' })
  assert.equal(usb.title, 'Ledger not plugged in')
  assert.equal(usb.canSend, false)
  assert.equal(reachability(wallet({ kind: 'hardware' }), { active: true, device: 'trezor' }).title, 'Trezor is plugged in')

  const frame = reachability(wallet({ kind: 'frame', providerName: 'Frame' }), { active: false })
  assert.deepEqual([frame.action, frame.canSend], [null, false])

  const phone = reachability(wallet({ kind: 'walletconnect', providerName: 'Rainbow' }), { active: false })
  assert.deepEqual([phone.action, phone.canSend], ['connect', false])
  assert.match(phone.hint, /Rainbow/)
})

test('balances group by network, biggest first', () => {
  const groups = balancesByNetwork(
    [balance(1, 'USDC', 10), balance(8453, 'ETH', 500), balance(1, 'ETH', 200), balance(999999, 'X', 1e9), balance(1, 'DAI', 0, 5)],
    CHAINS
  )
  assert.deepEqual(
    groups.map((g) => [g.chain.key, g.total]),
    [
      ['base', 500],
      ['ethereum', 210]
    ]
  )
  assert.deepEqual(
    groups[1].balances.map((b) => b.symbol),
    ['ETH', 'USDC', 'DAI']
  )
  assert.deepEqual(balancesByNetwork([], CHAINS), [])
})

test('a network is read only when it is on for the wallet and, for EVM, in Settings', () => {
  const w = wallet({ chainIds: [1, 8453] })
  assert.equal(isReadOn(w, CHAIN_BY_ID.get(1), [1]), true)
  assert.equal(isReadOn(w, CHAIN_BY_ID.get(8453), [1]), false)
  assert.equal(isReadOn(w, CHAIN_BY_ID.get(10), [1, 10]), false)
  assert.equal(isReadOn(wallet({ family: 'utxo', chainIds: [-1] }), chain('bitcoin'), []), true)
})

test('network lists: the ones on sorted by value, the rest searchable with test networks last', () => {
  const w = wallet({ chainIds: [1, 8453, 10, 137] })
  const enabled = [1, 8453, 10]
  const totals = new Map([
    [8453, 40],
    [1, 900]
  ])
  const { on, more } = walletNetworks(w, CHAINS, enabled, totals)
  assert.deepEqual(
    on.map((c) => c.id),
    [1, 8453, 10]
  )
  const evmCount = CHAINS.filter((c) => c.family === 'evm').length
  assert.equal(on.length + more.length, evmCount)
  // Polygon is on for the wallet but off in Settings, so it's among the others.
  assert.ok(more.some((c) => c.id === 137))
  assert.ok(more.every((c) => c.family === 'evm'))
  const firstTest = more.findIndex((c) => c.testnet)
  if (firstTest >= 0) assert.ok(more.slice(firstTest).every((c) => c.testnet))

  assert.deepEqual(
    walletNetworks(w, CHAINS, enabled, totals, 'polygon').more.map((c) => c.id),
    [137]
  )
  assert.deepEqual(
    walletNetworks(w, CHAINS, enabled, totals, ' 137 ').more.map((c) => c.id),
    [137]
  )
  assert.equal(walletNetworks(w, CHAINS, enabled, totals, 'no such network').more.length, 0)

  const btc = walletNetworks(wallet({ family: 'utxo', chainIds: [-1] }), CHAINS, enabled, new Map())
  assert.deepEqual(
    btc.on.map((c) => c.key),
    ['bitcoin']
  )
  assert.deepEqual(btc.more, [])
})

test('switching a network on or off saves the right things', () => {
  const w = wallet({ chainIds: [1, 8453] })
  const eth = CHAIN_BY_ID.get(1)
  const base = CHAIN_BY_ID.get(8453)
  const op = CHAIN_BY_ID.get(10)

  // On for this wallet and already on in Settings.
  assert.deepEqual(networkChange(w, op, true, [1, 8453, 10]), { chainIds: [1, 8453, 10] })
  // Off in Settings too: both change.
  assert.deepEqual(networkChange(w, op, true, [1, 8453]), { chainIds: [1, 8453, 10], enabledChains: [1, 8453, 10] })
  // On for the wallet already, off in Settings: only Settings changes.
  assert.deepEqual(networkChange(w, base, true, [1]), { enabledChains: [1, 8453] })
  // Nothing to do.
  assert.equal(networkChange(w, eth, true, [1, 8453]), null)

  // Off: only this wallet.
  assert.deepEqual(networkChange(w, base, false, [1, 8453]), { chainIds: [1] })
  // Never the last network that is actually read.
  assert.equal(networkChange(wallet({ chainIds: [1] }), eth, false, [1]), null)
  assert.equal(networkChange(w, eth, false, [1]), null)
  assert.equal(networkChange(w, op, false, [1, 8453]), null)
})
