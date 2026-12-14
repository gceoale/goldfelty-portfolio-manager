import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isAddress, getAddress } from 'ethers'
import {
  CHAINS,
  CHAIN_BY_ID,
  CHAIN_IDS,
  DEFAULT_CHAIN_IDS,
  TOKENS,
  TOKEN_BY_KEY,
  chainIdsForFamily,
  chainsOfFamily,
  getChain,
  tokenKey,
  tokensForChain,
  txUrl
} from '../src/shared/chains.ts'
import { MORE_EVM_CHAINS } from '../src/shared/evmChains.ts'
import { UTXO_CHAIN_IDS, isSolanaAddress, isTronAddress } from '../src/main/addresses.ts'

/*
 * Rules every chain and token list must keep, whatever goes in them. These
 * check shape, not contents, so adding a network or token shouldn't need a
 * change here.
 */

const FAMILIES = ['evm', 'utxo', 'solana', 'tron', 'xrp']
const EVM = CHAINS.filter((c) => c.family === 'evm')
const isUrl = (s) => {
  try {
    return new URL(s).protocol === 'https:'
  } catch {
    return false
  }
}

/* ---- Chains ---------------------------------------------------------------- */

test('chain ids and keys are unique', () => {
  const ids = CHAINS.map((c) => c.id)
  const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i)
  assert.deepEqual(dupIds, [], 'duplicate chain ids')
  const keys = CHAINS.map((c) => c.key)
  const dupKeys = keys.filter((k, i) => keys.indexOf(k) !== i)
  assert.deepEqual(dupKeys, [], 'duplicate chain keys')
  assert.equal(CHAIN_BY_ID.size, CHAINS.length)
})

test('the extra EVM list doesn’t repeat an id or key', () => {
  const ids = MORE_EVM_CHAINS.map((c) => c.id)
  assert.equal(new Set(ids).size, ids.length)
  const keys = MORE_EVM_CHAINS.map((c) => c.key)
  assert.equal(new Set(keys).size, keys.length)
})

test('every chain has the fields the app relies on', () => {
  for (const c of CHAINS) {
    const at = `${c.name} (${c.id})`
    assert.ok(Number.isSafeInteger(c.id) && c.id !== 0, at)
    assert.ok(FAMILIES.includes(c.family), at)
    for (const field of ['key', 'name', 'shortName', 'nativeSymbol', 'nativeName', 'color']) {
      assert.equal(typeof c[field], 'string', `${at} ${field}`)
      assert.ok(c[field].trim().length > 0, `${at} ${field} is empty`)
      assert.equal(c[field], c[field].trim(), `${at} ${field} has stray spaces`)
    }
    assert.match(c.key, /^[a-z0-9-]+$/, `${at} key`)
    assert.ok(Number.isInteger(c.decimals) && c.decimals >= 0 && c.decimals <= 36, `${at} decimals`)
    assert.ok(Array.isArray(c.rpcUrls) && c.rpcUrls.length > 0, `${at} has no endpoints`)
    assert.equal(new Set(c.rpcUrls).size, c.rpcUrls.length, `${at} lists an endpoint twice`)
    for (const url of c.rpcUrls) assert.ok(isUrl(url), `${at} endpoint ${url} must be https`)
    assert.ok(isUrl(c.explorer), `${at} explorer`)
    assert.ok(c.explorerTx.includes('{hash}'), `${at} explorerTx`)
    assert.ok(isUrl(c.explorerTx.replace('{hash}', 'x')), `${at} explorerTx`)
    assert.equal(typeof c.testnet, 'boolean', at)
    assert.equal(typeof c.canSend, 'boolean', at)
    assert.match(c.color, /^#[0-9a-fA-F]{6}$/, `${at} color`)
  }
})

test('EVM chains: positive EIP-155 ids, 18-decimal native coins, sendable', () => {
  assert.ok(EVM.length > 0)
  for (const c of EVM) {
    assert.ok(c.id > 0, `${c.name} id`)
    assert.ok(c.nativeSymbol.length > 0 && c.nativeSymbol.length <= 12, `${c.name} native symbol`)
    assert.equal(c.decimals, 18, `${c.name} native decimals`)
    assert.ok(c.rpcUrls.length > 0, `${c.name} needs an RPC`)
    assert.equal(c.canSend, true, `${c.name}`)
  }
})

test('chains that aren’t EVM have negative ids, matching the shared constants', () => {
  for (const c of CHAINS.filter((x) => x.family !== 'evm')) assert.ok(c.id < 0, c.name)
  for (const [key, id] of Object.entries(CHAIN_IDS)) {
    assert.ok(CHAIN_BY_ID.has(id), `${key} (${id}) is a chain`)
    assert.equal(CHAIN_BY_ID.get(id).key, key)
  }
  for (const [key, id] of Object.entries(UTXO_CHAIN_IDS)) {
    assert.equal(CHAIN_BY_ID.get(id)?.family, 'utxo', key)
    assert.equal(CHAIN_BY_ID.get(id)?.key, key)
  }
})

test('the default networks exist, are EVM, mainnet, and unique', () => {
  assert.ok(DEFAULT_CHAIN_IDS.length > 0)
  assert.equal(new Set(DEFAULT_CHAIN_IDS).size, DEFAULT_CHAIN_IDS.length)
  for (const id of DEFAULT_CHAIN_IDS) {
    const c = CHAIN_BY_ID.get(id)
    assert.ok(c, `default ${id} exists`)
    assert.equal(c.family, 'evm')
    assert.equal(c.testnet, false)
  }
})

test('getChain, chainsOfFamily and chainIdsForFamily agree with the list', () => {
  for (const c of CHAINS) assert.equal(getChain(c.id), c)
  assert.throws(() => getChain(0))
  assert.throws(() => getChain(123456789123))
  for (const family of FAMILIES) {
    for (const c of chainsOfFamily(family)) assert.equal(c.family, family)
  }
  assert.equal(FAMILIES.reduce((n, f) => n + chainsOfFamily(f).length, 0), CHAINS.length, 'every chain is in exactly one family')
  assert.deepEqual(chainIdsForFamily('evm', []), DEFAULT_CHAIN_IDS, 'nothing enabled falls back to the defaults')
  assert.deepEqual(chainIdsForFamily('evm', [-1, -501]), DEFAULT_CHAIN_IDS, 'non-EVM ids don’t count')
  assert.deepEqual(chainIdsForFamily('evm', [EVM[0].id]), [EVM[0].id])
  assert.deepEqual(chainIdsForFamily('utxo', [1]), chainsOfFamily('utxo').map((c) => c.id))
})

test('txUrl puts the hash in the explorer link, escaped', () => {
  for (const c of CHAINS) {
    const url = txUrl(c, '0xabc')
    assert.ok(url.includes('0xabc'), c.name)
    assert.ok(!url.includes('{hash}'), c.name)
  }
  const nasty = txUrl(CHAINS[0], '../../x?y#z')
  assert.ok(!nasty.includes('../'), 'a hash can’t walk the explorer path')
  assert.ok(!nasty.includes('#z'))
})

/* ---- Tokens ---------------------------------------------------------------- */

test('token keys are unique and match their chain and address', () => {
  const keys = TOKENS.map((t) => t.key)
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i)
  assert.deepEqual(dup, [], 'duplicate token keys')
  assert.equal(TOKEN_BY_KEY.size, TOKENS.length)
  for (const t of TOKENS) assert.equal(t.key, tokenKey(t.chainId, t.address), t.key)
})

test('no chain lists the same token contract twice', () => {
  const seen = new Map()
  for (const t of TOKENS.filter((x) => x.address !== null)) {
    // EVM addresses compare case-insensitively; base58 ones exactly.
    const id = `${t.chainId}:${t.address.startsWith('0x') ? t.address.toLowerCase() : t.address}`
    assert.ok(!seen.has(id), `${t.symbol} and ${seen.get(id)} share ${id}`)
    seen.set(id, t.symbol)
  }
})

test('every chain has exactly one native token, with the chain’s own symbol and decimals', () => {
  for (const c of CHAINS) {
    const natives = TOKENS.filter((t) => t.chainId === c.id && t.address === null)
    assert.equal(natives.length, 1, c.name)
    assert.equal(natives[0].symbol, c.nativeSymbol, c.name)
    assert.equal(natives[0].decimals, c.decimals, c.name)
    assert.equal(natives[0].key, tokenKey(c.id, null))
  }
})

test('every token belongs to a known chain and has sane fields', () => {
  for (const t of TOKENS) {
    const chain = CHAIN_BY_ID.get(t.chainId)
    assert.ok(chain, `${t.key} is on an unknown chain`)
    assert.ok(Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 36, `${t.key} decimals ${t.decimals}`)
    assert.ok(typeof t.symbol === 'string' && t.symbol.trim().length > 0 && t.symbol === t.symbol.trim(), `${t.key} symbol`)
    assert.ok(typeof t.name === 'string' && t.name.trim().length > 0, `${t.key} name`)
    assert.ok(t.priceId === null || (typeof t.priceId === 'string' && /^[a-z0-9-]+$/.test(t.priceId)), `${t.key} priceId ${t.priceId}`)
    assert.match(t.color, /^#[0-9a-fA-F]{6}$/, `${t.key} color`)
    if (chain.testnet) assert.equal(t.priceId, null, `${t.key}: testnet tokens are never priced, so never charged`)
  }
})

test('token contract addresses are valid for their chain', () => {
  for (const t of TOKENS.filter((x) => x.address !== null)) {
    const family = CHAIN_BY_ID.get(t.chainId).family
    if (family === 'evm') {
      assert.ok(isAddress(t.address), `${t.key} is not an EVM address`)
      assert.notEqual(t.address.toLowerCase(), '0x0000000000000000000000000000000000000000', `${t.key} is the zero address`)
      // A mixed-case address must carry a correct checksum, or it's probably a typo.
      if (t.address !== t.address.toLowerCase()) assert.equal(t.address, getAddress(t.address), `${t.key} checksum`)
    } else if (family === 'solana') {
      assert.ok(isSolanaAddress(t.address), `${t.key} is not a Solana address`)
    } else if (family === 'tron') {
      assert.ok(isTronAddress(t.address), `${t.key} is not a Tron address`)
    } else {
      assert.fail(`${t.key}: Goldfelty has no tokens on ${family} chains`)
    }
  }
})

test('tokensForChain returns only that chain’s tokens, native first', () => {
  for (const c of CHAINS) {
    const list = tokensForChain(c.id)
    assert.ok(list.length >= 1, c.name)
    assert.ok(list.every((t) => t.chainId === c.id), c.name)
    assert.equal(list[0].address, null, `${c.name}: native first`)
  }
  assert.deepEqual(tokensForChain(123456789123), [])
})

test('tokenKey lowercases EVM addresses only', () => {
  assert.equal(tokenKey(1, null), '1:native')
  assert.equal(tokenKey(1, '0xAbC0000000000000000000000000000000000001'), '1:0xabc0000000000000000000000000000000000001')
  assert.equal(tokenKey(-501, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), '-501:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
})
