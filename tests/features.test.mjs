import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { Store } from '../src/main/store.ts'
import { addAlert, checkAlerts, removeAlert } from '../src/main/alerts.ts'
import { activityCsv, holdingsCsv } from '../src/main/exporter.ts'
import { isEnsName } from '../src/main/ens.ts'
import { registerConnectionAccounts } from '../src/main/wallets.ts'
import { tokenKey } from '../src/shared/chains.ts'

const USER = '0x52908400098527886E0F7030069857D2E4169EE7'

function openStore(t) {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-features-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir)
  store.open(randomBytes(32))
  return store
}

async function prices(t, table) {
  const server = createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams
    const cur = q.get('vs_currencies')
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(Object.fromEntries((q.get('ids') ?? '').split(',').filter((id) => table[id]).map((id) => [id, { [cur]: table[id], [`${cur}_24h_change`]: 0 }]))))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${server.address().port}`
}

test('a price alert fires once when its level is crossed, and not before', async (t) => {
  const store = openStore(t)
  const url = await prices(t, { ethereum: 3_100 })
  store.updateSettings({ priceProviderUrl: url })
  const above = addAlert(store, { symbol: 'eth', direction: 'above', price: 3_000 })
  addAlert(store, { symbol: 'ETH', direction: 'below', price: 2_000 })
  assert.equal(above.symbol, 'ETH')
  assert.equal(above.priceId, 'ethereum')

  const seen = []
  const fired = await checkAlerts(store, store.settings, (a, p) => seen.push([a.direction, p]))
  assert.deepEqual(seen, [['above', 3_100]])
  assert.equal(fired.length, 1)
  assert.ok(store.alerts.find((a) => a.id === above.id).firedAt > 0)

  seen.length = 0
  await checkAlerts(store, store.settings, (a, p) => seen.push([a.direction, p]))
  assert.deepEqual(seen, [], 'it does not fire again')
  removeAlert(store, above.id)
  assert.equal(store.alerts.length, 1)
})

test('alerts refuse assets without a price and nonsense levels', (t) => {
  const store = openStore(t)
  assert.throws(() => addAlert(store, { symbol: 'NOPE', direction: 'above', price: 1 }), /no price/)
  assert.throws(() => addAlert(store, { symbol: 'ETH', direction: 'sideways', price: 1 }), /above or below/)
  assert.throws(() => addAlert(store, { symbol: 'ETH', direction: 'above', price: -5 }), /above zero/)
})

test('CSV exports quote anything a spreadsheet would run as a formula', (t) => {
  const store = openStore(t)
  const [wallet] = registerConnectionAccounts(
    store,
    { id: 'frame', kind: 'frame', family: 'evm', name: 'Frame', providerId: 'frame-desktop', rdns: null, icon: null, accounts: [USER], chainIds: [1], connectedAt: 1, active: true, topic: null },
    store.settings.enabledChains
  )
  store.updateWallet(wallet.id, { label: '=HYPERLINK("http://evil","x")' })
  store.cacheBalance(wallet.id, tokenKey(1, null), (10n ** 18n).toString())
  store.cachePrices({ ethereum: { price: 2_000, change24h: 0 } }, 'usd')
  store.addTransfer({ id: 'x', direction: 'out', walletId: wallet.id, chainId: 1, symbol: 'ETH', amount: 0.5, value: 1000, counterparty: '+cmd', hash: '0xabc', at: Date.UTC(2026, 0, 2), status: 'confirmed', kind: 'transfer' })

  const holdings = holdingsCsv(store)
  assert.match(holdings, /^Asset,Network,Wallet/)
  assert.match(holdings, /ETH,Ethereum,"'=HYPERLINK\(""http:\/\/evil"",""x""\)"/)
  assert.match(holdings, /,2000\.00\r\n$/)

  const activity = activityCsv(store)
  assert.match(activity, /2026-01-02T00:00:00\.000Z,Sent,ETH,0\.5,1000\.00,Ethereum/)
  assert.match(activity, /,'\+cmd,/)
  assert.match(activity, /https:\/\/etherscan\.io\/tx\/0xabc/)
})

test('ENS names are recognised, addresses and other text are not', () => {
  assert.equal(isEnsName('vitalik.eth'), true)
  assert.equal(isEnsName('pay.alice.eth'), true)
  assert.equal(isEnsName('0x52908400098527886E0F7030069857D2E4169EE7'), false)
  assert.equal(isEnsName('alice.com'), false)
  assert.equal(isEnsName('.eth'), false)
})

test('hiding small balances is a setting that sticks', (t) => {
  const store = openStore(t)
  assert.equal(store.settings.hideSmallBalances, false)
  store.updateSettings({ hideSmallBalances: true })
  assert.equal(store.settings.hideSmallBalances, true)
  store.updateSettings({ hideSmallBalances: 'yes' })
  assert.equal(store.settings.hideSmallBalances, true, 'only real booleans change it')
})
