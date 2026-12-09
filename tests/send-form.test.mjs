import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  OVER_BALANCE,
  addressGroups,
  amountKeystrokes,
  amountProblem,
  fiatToToken,
  floorDecimal,
  isBalanceWarningFor,
  isRecipientDanger,
  looksLikeAddress,
  maxSendable,
  parseAmount,
  recipientProblem,
  reviewTotals,
  shortfall,
  tokenToFiat
} from '../src/renderer/src/lib/sendForm.ts'

test('amounts: plain decimals pass through, commas are never guessed at', () => {
  assert.deepEqual(parseAmount(''), { ok: null })
  assert.deepEqual(parseAmount('  0.25 '), { ok: true, value: '0.25' })
  assert.deepEqual(parseAmount('.5'), { ok: true, value: '0.5' })
  assert.deepEqual(parseAmount('3.'), { ok: true, value: '3' })
  assert.deepEqual(parseAmount('007.5'), { ok: true, value: '7.5' })
  assert.deepEqual(parseAmount('0.000001'), { ok: true, value: '0.000001' })
  // Unambiguous thousands separators are fine.
  assert.deepEqual(parseAmount('1,250.50'), { ok: true, value: '1250.50' })
  assert.deepEqual(parseAmount('1,000,000'), { ok: true, value: '1000000' })
  // "0,5" must not silently become 5, nor "1,000" become 1 or 1000.
  for (const text of ['0,5', '1,000', '12,5', '1,0000.5']) assert.equal(parseAmount(text).ok, false, text)
  for (const text of ['1.2.3', '..', ',']) assert.equal(parseAmount(text).ok, false, text)
})

test('amounts: keystrokes keep only what a number can hold', () => {
  assert.equal(amountKeystrokes('0.5 ETH'), '0.5')
  assert.equal(amountKeystrokes('$1,234.56'), '1,234.56')
  assert.equal(amountKeystrokes('-3'), '3')
})

test('amounts: problems the form can see before quoting', () => {
  const usdc = { decimals: 6, symbol: 'USDC', available: 100 }
  assert.equal(amountProblem('0', usdc), 'Enter an amount above zero.')
  assert.equal(amountProblem('1.1234567', usdc), 'USDC has at most 6 decimal places.')
  assert.equal(amountProblem('100.01', usdc), OVER_BALANCE)
  assert.equal(amountProblem('100', usdc), null)
  assert.equal(amountProblem('5000', { ...usdc, available: null }), null, 'unknown balance: the wallet decides')
  assert.match(amountProblem('1.5', { decimals: 0, symbol: 'NFT', available: 10 }), /whole number/)
})

test('rounding down never writes exponents and never rounds up', () => {
  assert.equal(floorDecimal(0.29, 8), '0.29')
  assert.equal(floorDecimal(1.23456789, 4), '1.2345')
  assert.equal(floorDecimal(0.0000001, 8), '0.0000001')
  assert.equal(floorDecimal(0.0000001, 6), '0')
  assert.equal(floorDecimal(1e21 / 1e18, 2), '1000')
  assert.equal(floorDecimal(5, 0), '5')
  assert.equal(floorDecimal(-1, 4), '0')
  assert.equal(floorDecimal(Number.NaN, 4), '0')
})

test('fiat and token conversions', () => {
  assert.equal(fiatToToken(100, 2500, 18), '0.04')
  assert.equal(fiatToToken(100, 3000, 18), '0.03333333', 'rounded down to eight places')
  assert.equal(fiatToToken(10, 1, 6), '10')
  assert.equal(fiatToToken(10, 0, 6), '0', 'no price, no conversion')
  assert.equal(tokenToFiat(0.04, 2500), '100.00')
  assert.equal(tokenToFiat(0.333, 3), '1.00')
  assert.equal(tokenToFiat(1, 0), '')
  // The converted amount is never worth more than what was typed.
  for (const [fiat, price] of [[100, 3000], [33.33, 0.7], [1, 61234.5]]) {
    assert.ok(Number(fiatToToken(fiat, price, 8)) * price <= fiat + 1e-9)
  }
})

test('Max leaves room for the fee at its highest rate, and for gas in the same coin', () => {
  assert.equal(maxSendable(1, { feeBps: 50, decimals: 18 }), '0.99502487')
  assert.equal(maxSendable(100, { feeBps: 0, decimals: 6 }), '100')
  assert.equal(maxSendable(1, { feeBps: 50, decimals: 18, networkFee: 0.01 }), '0.98507462')
  assert.equal(maxSendable(0.001, { feeBps: 50, decimals: 18, networkFee: 0.01 }), '0')
  // Amount plus the fee at 0.5% always fits.
  for (const balance of [0.29, 1, 12.3456789, 99999.99]) {
    const max = Number(maxSendable(balance, { feeBps: 50, decimals: 8 }))
    assert.ok(max * 1.005 <= balance, String(balance))
  }
})

test('shortfall counts the network fee only when it is paid in the same coin', () => {
  assert.deepEqual(shortfall({ available: 1, amount: 0.99, fee: 0.00495, networkFee: 0.01, networkFeeInSameAsset: true }), { needed: 1.00495, short: true })
  assert.equal(shortfall({ available: 1, amount: 0.99, fee: 0.00495, networkFee: 0.01, networkFeeInSameAsset: false }).short, false)
  assert.equal(shortfall({ available: 0.3, amount: 0.1, fee: 0.2, networkFee: 0, networkFeeInSameAsset: false }).short, false, 'float noise is not a shortfall')
})

test('recipient: explains what is wrong, for the network being sent on', () => {
  const ok = '0x52908400098527886E0F7030069857D2E4169EE7'
  assert.equal(recipientProblem('evm', 'Ethereum', ''), null)
  assert.equal(recipientProblem('evm', 'Ethereum', ok), null)
  assert.equal(recipientProblem('evm', 'Ethereum', 'vitalik.eth'), null)
  assert.match(recipientProblem('evm', 'Ethereum', ok.slice(0, 30)), /Too short.*this has 28/)
  assert.match(recipientProblem('evm', 'Ethereum', ok + 'a'), /Too long/)
  assert.match(recipientProblem('evm', 'Ethereum', ok.slice(0, 41) + 'g'), /0–9 and a–f/)
  assert.match(recipientProblem('evm', 'Base', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'), /isn’t an address for Base/)
  assert.match(recipientProblem('evm', 'Ethereum', 'alice.sol'), /ENS names ending in \.eth/)
  assert.match(recipientProblem('utxo', 'Bitcoin', ok), /Ethereum-style address\. Bitcoin can only be sent to a Bitcoin address/)
  assert.match(recipientProblem('solana', 'Solana', 'vitalik.eth'), /ENS names only work/)
  assert.match(recipientProblem('tron', 'Tron', 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8 x'), /stray space/)
  assert.equal(recipientProblem('utxo', 'Bitcoin', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'), null)
  assert.equal(looksLikeAddress('evm', ok), true)
  assert.equal(looksLikeAddress('evm', 'name.eth'), true)
  assert.equal(looksLikeAddress('utxo', ok.slice(0, 10)), false)
})

test('addresses are grouped in fours, keeping 0x apart', () => {
  assert.deepEqual(addressGroups('0x5290840009'), ['0x', '5290', '8400', '09'])
  assert.deepEqual(addressGroups('bc1qar0srrr7'), ['bc1q', 'ar0s', 'rrr7'])
  assert.equal(addressGroups('0x52908400098527886E0F7030069857D2E4169EE7').join(''), '0x52908400098527886E0F7030069857D2E4169EE7')
})

test('address-danger warnings from the quote are the ones that need a tick', () => {
  assert.equal(isRecipientDanger('This address looks like 0x1234…abcd, which you’ve used before, but it’s a different address. Scammers create lookalikes to catch copy and paste. Check every character.'), true)
  assert.equal(isRecipientDanger('That’s the USDC contract itself. Tokens sent to it are almost always lost.'), true)
  assert.equal(isRecipientDanger('That address was created by an earlier version of Goldfelty. Nothing can move funds out of it.'), true)
  assert.equal(isRecipientDanger('Couldn’t reach Ethereum, so the fee is a guess.'), false)
  assert.equal(isRecipientDanger('You’re sending to the same wallet it comes from.'), false)
})

test('the danger patterns still match the warnings the main process writes', () => {
  // If this wording changes there, the tick box must not quietly disappear here.
  const source = readFileSync(new URL('../src/main/transfers.ts', import.meta.url), 'utf8')
  const lines = source.split('\n').filter((l) => /warnings\.push\(|Scammers create/.test(l) || /^\s*`This address looks like/.test(l))
  const text = lines.join('\n')
  assert.match(text, /contract itself/)
  assert.match(text, /Nothing can move funds out of it/)
  assert.match(text, /lookalike/)
  assert.ok(isRecipientDanger(`That’s the USDT contract itself. Tokens sent to it are almost always lost.`))
})

test('review totals add the network fee only when it is paid in the coin being sent', () => {
  const base = { symbol: 'ETH', amount: 1, totalValue: 3000, networkFee: 0.001, networkFeeSymbol: 'ETH', networkFeeValue: 3, fee: { amount: 0.005, value: 15 } }
  const eth = reviewTotals(base, true)
  assert.equal(eth.sameAsset, true)
  assert.ok(Math.abs(eth.total - 1.006) < 1e-12)
  assert.equal(eth.totalValue, 3018)
  const usdc = reviewTotals({ ...base, symbol: 'USDC', amount: 100, totalValue: 100, fee: { amount: 0.5, value: 0.5 } }, false)
  assert.deepEqual(usdc, { sameAsset: false, total: 100.5, totalValue: 100.5 })
  const noFee = reviewTotals({ ...base, fee: null }, true)
  assert.ok(Math.abs(noFee.total - 1.001) < 1e-12)
})

test('the quote’s own balance warning is recognised for its coin only', () => {
  assert.equal(isBalanceWarningFor('Main doesn’t have enough ETH on Ethereum to cover this and the fees.', 'ETH'), true)
  assert.equal(isBalanceWarningFor('Main doesn’t have enough SOL to cover this and the fees.', 'SOL'), true)
  assert.equal(isBalanceWarningFor('Main doesn’t have enough ETH on Base to cover this and the fees.', 'USDC'), false)
  assert.equal(isBalanceWarningFor('You’re sending to the same wallet it comes from.', 'ETH'), false)
})
