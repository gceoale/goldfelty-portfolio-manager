import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.TZ = 'UTC'

const {
  axisLabels,
  changeFrom,
  cleanSeries,
  currencyDigits,
  downsample,
  drawIndices,
  findRuns,
  keyStep,
  nearestIndex,
  niceTicks,
  pointDate,
  readoutMoney,
  signedPercent,
  signedReadoutMoney,
  smoothPath,
  timeTicks,
  valueDomain
} = await import('../src/renderer/src/lib/chart.ts')

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

test('currency digits: cents for most, none for yen', () => {
  assert.equal(currencyDigits('USD'), 2)
  assert.equal(currencyDigits('EUR'), 2)
  assert.equal(currencyDigits('JPY'), 0)
})

test('cleanSeries drops non-finite readings and sorts by time', () => {
  const clean = [
    { at: 1, total: 1 },
    { at: 2, total: 2 }
  ]
  assert.equal(cleanSeries(clean), clean, 'clean input comes back as is')
  const messy = [
    { at: 3, total: 3 },
    { at: 1, total: NaN },
    { at: 2, total: 2 },
    { at: Infinity, total: 1 }
  ]
  assert.deepEqual(
    cleanSeries(messy).map((p) => p.at),
    [2, 3]
  )
})

test('valueDomain gives a flat series room and never goes below zero for balances', () => {
  const [lo, hi] = valueDomain([100_000, 100_000.5, 100_001])
  assert.ok(hi - lo >= 400 - 1e-6, 'a dollar of drift on $100k does not fill the chart')
  assert.ok(lo < 100_000 && hi > 100_001)

  assert.deepEqual(valueDomain([0, 0, 0]), [0, 1])
  const [zlo] = valueDomain([0.1, 0.1])
  assert.ok(zlo >= 0)

  assert.deepEqual(valueDomain([1_000, 2_000]), [1_000, 2_000], 'real movement is plotted as is')
  assert.deepEqual(valueDomain([-5, 5]), [-5, 5])
  assert.deepEqual(valueDomain([]), [0, 1])
})

test('niceTicks covers the range with round steps', () => {
  for (const [min, max] of [
    [0, 1],
    [99_800, 100_200],
    [12_345, 98_765],
    [0.5, 0.52],
    [1_234_567, 1_250_000],
    [3, 3]
  ]) {
    const ticks = niceTicks(min, max, 4)
    assert.ok(ticks.length >= 2 && ticks.length <= 12, `${min}-${max}: ${ticks}`)
    assert.ok(ticks[0] <= min && ticks[ticks.length - 1] >= max, `${min}-${max} covered by ${ticks}`)
    const step = ticks[1] - ticks[0]
    const mantissa = step / 10 ** Math.floor(Math.log10(step))
    assert.ok([1, 2, 2.5, 5].some((m) => Math.abs(m - mantissa) < 1e-6), `round step ${step}`)
  }
  assert.ok(niceTicks(3, 3)[0] >= 0, 'a flat positive series keeps a non-negative axis')
  assert.deepEqual(niceTicks(NaN, 1), [])
})

test('axisLabels: whole units when whole, cents when needed, exact compact labels', () => {
  assert.deepEqual(axisLabels([100, 200, 300], 'USD'), ['$100', '$200', '$300'])
  assert.deepEqual(axisLabels([0, 2.5, 5, 7.5], 'USD'), ['$0.00', '$2.50', '$5.00', '$7.50'])
  assert.deepEqual(axisLabels([0.1, 0.15, 0.2], 'USD'), ['$0.10', '$0.15', '$0.20'])
  // 12.5K must not round to 13K.
  assert.deepEqual(axisLabels([10_000, 12_500, 15_000, 17_500], 'USD'), ['$10K', '$12.5K', '$15K', '$17.5K'])
  assert.deepEqual(axisLabels([99_800, 99_900, 100_000, 100_100], 'USD'), ['$99.8K', '$99.9K', '$100K', '$100.1K'])
  assert.deepEqual(axisLabels([1_000_000, 1_500_000, 2_000_000], 'USD'), ['$1M', '$1.5M', '$2M'])
  assert.deepEqual(axisLabels([10_040_000, 10_060_000], 'USD'), ['$10.04M', '$10.06M'])
  // Yen: never decimals, K/M rather than 万 next to an English interface.
  assert.deepEqual(axisLabels([1_000, 1_500, 2_000], 'JPY'), ['￥1,000', '￥1,500', '￥2,000'])
  assert.deepEqual(axisLabels([0, 5_000_000, 10_000_000, 15_000_000], 'JPY'), ['¥0', '¥5M', '¥10M', '¥15M'])
  for (const cur of ['EUR', 'GBP', 'AUD', 'CAD']) {
    const labels = axisLabels([20_000, 25_000, 30_000], cur)
    assert.equal(new Set(labels).size, 3, `${cur}: ${labels}`)
  }
  assert.deepEqual(axisLabels([], 'USD'), [])
})

test('readout money and signed changes', () => {
  assert.equal(readoutMoney(1234.5, 'USD'), '$1,234.50')
  assert.equal(readoutMoney(1234567, 'JPY'), '￥1,234,567')
  assert.equal(readoutMoney(0.004, 'USD'), '$0.0040', 'dust stays legible')
  assert.equal(signedReadoutMoney(12.3, 'USD'), '+$12.30')
  assert.equal(signedReadoutMoney(-4, 'USD'), '−$4.00')
  assert.equal(signedReadoutMoney(0.001, 'JPY'), '￥0', 'no sign on a change that rounds to nothing')
  assert.equal(signedPercent(1.254), '+1.25%')
  assert.equal(signedPercent(-0.4), '−0.40%')
  assert.equal(signedPercent(0.001), '0.00%')
  assert.deepEqual(changeFrom(200, 250), { abs: 50, pct: 25 })
  assert.deepEqual(changeFrom(0, 10), { abs: 10, pct: null })
})

test('nearestIndex finds the closest reading', () => {
  const pts = [{ at: 0 }, { at: 10 }, { at: 20 }, { at: 40 }]
  assert.equal(nearestIndex(pts, -5), 0)
  assert.equal(nearestIndex(pts, 4), 0)
  assert.equal(nearestIndex(pts, 6), 1)
  assert.equal(nearestIndex(pts, 31), 3)
  assert.equal(nearestIndex(pts, 99), 3)
  assert.equal(nearestIndex([], 1), -1)
})

test('keyStep moves the crosshair and stays in bounds', () => {
  assert.equal(keyStep('ArrowLeft', null, 50), 49, 'the first key press starts at the latest point')
  assert.equal(keyStep('ArrowRight', null, 50), 49)
  assert.equal(keyStep('ArrowLeft', 10, 50), 9)
  assert.equal(keyStep('ArrowRight', 10, 50), 11)
  assert.equal(keyStep('ArrowLeft', 5, 50, true), 0)
  assert.equal(keyStep('ArrowRight', 45, 50, true), 49)
  assert.equal(keyStep('PageDown', 20, 50), 15)
  assert.equal(keyStep('PageUp', 48, 50), 49)
  assert.equal(keyStep('Home', 20, 50), 0)
  assert.equal(keyStep('End', null, 50), 49)
  assert.equal(keyStep('Enter', 3, 50), null)
  assert.equal(keyStep('ArrowLeft', 3, 0), null)
  assert.equal(keyStep('ArrowLeft', 70, 50), 48, 'a stale index is clamped first')
})

test('findRuns splits only where the app was away', () => {
  const t0 = Date.UTC(2026, 0, 1)
  const steady = Array.from({ length: 100 }, (_, i) => ({ at: t0 + i * 5 * MIN }))
  assert.deepEqual(findRuns(steady), [[0, 99]])

  // Daily opens over a month are one line, not thirty fragments.
  const daily = Array.from({ length: 30 }, (_, i) => ({ at: t0 + i * DAY }))
  assert.deepEqual(findRuns(daily), [[0, 29]])

  const away = [...steady, ...Array.from({ length: 50 }, (_, i) => ({ at: t0 + 3 * DAY + i * 5 * MIN }))]
  assert.deepEqual(findRuns(away), [
    [0, 99],
    [100, 149]
  ])
  assert.deepEqual(findRuns([{ at: 1 }]), [[0, 0]])
  assert.deepEqual(findRuns([]), [])
})

function series(n, f) {
  const t0 = Date.UTC(2026, 0, 1)
  return Array.from({ length: n }, (_, i) => ({ at: t0 + i * 5 * MIN, total: f(i) }))
}

test('downsample keeps the ends, the order and the peaks', () => {
  const pts = series(9000, (i) => 10_000 + Math.sin(i / 300) * 500 + (i === 4321 ? 5_000 : 0))
  const idx = downsample(pts, 300)
  assert.equal(idx.length, 300)
  assert.equal(idx[0], 0)
  assert.equal(idx[idx.length - 1], 8999)
  for (let i = 1; i < idx.length; i++) assert.ok(idx[i] > idx[i - 1], 'strictly increasing')
  assert.ok(idx.includes(4321), 'a one-reading spike survives')

  assert.deepEqual(downsample(pts, 300, 10, 14), [10, 11, 12, 13, 14], 'short runs are kept whole')
  assert.deepEqual(downsample(pts, 2, 0, 99), [0, 99])
  assert.deepEqual(downsample(pts, 10, 5, 5), [5])
})

test('drawIndices shares the budget between runs', () => {
  const pts = [...series(6000, (i) => i), ...series(3000, (i) => i).map((p) => ({ ...p, at: p.at + 40 * DAY }))]
  const runs = findRuns(pts)
  assert.equal(runs.length, 2)
  const picked = drawIndices(pts, runs, 400)
  assert.equal(picked.length, 2)
  const total = picked.reduce((s, r) => s + r.length, 0)
  assert.ok(total <= 400 + 6, `about the budget: ${total}`)
  assert.equal(picked[0][0], 0)
  assert.equal(picked[1][picked[1].length - 1], pts.length - 1)
})

test('smoothPath never overshoots a monotone run', () => {
  const pts = [
    { x: 0, y: 100 },
    { x: 10, y: 90 },
    { x: 20, y: 89 },
    { x: 30, y: 20 },
    { x: 40, y: 19 },
    { x: 50, y: 19 }
  ]
  const d = smoothPath(pts)
  assert.ok(d.startsWith('M0.0 100.0'))
  const nums = d
    .replace(/[MC]/g, ' ')
    .trim()
    .split(/\s+/)
    .map(Number)
  const ys = nums.filter((_, i) => i % 2 === 1)
  assert.ok(Math.min(...ys) >= 19 - 1e-9 && Math.max(...ys) <= 100 + 1e-9, 'control points stay within the data')
  assert.equal(smoothPath([]), '')
  assert.equal(smoothPath([{ x: 1, y: 2 }]), 'M1.0 2.0')
  assert.equal(smoothPath([{ x: 1, y: 2 }, { x: 3, y: 4 }]), 'M1.0 2.0 L3.0 4.0')
})

test('timeTicks land on calendar boundaries for every range', () => {
  const now = Date.UTC(2026, 11, 9, 14, 37)
  const cases = [
    ['24h', now - DAY, HOUR],
    ['7d', now - 7 * DAY, DAY],
    ['30d', now - 30 * DAY, DAY],
    ['1y', now - 365 * DAY, DAY],
    ['all', now - 3 * 365 * DAY, DAY]
  ]
  for (const [name, t0, unit] of cases) {
    for (const max of [3, 6, 9]) {
      const ticks = timeTicks(t0, now, max, 'en-US')
      assert.ok(ticks.length >= 1 && ticks.length <= max, `${name}/${max}: ${ticks.length} ticks`)
      for (const t of ticks) {
        assert.ok(t.at >= t0 && t.at <= now, `${name}: inside the range`)
        assert.equal(t.at % unit, 0, `${name}: ${new Date(t.at).toISOString()} on a boundary`)
        assert.ok(t.label.length > 0)
      }
      for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i].at > ticks[i - 1].at)
    }
  }
  // A year shows months, with January named by its year.
  const year = timeTicks(now - 365 * DAY, now, 12, 'en-US')
  assert.ok(year.every((t) => new Date(t.at).getUTCDate() === 1))
  assert.ok(year.some((t) => t.label === '2026'))
  // A day shows hours, with midnight named by its date.
  const day = timeTicks(now - DAY, now, 6, 'en-US')
  assert.ok(day.some((t) => t.label === 'Dec 9'), day.map((t) => t.label).join(','))
  // Weeks start on Monday.
  const month = timeTicks(now - 30 * DAY, now, 5, 'en-US')
  assert.ok(month.every((t) => new Date(t.at).getUTCDay() === 1), month.map((t) => new Date(t.at).toISOString()).join(','))
  // Very short spans still get ticks; nonsense gets none.
  assert.ok(timeTicks(now - 10 * MIN, now, 4, 'en-US').length >= 2)
  assert.deepEqual(timeTicks(now, now, 4), [])
  assert.deepEqual(timeTicks(now, now - 1, 4), [])
})

test('pointDate adds the year only when it differs', () => {
  const now = Date.UTC(2026, 11, 9, 12)
  assert.ok(!pointDate(Date.UTC(2026, 10, 3, 9, 5), now, 'en-US').includes('2026'))
  assert.ok(pointDate(Date.UTC(2025, 10, 3, 9, 5), now, 'en-US').includes('2025'))
})

test('the full pipeline is quick with a full history', () => {
  const pts = series(9000, (i) => 50_000 + Math.sin(i / 40) * 800 + i)
  const started = performance.now()
  for (let k = 0; k < 20; k++) {
    const runs = findRuns(pts)
    const picked = drawIndices(pts, runs, 400)
    for (const run of picked) smoothPath(run.map((i) => ({ x: i / 10, y: pts[i].total / 100 })))
  }
  const each = (performance.now() - started) / 20
  assert.ok(each < 25, `${each.toFixed(1)} ms per redraw`)
})
