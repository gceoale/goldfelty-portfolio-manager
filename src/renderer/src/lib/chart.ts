/**
 * Pure helpers for the portfolio value chart: scales, ticks, downsampling,
 * gap detection, the smooth line and the readout text. No DOM, no React, so
 * they can be tested directly from Node.
 */

export interface TimePoint {
  at: number
  total: number
}

export interface XY {
  x: number
  y: number
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const CURRENCY_LOCALE: Record<string, string> = {
  USD: 'en-US',
  EUR: 'de-DE',
  GBP: 'en-GB',
  JPY: 'ja-JP',
  AUD: 'en-AU',
  CAD: 'en-CA'
}

function localeFor(currency: string): string {
  return CURRENCY_LOCALE[currency] ?? 'en-US'
}

/**
 * Locale for compact axis labels. Japanese compact notation counts in 万
 * (ten thousands), which doesn’t read well next to an English interface, so
 * yen uses K and M like everything else.
 */
function compactLocaleFor(currency: string): string {
  return currency === 'JPY' ? 'en-US' : localeFor(currency)
}

/** Minor-unit digits for a currency: 2 for USD/EUR/GBP, 0 for JPY. */
export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

/** Points in time order, without non-finite readings. Returns the input when it is already clean. */
export function cleanSeries<T extends TimePoint>(data: T[]): T[] {
  let sorted = true
  let finite = true
  for (let i = 0; i < data.length; i++) {
    const p = data[i]
    if (!Number.isFinite(p.at) || !Number.isFinite(p.total)) finite = false
    if (i > 0 && p.at < data[i - 1].at) sorted = false
  }
  if (sorted && finite) return data
  const out = finite ? data.slice() : data.filter((p) => Number.isFinite(p.at) && Number.isFinite(p.total))
  if (!sorted) out.sort((a, b) => a.at - b.at)
  return out
}

/**
 * The value range to plot. A nearly flat series is given a little room
 * (0.4% of its level) so a few cents of drift on a large balance doesn’t
 * fill the chart and read as a crash. A series with no negative readings
 * never gets a negative axis.
 */
export function valueDomain(values: ArrayLike<number>): [number, number] {
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!Number.isFinite(v)) continue
    if (v < min) min = v
    if (v > max) max = v
  }
  if (min > max) return [0, 1]
  const nonNegative = min >= 0
  const mid = (min + max) / 2
  const minSpan = Math.abs(mid) * 0.004 || 1
  if (max - min < minSpan) {
    min = mid - minSpan / 2
    max = mid + minSpan / 2
  }
  if (nonNegative && min < 0) {
    max -= min
    min = 0
  }
  return [min, max]
}

/** Round tick values (1, 2, 2.5 or 5 times a power of ten) covering [min, max]. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return []
  if (max < min) [min, max] = [max, min]
  if (min === max) {
    const pad = Math.abs(min) * 0.05 || 1
    min = min >= 0 ? Math.max(0, min - pad) : min - pad
    max += pad
  }
  const raw = (max - min) / Math.max(1, count)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * (1 - 1e-9)) ?? raw
  // Start at or below the lowest value and end at or above the highest, so
  // the line never leaves the plotted area.
  const ticks: number[] = []
  const first = Math.floor(min / step + 1e-9) * step
  for (let i = 0; ticks.length < 12; i++) {
    const v = first + i * step
    ticks.push(Number(v.toPrecision(12)))
    if (v >= max - step * 1e-9) break
  }
  return ticks
}

/**
 * Labels for the value axis. Whole units when the ticks are whole (always
 * for JPY), cents when any tick needs them, compact notation from 10,000
 * up with only as many decimals as it takes to show each tick exactly.
 */
export function axisLabels(ticks: number[], currency: string): string[] {
  if (!ticks.length) return []
  const top = Math.max(...ticks.map((t) => Math.abs(t)))
  const compact = top >= 10_000
  const minor = currencyDigits(currency)
  const make = (digits: number, minDigits: number): Intl.NumberFormat =>
    new Intl.NumberFormat(compact ? compactLocaleFor(currency) : localeFor(currency), {
      style: 'currency',
      currency,
      notation: compact ? 'compact' : 'standard',
      minimumFractionDigits: minDigits,
      maximumFractionDigits: digits
    })
  const format = (fmt: Intl.NumberFormat): string[] => ticks.map((t) => fmt.format(t === 0 ? 0 : t))
  const MAX = compact ? 3 : 6
  // The precise labels, with trailing zeros dropped; fewer digits are fine
  // only when they say exactly the same thing.
  const exact = format(make(MAX, 0))
  let digits = 0
  for (; digits < MAX; digits++) {
    if (format(make(digits, 0)).every((label, i) => label === exact[i])) break
  }
  if (compact) return format(make(digits, 0))
  // Money with any fraction shows the currency’s full minor units: $2.50, not $2.5.
  const shown = digits > 0 ? Math.max(digits, minor) : 0
  return format(make(shown, shown))
}

/** A money figure for the readout: whole yen for JPY, cents otherwise, more for dust. */
export function readoutMoney(value: number, currency: string): string {
  const minor = currencyDigits(currency)
  const abs = Math.abs(value)
  const digits = minor > 0 && abs > 0 && abs < 0.01 ? 4 : minor
  return new Intl.NumberFormat(localeFor(currency), {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(value)
}

/** Change from a starting value. `pct` is null when the start was zero. */
export function changeFrom(start: number, value: number): { abs: number; pct: number | null } {
  const abs = value - start
  return { abs, pct: start === 0 ? null : (abs / Math.abs(start)) * 100 }
}

/** “+$12.30”, “−$4.00”, “$0.00”: a typographic minus, like the rest of the app. */
export function signedReadoutMoney(value: number, currency: string): string {
  const text = readoutMoney(Math.abs(value), currency)
  if (text === readoutMoney(0, currency)) return text
  return `${value > 0 ? '+' : '−'}${text}`
}

/** “+1.25%”, “−0.40%”, “0.00%”. */
export function signedPercent(pct: number): string {
  const text = Math.abs(pct).toFixed(2)
  if (Number(text) === 0) return '0.00%'
  return `${pct > 0 ? '+' : '−'}${text}%`
}

/** Index of the point whose time is closest to `at`. Assumes time order. */
export function nearestIndex(points: ArrayLike<{ at: number }>, at: number): number {
  const n = points.length
  if (n === 0) return -1
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].at < at) lo = mid + 1
    else hi = mid
  }
  if (lo > 0 && Math.abs(points[lo - 1].at - at) <= Math.abs(points[lo].at - at)) return lo - 1
  return lo
}

/**
 * Where the keyboard moves the crosshair from `current` among `n` points:
 * arrows one point (ten with Shift), Page Up/Down a tenth of the way,
 * Home/End to the ends. From nothing, arrows start at the latest point.
 * Returns null for keys the chart doesn’t use.
 */
export function keyStep(key: string, current: number | null, n: number, shift = false): number | null {
  if (n <= 0) return null
  const last = n - 1
  const big = Math.max(1, Math.round(n / 10))
  const from = current === null ? last : Math.min(Math.max(current, 0), last)
  const clamp = (i: number): number => Math.min(Math.max(i, 0), last)
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return current === null ? last : clamp(from - (shift ? 10 : 1))
    case 'ArrowRight':
    case 'ArrowUp':
      return current === null ? last : clamp(from + (shift ? 10 : 1))
    case 'PageDown':
      return clamp(from - big)
    case 'PageUp':
      return clamp(from + big)
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}

/**
 * Split a series where the app wasn’t running: any interval longer than
 * 4% of the span, an hour, and six times the usual spacing. Returns
 * [start, end] index pairs (inclusive) of the unbroken runs.
 */
export function findRuns(points: ArrayLike<{ at: number }>): Array<[number, number]> {
  const n = points.length
  if (n < 3) return n ? [[0, n - 1]] : []
  const gaps: number[] = []
  for (let i = 1; i < n; i++) gaps.push(points[i].at - points[i - 1].at)
  const sorted = gaps.slice().sort((a, b) => a - b)
  const median = sorted[sorted.length >> 1]
  const span = points[n - 1].at - points[0].at
  const threshold = Math.max(span * 0.04, median * 6, HOUR)
  const runs: Array<[number, number]> = []
  let start = 0
  for (let i = 1; i < n; i++) {
    if (gaps[i - 1] > threshold) {
      runs.push([start, i - 1])
      start = i
    }
  }
  runs.push([start, n - 1])
  return runs
}

/**
 * Largest-triangle-three-buckets downsampling over indices [from, to]:
 * keeps the first and last point and, from each bucket, the point that
 * best preserves the shape. Returns original indices, in order.
 */
export function downsample(points: ArrayLike<{ at: number; total: number }>, threshold: number, from = 0, to = points.length - 1): number[] {
  const count = to - from + 1
  if (count <= 0) return []
  if (threshold >= count || count <= 2) return Array.from({ length: count }, (_, i) => from + i)
  if (threshold < 3) return [from, to]
  const out: number[] = [from]
  const every = (count - 2) / (threshold - 2)
  let a = from
  for (let i = 0; i < threshold - 2; i++) {
    const start = from + Math.floor(i * every) + 1
    const end = from + Math.floor((i + 1) * every) + 1
    const nextStart = end
    const nextEnd = Math.min(from + Math.floor((i + 2) * every) + 1, to + 1)
    let avgX = 0
    let avgY = 0
    if (nextEnd > nextStart) {
      for (let j = nextStart; j < nextEnd; j++) {
        avgX += points[j].at
        avgY += points[j].total
      }
      avgX /= nextEnd - nextStart
      avgY /= nextEnd - nextStart
    } else {
      avgX = points[to].at
      avgY = points[to].total
    }
    const ax = points[a].at
    const ay = points[a].total
    let best = start
    let bestArea = -1
    for (let j = start; j < end && j < to; j++) {
      const area = Math.abs((ax - avgX) * (points[j].total - ay) - (ax - points[j].at) * (avgY - ay))
      if (area > bestArea) {
        bestArea = area
        best = j
      }
    }
    out.push(best)
    a = best
  }
  out.push(to)
  return out
}

/** Points to draw: each unbroken run downsampled on its own, in proportion to its share of the span. */
export function drawIndices(points: ArrayLike<{ at: number; total: number }>, runs: Array<[number, number]>, budget: number): number[][] {
  const n = points.length
  if (!n) return []
  const span = points[n - 1].at - points[0].at || 1
  return runs.map(([a, b]) => {
    const share = (points[b].at - points[a].at) / span
    return downsample(points, Math.max(3, Math.round(budget * share)), a, b)
  })
}

/**
 * A smooth line through the points (monotone cubic), so it never overshoots
 * between two readings the way a plain spline would.
 */
export function smoothPath(pts: XY[]): string {
  const n = pts.length
  if (!n) return ''
  const f = (v: number): string => v.toFixed(1)
  const head = `M${f(pts[0].x)} ${f(pts[0].y)}`
  if (n < 3) return head + pts.slice(1).map((p) => ` L${f(p.x)} ${f(p.y)}`).join('')
  const dx: number[] = []
  const slope: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1].x - pts[i].x || 1e-6)
    slope.push((pts[i + 1].y - pts[i].y) / dx[i])
  }
  const m: number[] = [slope[0]]
  for (let i = 1; i < n - 1; i++) m.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2)
  m.push(slope[n - 2])
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / slope[i]
    const b = m[i + 1] / slope[i]
    const h = Math.hypot(a, b)
    if (h > 3) {
      m[i] = (3 * a * slope[i]) / h
      m[i + 1] = (3 * b * slope[i]) / h
    }
  }
  let d = head
  for (let i = 0; i < n - 1; i++) {
    const c1x = pts[i].x + dx[i] / 3
    const c1y = pts[i].y + (m[i] * dx[i]) / 3
    const c2x = pts[i + 1].x - dx[i] / 3
    const c2y = pts[i + 1].y - (m[i + 1] * dx[i]) / 3
    d += ` C${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(pts[i + 1].x)} ${f(pts[i + 1].y)}`
  }
  return d
}

export interface TimeTick {
  at: number
  label: string
}

type Unit = 'minute' | 'hour' | 'day' | 'month' | 'year'
const STEPS: Array<[Unit, number, number]> = [
  ['minute', 1, MINUTE],
  ['minute', 2, 2 * MINUTE],
  ['minute', 5, 5 * MINUTE],
  ['minute', 10, 10 * MINUTE],
  ['minute', 15, 15 * MINUTE],
  ['minute', 30, 30 * MINUTE],
  ['hour', 1, HOUR],
  ['hour', 2, 2 * HOUR],
  ['hour', 3, 3 * HOUR],
  ['hour', 6, 6 * HOUR],
  ['hour', 12, 12 * HOUR],
  ['day', 1, DAY],
  ['day', 2, 2 * DAY],
  ['day', 7, 7 * DAY],
  ['day', 14, 14 * DAY],
  ['month', 1, 30.4 * DAY],
  ['month', 2, 61 * DAY],
  ['month', 3, 91 * DAY],
  ['month', 6, 182 * DAY],
  ['year', 1, 365 * DAY],
  ['year', 2, 730 * DAY],
  ['year', 5, 1826 * DAY],
  ['year', 10, 3652 * DAY]
]

function floorTo(t: number, unit: Unit, n: number): Date {
  const d = new Date(t)
  d.setSeconds(0, 0)
  if (unit === 'minute') {
    d.setMinutes(Math.floor(d.getMinutes() / n) * n)
    return d
  }
  d.setMinutes(0)
  if (unit === 'hour') {
    d.setHours(Math.floor(d.getHours() / n) * n)
    return d
  }
  d.setHours(0)
  if (unit === 'day') {
    // Weeks start on Monday.
    if (n === 7 || n === 14) d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    return d
  }
  d.setDate(1)
  if (unit === 'month') d.setMonth(Math.floor(d.getMonth() / n) * n)
  else {
    d.setMonth(0)
    d.setFullYear(Math.floor(d.getFullYear() / n) * n)
  }
  return d
}

function advance(d: Date, unit: Unit, n: number): Date {
  const next = new Date(d.getTime())
  if (unit === 'minute') next.setMinutes(next.getMinutes() + n)
  else if (unit === 'hour') next.setHours(next.getHours() + n)
  else if (unit === 'day') next.setDate(next.getDate() + n)
  else if (unit === 'month') next.setMonth(next.getMonth() + n)
  else next.setFullYear(next.getFullYear() + n)
  return next
}

function tickLabel(d: Date, unit: Unit, locale?: string): string {
  const midnight = d.getHours() === 0 && d.getMinutes() === 0
  if (unit === 'minute' || unit === 'hour') {
    // A tick on midnight names the day instead, so a 24-hour view shows where the date turns.
    if (midnight) return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
    return d.toLocaleTimeString(locale, unit === 'minute' ? { hour: 'numeric', minute: '2-digit' } : { hour: 'numeric' })
  }
  if (unit === 'day') return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  if (unit === 'month') {
    // January carries the year, so a twelve-month view shows where it turns.
    if (d.getMonth() === 0) return String(d.getFullYear())
    return d.toLocaleDateString(locale, { month: 'short' })
  }
  return String(d.getFullYear())
}

/**
 * Date ticks on calendar boundaries (the hour, midnight, Monday, the first
 * of the month) in local time, no more than `maxTicks` of them.
 */
export function timeTicks(t0: number, t1: number, maxTicks: number, locale?: string): TimeTick[] {
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0 || maxTicks < 1) return []
  const span = t1 - t0
  const step = STEPS.find(([, , ms]) => span / ms <= maxTicks) ?? STEPS[STEPS.length - 1]
  const [unit, n, ms] = step
  const ticks: TimeTick[] = []
  let d = floorTo(t0, unit, n)
  for (let guard = 0; guard < 400 && d.getTime() <= t1; guard++) {
    if (d.getTime() >= t0) ticks.push({ at: d.getTime(), label: tickLabel(d, unit, locale) })
    const next = advance(d, unit, n)
    d = next.getTime() > d.getTime() ? next : new Date(d.getTime() + ms)
  }
  return ticks.slice(0, maxTicks)
}

/** The date and time of a single reading, with the year when it isn’t this year. */
export function pointDate(at: number, now = Date.now(), locale?: string): string {
  const d = new Date(at)
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit'
  })
}
