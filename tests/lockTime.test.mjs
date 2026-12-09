import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatWait, secondsUntil, waitFraction } from '../src/renderer/src/views/lockTime.ts'

test('secondsUntil rounds up and stops at zero', () => {
  assert.equal(secondsUntil(null, 1000), 0)
  assert.equal(secondsUntil(Number.NaN, 1000), 0)
  assert.equal(secondsUntil(1000, 1000), 0)
  assert.equal(secondsUntil(500, 1000), 0)
  assert.equal(secondsUntil(1001, 1000), 1)
  assert.equal(secondsUntil(2000, 1000), 1)
  assert.equal(secondsUntil(2001, 1000), 2)
  assert.equal(secondsUntil(1000 + 15 * 60_000, 1000), 900)
})

test('formatWait reads naturally and never says zero', () => {
  assert.equal(formatWait(0), '1 second')
  assert.equal(formatWait(-5), '1 second')
  assert.equal(formatWait(1), '1 second')
  assert.equal(formatWait(0.2), '1 second')
  assert.equal(formatWait(2), '2 seconds')
  assert.equal(formatWait(59), '59 seconds')
  assert.equal(formatWait(60), '1 minute')
  assert.equal(formatWait(61), '1 minute 1 second')
  assert.equal(formatWait(125), '2 minutes 5 seconds')
  assert.equal(formatWait(900), '15 minutes')
})

test('waitFraction drains from 1 to 0 over the wait', () => {
  assert.equal(waitFraction(null, 0, 0), 0)
  assert.equal(waitFraction(10_000, null, 0), 0)
  assert.equal(waitFraction(10_000, 10_000, 10_000), 0)
  assert.equal(waitFraction(10_000, 0, 0), 1)
  assert.equal(waitFraction(10_000, 0, 2_500), 0.75)
  assert.equal(waitFraction(10_000, 0, 10_000), 0)
  assert.equal(waitFraction(10_000, 0, 20_000), 0)
  // A clock that steps back never overfills the bar.
  assert.equal(waitFraction(10_000, 0, -5_000), 1)
})
