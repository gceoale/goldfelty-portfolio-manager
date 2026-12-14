import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getAddress, ZeroAddress } from 'ethers'
import { CHAIN_BY_ID, TOKENS, TOKEN_BY_KEY, tokenKey, tokensForChain } from '../src/shared/chains.ts'
import { ONCHAIN_SYMBOLS, base58Decode, base58Encode, decodeAbiString, decodeUint } from '../scripts/verify-tokens.mjs'

const seeded = TOKENS.filter((t) => t.address !== null)
const where = (t) => `${CHAIN_BY_ID.get(t.chainId)?.name ?? t.chainId} ${t.symbol} ${t.address}`

test('every token has a unique key, and no chain lists one contract twice', () => {
  assert.equal(TOKEN_BY_KEY.size, TOKENS.length, 'no duplicate keys')
  const seen = new Set()
  for (const t of seeded) {
    const id = `${t.chainId}:${t.address.startsWith('0x') ? t.address.toLowerCase() : t.address}`
    assert.ok(!seen.has(id), `duplicate ${where(t)}`)
    seen.add(id)
    assert.equal(t.key, tokenKey(t.chainId, t.address), where(t))
  }
})

test('addresses are well formed for their chain: EIP-55 on EVM, base58 on Solana and Tron', () => {
  for (const t of seeded) {
    const chain = CHAIN_BY_ID.get(t.chainId)
    assert.ok(chain, `unknown chain for ${where(t)}`)
    assert.ok(!chain.testnet, `testnet token ${where(t)}`)
    if (chain.family === 'evm') {
      assert.equal(getAddress(t.address), t.address, `checksummed ${where(t)}`)
      assert.notEqual(t.address, ZeroAddress, where(t))
    } else if (chain.family === 'solana') {
      assert.equal(base58Decode(t.address).length, 32, where(t))
    } else if (chain.family === 'tron') {
      assert.match(t.address, /^T[1-9A-HJ-NP-Za-km-z]{33}$/, where(t))
    } else {
      assert.fail(`no tokens expected on ${chain.family}: ${where(t)}`)
    }
  }
})

test('decimals, symbols, names, colours and price ids are sane', () => {
  for (const t of TOKENS) {
    assert.ok(Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 36, `decimals ${where(t)}`)
    assert.ok(t.symbol.length > 0 && t.symbol === t.symbol.trim() && !/\s/.test(t.symbol), `symbol ${where(t)}`)
    assert.ok(t.name.trim().length > 0, `name ${where(t)}`)
    assert.match(t.color, /^#[0-9a-f]{6}$/i, `color ${where(t)}`)
    if (CHAIN_BY_ID.get(t.chainId)?.testnet) continue
    assert.equal(typeof t.priceId, 'string', `price id ${where(t)}`)
    assert.match(t.priceId, /^[a-z0-9][a-z0-9-]*$/, `price id ${where(t)}`)
  }
})

test('tokens that share a symbol share a price id, since holdings are grouped by symbol', () => {
  const bySymbol = new Map()
  for (const t of TOKENS) if (t.priceId) bySymbol.set(t.symbol, [...(bySymbol.get(t.symbol) ?? []), t])
  for (const t of seeded) {
    for (const other of bySymbol.get(t.symbol) ?? []) {
      assert.equal(other.priceId, t.priceId, `${where(t)} vs ${where(other)}`)
    }
  }
})

test('every on-chain symbol exception names a seeded token and differs from what it is shown as', () => {
  for (const [key, onchain] of Object.entries(ONCHAIN_SYMBOLS)) {
    const token = TOKEN_BY_KEY.get(key)
    assert.ok(token, `${key} is not seeded`)
    assert.notEqual(onchain, token.symbol, key)
  }
})

test('widely held tokens are known on the biggest networks', () => {
  const has = (chainId, symbol) => tokensForChain(chainId).some((t) => t.symbol === symbol)
  for (const s of ['stETH', 'rETH', 'cbETH', 'weETH', 'AAVE', 'LDO', 'PEPE', 'SHIB', 'ENA', 'ONDO', 'USDe']) assert.ok(has(1, s), `Ethereum ${s}`)
  for (const s of ['cbBTC', 'AERO']) assert.ok(has(8453, s), `Base ${s}`)
  for (const s of ['GMX', 'PENDLE']) assert.ok(has(42161, s), `Arbitrum ${s}`)
  assert.ok(has(56, 'WBNB') && has(43114, 'WAVAX') && has(137, 'WPOL') && has(10, 'VELO'))
  // POL is priced as POL on every chain, not as the retired MATIC listing.
  for (const t of TOKENS.filter((t) => t.symbol === 'POL')) assert.equal(t.priceId, 'polygon-ecosystem-token', where(t))
})

test('the verifier decodes ABI strings, bytes32 symbols, integers and base58', () => {
  const abi =
    '0x' +
    '0000000000000000000000000000000000000000000000000000000000000020' +
    '0000000000000000000000000000000000000000000000000000000000000004' +
    Buffer.from('USDC').toString('hex').padEnd(64, '0')
  assert.equal(decodeAbiString(abi), 'USDC')
  assert.equal(decodeAbiString('0x' + Buffer.from('MKR').toString('hex').padEnd(64, '0')), 'MKR')
  assert.equal(decodeAbiString('0x'), null)
  assert.equal(decodeUint('0x' + '12'.padStart(64, '0')), 18)
  assert.equal(decodeUint('0x'), null)
  const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  assert.equal(base58Encode(base58Decode(mint)), mint)
  assert.deepEqual([...base58Decode('11')], [0, 0])
})
