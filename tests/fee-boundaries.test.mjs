import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FEE_BPS, FEE_CAP_USD, FEE_TIERS, PPM, describeSchedule, feeRatePpm, feeUnits, feeUsd } from '../src/shared/fees.ts'
import { planFee, setFeeRecipientForTests } from '../src/main/fees.ts'
import { CHAINS, TOKENS, tokenKey } from '../src/shared/chains.ts'

/*
 * The schedule is 0.5% of the first $10,000, 0.3% above it, never more than
 * $150. These tests read it; they don't change it.
 */

const OWNER = '0x8617E340B3D01FA5F11F306F4090FD50E238070D'
const USER = '0x52908400098527886E0F7030069857D2E4169EE7'

/** Where the cap starts to bite: $50 on the first $10k, then 0.3% until the fee reaches $150. */
const CAP_STARTS_AT = 10_000 + (FEE_CAP_USD - 50) / 0.003 // $43,333.33…

const close = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-9, `${msg ?? ''} expected ${expected}, got ${actual}`)

test('the schedule is what the Terms say', () => {
  assert.equal(FEE_TIERS.length, 2)
  assert.deepEqual(FEE_TIERS[0], { upToUsd: 10_000, bps: 50 })
  assert.equal(FEE_TIERS[1].bps, 30)
  assert.equal(FEE_TIERS[1].upToUsd, Number.POSITIVE_INFINITY)
  assert.equal(FEE_CAP_USD, 150)
  assert.equal(FEE_BPS, 50)
  assert.equal(describeSchedule(), '0.5% of the first $10,000, 0.3% above that, and never more than $150 per send')
})

test('$0 and nonsense values pay nothing', () => {
  for (const v of [0, -0, -1, -10_000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(feeUsd(v), 0, String(v))
    assert.equal(feeRatePpm(v), 0, String(v))
  }
})

test('tiny sends pay 0.5%', () => {
  close(feeUsd(0.01), 0.00005)
  close(feeUsd(1), 0.005)
  assert.equal(feeRatePpm(1), 5_000)
  assert.equal(feeRatePpm(0.01), 5_000)
})

test('exactly $10,000 pays exactly $50, all at the first rate', () => {
  assert.equal(feeUsd(10_000), 50)
  assert.equal(feeRatePpm(10_000), 5_000)
  close(feeUsd(9_999.99), 49.99995, 'just below')
})

test('just above $10,000 only the part above pays 0.3%', () => {
  close(feeUsd(10_000.01), 50 + 0.01 * 0.003)
  close(feeUsd(10_001), 50.003)
  close(feeUsd(11_000), 53)
  assert.ok(feeRatePpm(10_001) < 5_000, 'the effective rate starts falling')
  assert.ok(feeRatePpm(10_001) > 4_990)
})

test('the cap kicks in at $43,333.33…, and not before', () => {
  close(CAP_STARTS_AT, 43_333.333333333336)
  assert.ok(feeUsd(43_333) < FEE_CAP_USD, 'a dollar short of the cap')
  close(feeUsd(43_333), 149.999)
  close(feeUsd(43_333.33), 149.99999)
  assert.equal(feeUsd(43_334), FEE_CAP_USD)
  close(feeUsd(CAP_STARTS_AT), FEE_CAP_USD)
})

test('above the cap the fee stays at $150 however big the send', () => {
  for (const v of [43_334, 50_000, 100_000, 1e6, 1e9, 1e15, Number.MAX_SAFE_INTEGER, 1e300]) {
    assert.equal(feeUsd(v), FEE_CAP_USD, String(v))
  }
  // The effective rate keeps falling: $150 on $1,000,000 is 0.015%.
  assert.equal(feeRatePpm(1_000_000), 150)
  assert.equal(feeRatePpm(10_000_000), 15)
})

test('the effective rate never exceeds 0.5% and never rises with the send', () => {
  let last = Number.POSITIVE_INFINITY
  for (const v of [0.01, 1, 100, 9_999, 10_000, 10_000.01, 20_000, 43_333, 43_334, 1e5, 1e7]) {
    const ppm = feeRatePpm(v)
    assert.ok(Number.isInteger(ppm), String(v))
    assert.ok(ppm >= 0 && ppm <= (FEE_BPS * PPM) / 10_000, String(v))
    assert.ok(ppm <= last, `rate rose at $${v}`)
    last = ppm
  }
})

test('fee units round down and are held to 0.5% whatever rate is asked for', () => {
  assert.equal(feeUnits(0n, 5_000), 0n)
  assert.equal(feeUnits(-1n, 5_000), 0n)
  assert.equal(feeUnits(199n, 5_000), 0n)
  assert.equal(feeUnits(200n, 5_000), 1n)
  assert.equal(feeUnits(10n ** 18n, 1_000_000), 5n * 10n ** 15n, 'a 100% rate is held to 0.5%')
  assert.equal(feeUnits(10n ** 18n, -5), 0n, 'a negative rate charges nothing')
  assert.equal(feeUnits(10n ** 18n, 4_999.9), (10n ** 18n * 4_999n) / 1_000_000n, 'fractional ppm rounds down')
  assert.equal(feeUnits(2n ** 255n, 5_000), (2n ** 255n * 5_000n) / 1_000_000n, 'huge amounts stay exact')
})

/* ---- planFee: what a send actually pays ---------------------------------- */

const ETH = TOKENS.find((t) => t.key === tokenKey(1, null))

test('planFee at the boundaries, priced in ETH', (t) => {
  setFeeRecipientForTests(OWNER)
  t.after(() => setFeeRecipientForTests(undefined))
  const price = 2_000
  const eth = (usd) => (BigInt(Math.round(usd * 1e6)) * 10n ** 12n) / BigInt(price) // usd worth of ETH, in wei

  const at10k = planFee(ETH, eth(10_000), USER, price)
  assert.equal(at10k.ppm, 5_000)
  close(at10k.usd, 50, '$10,000')
  assert.equal(at10k.recipient, OWNER)

  const above = planFee(ETH, eth(20_000), USER, price)
  close(above.usd, 80, '$20,000')

  const capped = planFee(ETH, eth(1_000_000), USER, price)
  assert.ok(capped.usd <= FEE_CAP_USD)
  assert.ok(capped.usd > FEE_CAP_USD - 0.01)
  assert.ok(capped.units <= 75n * 10n ** 15n, 'never more than $150 of ETH')
})

test('no price means no fee: the cap couldn’t be honoured', (t) => {
  setFeeRecipientForTests(OWNER)
  t.after(() => setFeeRecipientForTests(undefined))
  for (const price of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined, null]) {
    assert.equal(planFee(ETH, 10n ** 18n, USER, price), null, String(price))
  }
})

test('$0 sends and sends too small to carry a fee pay nothing', (t) => {
  setFeeRecipientForTests(OWNER)
  t.after(() => setFeeRecipientForTests(undefined))
  assert.equal(planFee(ETH, 0n, USER, 2_000), null)
  assert.equal(planFee(ETH, 1n, USER, 2_000), null, 'one wei rounds to no fee')
})

test('testnets never pay, and no fee address means no fee anywhere', (t) => {
  t.after(() => setFeeRecipientForTests(undefined))
  setFeeRecipientForTests(OWNER)
  for (const chain of CHAINS.filter((c) => c.testnet && c.family === 'evm')) {
    const native = TOKENS.find((x) => x.chainId === chain.id && x.address === null)
    assert.equal(planFee(native, 10n ** 18n, USER, 2_000), null, chain.name)
  }
  setFeeRecipientForTests(null)
  assert.equal(planFee(ETH, 10n ** 18n, USER, 2_000), null)
})

test('a fee is never more than 0.5% of the amount or $150, across a sweep of sizes', (t) => {
  setFeeRecipientForTests(OWNER)
  t.after(() => setFeeRecipientForTests(undefined))
  const price = 3_141.59
  for (let wei = 10n ** 12n; wei < 10n ** 26n; wei = (wei * 37n) / 10n) {
    const plan = planFee(ETH, wei, USER, price)
    if (!plan) continue
    assert.ok(plan.units * 200n <= wei, `more than 0.5% at ${wei}`)
    assert.ok(plan.usd <= FEE_CAP_USD, `more than $150 at ${wei}`)
    assert.ok((Number(plan.units) / 1e18) * price <= FEE_CAP_USD + 1e-6, `fee units worth more than $150 at ${wei}`)
  }
})
