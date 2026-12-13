import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { HistoryRange, PortfolioSnapshot } from '@shared/types.ts'
import {
  axisLabels,
  changeFrom,
  cleanSeries,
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
} from '../lib/chart.ts'
import '../styles/chart.css'

const PAD = { top: 12, bottom: 26, left: 0 }
const RANGE_WORDS: Record<HistoryRange, string> = {
  '24h': 'the last 24 hours',
  '7d': 'the last 7 days',
  '30d': 'the last 30 days',
  '1y': 'the last year',
  all: 'all recorded history'
}
/** How long a range change may wait for its data before the chart stops looking busy. */
const STALE_LIMIT_MS = 20_000

interface Drawn {
  /** Index into the cleaned series. */
  i: number
  at: number
  x: number
  y: number
}

/**
 * Portfolio value over time. One series, so no legend: the page title names
 * it. Value axis on the right, dates below, and a crosshair with a readout
 * (value, change since the start of the period, time) on hover or with the
 * arrow keys once the chart has focus.
 */
export function ValueChart({
  data,
  currency,
  range,
  height = 220,
  hidden = false
}: {
  data: PortfolioSnapshot[]
  currency: string
  range?: HistoryRange
  height?: number
  hidden?: boolean
}): JSX.Element {
  const wrap = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState<number | null>(null)
  const [reveal, setReveal] = useState(0)
  const [stale, setStale] = useState(false)
  const descId = useId()

  // Measure before the first paint, then follow resizes.
  useLayoutEffect(() => {
    const node = wrap.current
    if (!node) return
    const measure = (): void => {
      const w = Math.round(node.clientWidth)
      if (w > 0) setWidth(w)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // A new period redraws with a sweep once its data arrives; until then the
  // old line is dimmed so it isn’t mistaken for the new period.
  const seen = useRef({ range, data, waiting: false })
  useEffect(() => {
    const s = seen.current
    if (range !== s.range) {
      s.range = range
      s.data = data
      s.waiting = true
      setStale(true)
    } else if (data !== s.data) {
      s.data = data
      if (s.waiting) {
        s.waiting = false
        setStale(false)
        setReveal((r) => r + 1)
      }
    }
  }, [range, data])
  useEffect(() => {
    if (!stale) return
    const timer = setTimeout(() => {
      seen.current.waiting = false
      setStale(false)
    }, STALE_LIMIT_MS)
    return () => clearTimeout(timer)
  }, [stale])

  const series = useMemo(() => cleanSeries(data), [data])

  // The value axis: ticks, their labels, and room on the right for the widest.
  const axis = useMemo(() => {
    if (series.length < 2) return null
    const [min, max] = valueDomain(series.map((p) => p.total))
    const ticks = niceTicks(min, max, 4)
    const labels = axisLabels(ticks, currency)
    const widest = Math.max(...labels.map((l) => l.length))
    const right = Math.min(112, Math.max(48, Math.ceil(widest * 6.4) + 14))
    return { ticks, labels, right }
  }, [series, currency])

  const geo = useMemo(() => {
    if (!axis || width <= 0) return null
    const { ticks, right } = axis
    const lo = ticks[0]
    const hi = ticks[ticks.length - 1]
    const t0 = series[0].at
    const t1 = series[series.length - 1].at
    const innerW = Math.max(10, width - PAD.left - right)
    const innerH = Math.max(10, height - PAD.top - PAD.bottom)
    const base = PAD.top + innerH
    const x = (at: number): number => PAD.left + (t1 === t0 ? innerW / 2 : ((at - t0) / (t1 - t0)) * innerW)
    const y = (v: number): number => PAD.top + innerH - ((v - lo) / (hi - lo || 1)) * innerH

    // About one drawn point per two pixels: smooth at any width, and fast
    // with thousands of readings.
    const runs = findRuns(series)
    const picked = drawIndices(series, runs, Math.max(48, Math.round(innerW / 2)))
    const drawn: Drawn[] = []
    const lines: string[] = []
    const areas: string[] = []
    const singles: Drawn[] = []
    const gaps: Array<[Drawn, Drawn]> = []
    for (const run of picked) {
      const pts = run.map((i) => ({ i, at: series[i].at, x: x(series[i].at), y: y(series[i].total) }))
      if (drawn.length && pts.length) gaps.push([drawn[drawn.length - 1], pts[0]])
      drawn.push(...pts)
      if (pts.length === 1) {
        singles.push(pts[0])
        continue
      }
      const line = smoothPath(pts)
      lines.push(line)
      areas.push(`${line} L${pts[pts.length - 1].x.toFixed(1)} ${base} L${pts[0].x.toFixed(1)} ${base} Z`)
    }
    // With only a few readings, mark each one so the line isn’t mistaken for more data than there is.
    const dots = series.length <= 30 && innerW / series.length >= 12 ? drawn : singles
    const dates = timeTicks(t0, t1, Math.max(2, Math.floor(innerW / 96))).map((t) => ({ ...t, x: x(t.at) }))
    return { y, innerW, innerH, base, right, drawn, lines: lines.join(' '), areas: areas.join(' '), dots, gaps, dates }
  }, [axis, series, width, height])

  const count = geo?.drawn.length ?? 0
  const current = active !== null && active < count ? active : null

  if (!axis || !geo) {
    return (
      <div className={`chart ${axis ? '' : 'chart-empty'}`} ref={wrap} style={{ height }}>
        {axis ? null : <span>Not enough history yet. Goldfelty records a point each time it refreshes.</span>}
      </div>
    )
  }

  const first = series[0]
  const last = series[series.length - 1]
  const plotRight = PAD.left + geo.innerW

  const describe = (index: number): string => {
    const p = series[geo.drawn[index].i]
    const when = pointDate(p.at)
    const change = changeFrom(first.total, p.total)
    if (index === 0) return hidden ? `${when}, the start of the period` : `${when}, ${readoutMoney(p.total, currency)}, the start of the period`
    const pct = change.pct === null ? '' : signedPercent(change.pct)
    if (hidden) return pct ? `${when}, ${pct} since the start of the period` : when
    return `${when}, ${readoutMoney(p.total, currency)}, ${signedReadoutMoney(change.abs, currency)}${pct ? ` (${pct})` : ''} since the start of the period`
  }

  const onPointer = (e: React.PointerEvent<SVGSVGElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = Math.min(Math.max(e.clientX - rect.left, PAD.left), plotRight)
    const at = first.at + ((px - PAD.left) / geo.innerW) * (last.at - first.at)
    setActive(nearestIndex(geo.drawn, at))
  }

  const onKey = (e: React.KeyboardEvent<SVGSVGElement>): void => {
    if (e.key === 'Escape') {
      if (current !== null) {
        e.preventDefault()
        setActive(null)
      }
      return
    }
    const next = keyStep(e.key, current, count, e.shiftKey)
    if (next === null) return
    e.preventDefault()
    setActive(next)
  }

  const h = current === null ? null : geo.drawn[current]
  const end = geo.drawn[geo.drawn.length - 1]
  const hp = h ? series[h.i] : null
  const change = hp ? changeFrom(first.total, hp.total) : null
  // Colour follows what the readout shows, so a change that rounds to nothing stays neutral.
  const shown = change ? (hidden ? (change.pct === null ? '' : signedPercent(change.pct)) : signedReadoutMoney(change.abs, currency)) : ''
  const direction = shown.startsWith('+') ? 'up' : shown.startsWith('−') ? 'down' : 'flat'

  // The readout sits beside the crosshair (never on the point), on the side
  // with room, and in the half of the chart away from the line.
  const flip = h ? h.x > plotRight - 170 : false
  const low = h ? h.y < PAD.top + geo.innerH / 2 : false
  const summary = hidden
    ? `Portfolio value over ${RANGE_WORDS[range ?? 'all']}.`
    : `Portfolio value over ${RANGE_WORDS[range ?? 'all']}, from ${readoutMoney(first.total, currency)} to ${readoutMoney(last.total, currency)}.`

  return (
    <div className={`chart chart-live${stale ? ' is-stale' : ''}`} ref={wrap} style={{ height }}>
      <svg
        width={width}
        height={height}
        tabIndex={0}
        role="slider"
        aria-label="Portfolio value chart"
        aria-describedby={descId}
        aria-valuemin={0}
        aria-valuemax={count - 1}
        aria-valuenow={current ?? count - 1}
        aria-valuetext={describe(current ?? count - 1)}
        aria-busy={stale || undefined}
        onPointerMove={onPointer}
        onPointerDown={onPointer}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        <defs>
          <linearGradient id="gf-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--chart)" stopOpacity="0" />
          </linearGradient>
          {/* Sweeps left to right when the period changes, so the line reads as drawn. */}
          <clipPath id="gf-reveal">
            <rect key={reveal} className="chart-reveal" x={-8} y={-8} width={width + 16} height={height + 16} />
          </clipPath>
        </defs>
        {axis.ticks.map((t, i) => (
          <g key={t}>
            <line className="chart-grid" x1={PAD.left} x2={plotRight} y1={geo.y(t)} y2={geo.y(t)} />
            <text className="chart-axis" x={plotRight + 8} y={geo.y(t)} dy="0.32em">
              {hidden ? '•••' : axis.labels[i]}
            </text>
          </g>
        ))}
        {geo.dates.map((d) => (
          <text
            key={d.at}
            className="chart-axis"
            x={d.x}
            y={geo.base + 18}
            textAnchor={d.x < PAD.left + 28 ? 'start' : d.x > plotRight + geo.right - 28 ? 'end' : 'middle'}
          >
            {d.label}
          </text>
        ))}
        <g clipPath="url(#gf-reveal)">
          <path className="chart-area" d={geo.areas} />
          {geo.gaps.map(([a, b], i) => (
            <line key={i} className="chart-gap" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
          ))}
          <path className="chart-line" d={geo.lines} />
          {geo.dots.map((d) => (
            <circle key={d.i} className="chart-dot" cx={d.x} cy={d.y} r={2.5} />
          ))}
        </g>
        {h ? (
          <g>
            <line className="chart-cross" x1={h.x} x2={h.x} y1={PAD.top} y2={geo.base} />
            <circle className="chart-point" cx={h.x} cy={h.y} r={4} />
          </g>
        ) : (
          <g>
            <circle className="chart-now-ring" cx={end.x} cy={end.y} r={5} />
            <circle className="chart-now" cx={end.x} cy={end.y} r={3.5} />
          </g>
        )}
      </svg>
      <p id={descId} className="chart-sr">
        {summary} Use the arrow keys to read values; Shift moves faster, Home and End jump to the ends.
      </p>
      {h && hp && change ? (
        <div
          className={`chart-readout${flip ? ' flip' : ''}${low ? ' low' : ''}`}
          style={{ left: flip ? h.x - 12 : h.x + 12, top: low ? geo.base - 4 : PAD.top + 4 }}
          aria-hidden="true"
        >
          {hidden ? null : <strong>{readoutMoney(hp.total, currency)}</strong>}
          {current === 0 ? (
            <span className="chart-readout-change">Start of period</span>
          ) : (
            <span className={`chart-readout-change ${direction}`}>
              {hidden ? '' : signedReadoutMoney(change.abs, currency)}
              {change.pct === null ? null : hidden ? signedPercent(change.pct) : <em>{signedPercent(change.pct)}</em>}
            </span>
          )}
          <span className="chart-readout-date">{pointDate(hp.at)}</span>
        </div>
      ) : null}
    </div>
  )
}
