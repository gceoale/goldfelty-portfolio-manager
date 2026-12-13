import { memo, useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { AssetHolding, Chain, HistoryRange, Wallet } from '@shared/types.ts'
import { useApp, type Page } from '../state/app.tsx'
import { ValueChart } from '../components/Chart.tsx'
import { AssetGlyph, Button, Empty, Notice, Segmented, Toolbar } from '../components/ui.tsx'
import { ChevronIcon, RefreshIcon } from '../components/Icons.tsx'
import { money, percent, relativeTime, shortAddress, signedMoney, tokenAmount } from '../lib/format.ts'
import {
  canSendFrom,
  degradedNotes,
  freshness,
  isOutdated,
  isSmall,
  nextSort,
  parseSort,
  sortHoldings,
  sourceKey,
  today,
  valueChange24h,
  type Sort,
  type SortKey
} from '../lib/overview.ts'
import { ActivityTable } from './Activity.tsx'
import '../styles/overview.css'

const RANGES: Array<{ value: HistoryRange; label: string }> = [
  { value: '24h', label: '1D' },
  { value: '7d', label: '1W' },
  { value: '30d', label: '1M' },
  { value: '1y', label: '1Y' },
  { value: 'all', label: 'All' }
]

const SORT_STORAGE = 'goldfelty.overview.sort'

function loadSort(): Sort {
  try {
    return parseSort(window.localStorage.getItem(SORT_STORAGE))
  } catch {
    return parseSort(null)
  }
}

function saveSort(sort: Sort): void {
  try {
    window.localStorage.setItem(SORT_STORAGE, JSON.stringify(sort))
  } catch {
    /* a convenience only */
  }
}

/** The current time, ticking, so “Updated 2m ago” and staleness checks don’t freeze. */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}

/** Ease a number towards its new value, so a change in the total is something you see happen. */
function useTween(target: number, ms = 650): number {
  const [shown, setShown] = useState(target)
  const from = useRef(target)
  useEffect(() => {
    const start = from.current
    if (start === target || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      from.current = target
      setShown(target)
      return
    }
    const t0 = performance.now()
    let frame = 0
    const tick = (now: number): void => {
      const k = Math.min(1, (now - t0) / ms)
      const v = start + (target - start) * (1 - (1 - k) ** 3)
      from.current = v
      setShown(v)
      if (k < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, ms])
  return shown
}

/**
 * "$22,322.51" with the cents set smaller, the way a price tag reads. It animates
 * on its own, so the rest of the page doesn't re-render on every frame.
 */
function TotalValue({ value, currency, hidden }: { value: number; currency: string; hidden: boolean }): JSX.Element {
  const shown = useTween(value)
  if (hidden) return <>•••••</>
  const text = money(shown, currency)
  const m = /^(.*?)([.,]\d{2})(\D*)$/.exec(text)
  if (!m) return <>{text}</>
  return (
    <>
      {/* Screen readers get the settled figure, not every frame of the count. */}
      <span className="visually-hidden">{money(value, currency)}</span>
      <span aria-hidden="true">
        {m[1]}
        <span className="cents">{m[2]}</span>
        {m[3]}
      </span>
    </>
  )
}

/** One bar for the whole portfolio, each asset its own colour. */
function Allocation({ holdings, total, hidden }: { holdings: AssetHolding[]; total: number; hidden: boolean }): JSX.Element | null {
  if (total <= 0 || holdings.length === 0) return null
  const top = holdings.filter((h) => h.value > 0).slice(0, 6)
  const rest = total - top.reduce((s, h) => s + h.value, 0)
  const parts = [...top.map((h) => ({ key: h.symbol, label: h.symbol, value: h.value, color: h.color })), ...(rest > total * 0.001 ? [{ key: 'other', label: 'Other', value: rest, color: 'var(--text-3)' }] : [])]
  return (
    <div className="allocation" aria-label="Allocation">
      <div className="allocation-bar">
        {parts.map((p) => (
          <span key={p.key} style={{ flexGrow: p.value, background: p.color }} title={`${p.label}: ${((p.value / total) * 100).toFixed(1)}%`} />
        ))}
      </div>
      <div className="allocation-legend">
        {parts.map((p) => (
          <span key={p.key}>
            <i style={{ background: p.color }} />
            <b>{p.label}</b>
            {hidden ? '••' : `${((p.value / total) * 100).toFixed(1)}%`}
          </span>
        ))}
      </div>
    </div>
  )
}

/** “What changed today”: the last 24 hours of price moves, and which holdings did most of it. */
function TodayStrip({ holdings, currency, hidden }: { holdings: AssetHolding[]; currency: string; hidden: boolean }): JSX.Element | null {
  const t = useMemo(() => today(holdings), [holdings])
  if (t.priced === 0) return null
  const tone = (n: number): string => (n > 0 ? 'up' : n < 0 ? 'down' : '')
  return (
    <section className="today" aria-label="Price moves in the last 24 hours">
      <span className="today-label">Price moves, last 24h</span>
      {t.movers.length === 0 ? (
        <span className="today-flat">No price moves.</span>
      ) : (
        <>
          <span className={`today-total ${tone(t.change)}`}>
            {hidden ? null : <>{signedMoney(t.change, currency)} </>}
            <span className="today-pct">{percent(t.changePct)}</span>
          </span>
          {t.priced > 1 ? (
            <span className="today-movers">
              {t.movers.map((m) => (
                <span key={m.symbol} className="today-mover">
                  <i style={{ background: m.color }} aria-hidden="true" />
                  {m.symbol} <b className={tone(m.change)}>{hidden ? percent(m.changePct) : signedMoney(m.change, currency)}</b>
                </span>
              ))}
            </span>
          ) : null}
        </>
      )}
    </section>
  )
}

/** Small dots for the networks an asset sits on. */
function ChainDots({ holding, chainById }: { holding: AssetHolding; chainById: Map<number, Chain> }): JSX.Element | null {
  const ids = [...new Set(holding.sources.map((s) => s.chainId))]
  if (ids.length < 2) return null
  const known = ids.map((id) => chainById.get(id)).filter((c): c is Chain => !!c)
  return (
    <span className="chain-dots" title={`On ${known.map((c) => c.name).join(', ')}`}>
      {known.slice(0, 5).map((c) => (
        <span key={c.id} className="dot" style={{ background: c.color }} />
      ))}
      {known.length > 5 ? <em>+{known.length - 5}</em> : null}
    </span>
  )
}

function OverviewSkeleton(): JSX.Element {
  return (
    <div aria-busy="true" aria-label="Loading your portfolio">
      <div className="summary">
        <div>
          <div className="summary-label">Total value</div>
          <span className="skeleton" style={{ width: 260, height: 50 }} />
        </div>
      </div>
      <span className="skeleton" style={{ height: 10, margin: '8px 0 22px', borderRadius: 999 }} />
      <span className="skeleton" style={{ height: 200, marginBottom: 28 }} />
      <HoldingsSkeleton />
    </div>
  )
}

function HoldingsSkeleton(): JSX.Element {
  return (
    <div className="holdings-skeleton" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="skeleton" style={{ height: 30, marginBottom: 8, opacity: 1 - i * 0.18 }} />
      ))}
    </div>
  )
}

const COLUMNS: Array<{ key: SortKey; label: string; num: boolean }> = [
  { key: 'asset', label: 'Asset', num: false },
  { key: 'price', label: 'Price', num: true },
  { key: 'change', label: '24h', num: true },
  { key: 'amount', label: 'Balance', num: true },
  { key: 'value', label: 'Value', num: true }
]

function SortHeader({ column, sort, onSort }: { column: (typeof COLUMNS)[number]; sort: Sort; onSort: (key: SortKey) => void }): JSX.Element {
  const active = sort.key === column.key
  return (
    <th className={column.num ? 'num' : undefined} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={`sort-btn${active ? ' active' : ''}`} onClick={() => onSort(column.key)}>
        {column.label}
        <span className={`sort-arrow ${active ? sort.dir : ''}`} aria-hidden="true" />
      </button>
    </th>
  )
}

interface RowProps {
  holding: AssetHolding
  total: number
  currency: string
  hidden: boolean
  expanded: boolean
  /** Whole portfolio is from cache: the notice says so, rows don't repeat it. */
  allCached: boolean
  staleSources: Set<string>
  chainById: Map<number, Chain>
  walletById: Map<string, Wallet>
  onToggle: (symbol: string) => void
  go: (page: Page) => void
}

const HoldingRows = memo(function HoldingRows({
  holding: h,
  total,
  currency,
  hidden,
  expanded,
  allCached,
  staleSources,
  chainById,
  walletById,
  onToggle,
  go
}: RowProps): JSX.Element {
  const priced = h.price > 0
  const share = priced && total > 0 ? (h.value / total) * 100 : 0
  const delta = valueChange24h(h)
  const tone = h.change24h > 0 ? 'up' : h.change24h < 0 ? 'down' : ''
  const sendable = h.sources.some((s) => canSendFrom(walletById.get(s.walletId), chainById.get(s.chainId)))
  const stale = !allCached && h.sources.some((s) => staleSources.has(sourceKey(s.walletId, s.tokenKey)))
  const panelId = `holding-${h.symbol.replace(/[^A-Za-z0-9_-]/g, '_')}`
  const money$ = (v: number): string => (hidden ? '•••••' : money(v, currency))
  const toggle = (): void => onToggle(h.symbol)
  const stop = (e: React.MouseEvent): void => e.stopPropagation()

  return (
    <>
      <tr className={`clickable holding-row${expanded ? ' expanded' : ''}`} onClick={toggle}>
        <td>
          <span className="asset-cell">
            <button
              type="button"
              className="holding-toggle"
              aria-expanded={expanded}
              aria-controls={expanded ? panelId : undefined}
              onClick={(e) => {
                e.stopPropagation()
                toggle()
              }}
            >
              <ChevronIcon size={11} className={`disclosure${expanded ? ' open' : ''}`} />
              <AssetGlyph symbol={h.symbol} color={h.color} size={20} />
              <span className="holding-name">
                <strong>{h.symbol}</strong> <span className="muted">{h.name}</span>
              </span>
            </button>
            <ChainDots holding={h} chainById={chainById} />
          </span>
        </td>
        <td className="num">{priced ? money(h.price, currency) : <span className="muted">–</span>}</td>
        <td className={`num change-cell ${priced ? tone : ''}`}>
          {priced ? (
            <>
              {hidden ? null : <span className="change-value">{signedMoney(delta, currency)}</span>}
              <span className="change-pct">{percent(h.change24h)}</span>
            </>
          ) : (
            <span className="muted">–</span>
          )}
        </td>
        <td className="num">{hidden ? '•••' : tokenAmount(h.amount)}</td>
        <td className="num">
          {priced ? (
            money$(h.value)
          ) : (
            <span className="muted" title={h.priceId ? 'No price right now' : 'Goldfelty has no price source for this token'}>
              –
            </span>
          )}
          {stale ? (
            <span className="stale-mark" role="img" aria-label="Includes a balance that didn’t refresh" title="Includes a balance that didn’t refresh; this is the last one Goldfelty saw." />
          ) : null}
        </td>
        <td className="alloc-col">
          {priced ? (
            <>
              <span className="alloc">
                <span className="alloc-bar" style={{ width: `${Math.max(1, share)}%` }} />
              </span>
              <span className="alloc-text">{share.toFixed(1)}%</span>
            </>
          ) : null}
        </td>
        <td className="actions-col">
          <span className="row-actions" onClick={stop}>
            {sendable ? (
              <button type="button" className="row-action" aria-label={`Send ${h.symbol}`} onClick={() => go({ name: 'send', symbol: h.symbol })}>
                Send
              </button>
            ) : null}
            <button type="button" className="row-action" aria-label={`Receive ${h.symbol}`} onClick={() => go({ name: 'receive', symbol: h.symbol })}>
              Receive
            </button>
          </span>
        </td>
      </tr>
      {expanded
        ? h.sources.map((s, i) => {
            const wallet = walletById.get(s.walletId)
            const sourceStale = !allCached && staleSources.has(sourceKey(s.walletId, s.tokenKey))
            return (
              <tr key={`${s.walletId}:${s.tokenKey}`} id={i === 0 ? panelId : undefined} className="subrow">
                <td>
                  <span className="sub-cell">
                    {s.walletLabel} <span className="muted">on {s.chainName} · {shortAddress(s.address)}</span>
                    {sourceStale ? <span className="source-tag stale">last known</span> : null}
                    {wallet && !canSendFrom(wallet, chainById.get(s.chainId)) ? <span className="source-tag">view only</span> : null}
                  </span>
                </td>
                <td />
                <td />
                <td className="num">{hidden ? '•••' : tokenAmount(s.amount)}</td>
                <td className="num">{priced ? money$(s.value) : <span className="muted">–</span>}</td>
                <td className="alloc-col">
                  {priced && h.value > 0 && h.sources.length > 1 ? (
                    <span className="alloc-text">{hidden ? '••' : `${((s.value / h.value) * 100).toFixed(0)}% of ${h.symbol}`}</span>
                  ) : null}
                </td>
                <td className="actions-col">
                  {canSendFrom(wallet, chainById.get(s.chainId)) ? (
                    <span className="row-actions">
                      <button
                        type="button"
                        className="row-action"
                        aria-label={`Send ${h.symbol} from ${s.walletLabel} on ${s.chainName}`}
                        onClick={() => go({ name: 'send', symbol: h.symbol })}
                      >
                        Send
                      </button>
                    </span>
                  ) : null}
                </td>
              </tr>
            )
          })
        : null}
    </>
  )
})

export function Overview(): JSX.Element {
  const { portfolio, settings, wallets, range, setRange, refreshing, refreshPortfolio, status, go, openConnect, transfers, run, refreshStatus, chains, updateSettings } = useApp()
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const [sort, setSort] = useState<Sort>(loadSort)
  const now = useNow(30_000)
  const currency = settings?.currency ?? 'USD'
  const hidden = settings?.hideBalances ?? false
  const total = portfolio?.total ?? 0
  const hideSmall = settings?.hideSmallBalances ?? false
  const all = portfolio?.holdings
  const active = useMemo(() => wallets.filter((w) => !w.archived), [wallets])
  const notice = status?.upgradeNotice
  const up = (portfolio?.change ?? 0) >= 0

  const chainById = useMemo(() => new Map(chains.map((c) => [c.id, c])), [chains])
  const walletById = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets])
  const fresh = useMemo(() => (portfolio ? freshness(portfolio) : null), [portfolio])
  const smallCount = useMemo(() => (all ?? []).filter(isSmall).length, [all])
  const rows = useMemo(() => sortHoldings((all ?? []).filter((h) => !hideSmall || !isSmall(h)), sort), [all, hideSmall, sort])

  const onSort = useCallback((key: SortKey) => {
    setSort((current) => {
      const next = nextSort(current, key)
      saveSort(next)
      return next
    })
  }, [])
  const onToggle = useCallback((symbol: string) => {
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(symbol)) next.delete(symbol)
      else next.add(symbol)
      return next
    })
  }, [])

  const updatedAt = portfolio?.updatedAt ?? 0
  const outdated = !!portfolio && !portfolio.cached && !refreshing && isOutdated(updatedAt, now, settings?.refreshIntervalSeconds ?? 60)
  const notes = fresh && portfolio?.degraded && !portfolio.cached ? degradedNotes(fresh, (id) => chainById.get(id)?.name ?? `network ${id}`) : []
  const refresh = (): void => void refreshPortfolio()

  return (
    <div className="page">
      <Toolbar
        title="Overview"
        subtitle={updatedAt ? `Updated ${relativeTime(updatedAt)}` : undefined}
      >
        <Segmented label="Period" value={range} options={RANGES} onChange={setRange} />
        <Button small onClick={refresh} busy={refreshing} aria-label="Refresh">
          {!refreshing ? <RefreshIcon size={13} /> : null}
          Refresh
        </Button>
      </Toolbar>

      <div className="page-body">
        {notice && notice.createdAddresses.length > 0 ? (
          <Notice tone="warn">
            <strong>Goldfelty no longer creates wallets.</strong> {notice.createdAddresses.length} address
            {notice.createdAddresses.length === 1 ? '' : 'es'} made by an earlier version {notice.createdAddresses.length === 1 ? 'is' : 'are'} now
            listed as read-only. Don’t send anything to {notice.createdAddresses.length === 1 ? 'it' : 'them'}. Your old encrypted vault is kept
            unchanged.{' '}
            <button type="button" className="link" onClick={() => void run(window.goldfelty.app.showBackup())}>
              Show it
            </button>{' '}
            ·{' '}
            <button
              type="button"
              className="link"
              onClick={() => void run(window.goldfelty.app.dismissUpgradeNotice()).then(() => refreshStatus())}
            >
              Dismiss
            </button>
          </Notice>
        ) : null}

        {active.length === 0 ? (
          <Empty title="No wallets yet">
            <p>Connect the wallets you already use, such as MetaMask, Rabby, Phantom, Frame or a phone wallet. Goldfelty reads balances and asks the wallet to approve anything you send.</p>
            <Button variant="primary" onClick={() => openConnect(true)}>
              Connect a wallet
            </Button>
          </Empty>
        ) : !portfolio ? (
          <OverviewSkeleton />
        ) : (
          <>
            <div className="summary">
              <div>
                <div className="summary-label">Total value</div>
                <div className="summary-value">
                  <TotalValue value={total} currency={currency} hidden={hidden} />
                </div>
              </div>
              <div>
                <div className="summary-label">Change, {RANGES.find((r) => r.value === range)?.label}</div>
                <div className={`summary-change ${up ? 'up' : 'down'}`}>
                  {hidden ? '•••' : signedMoney(portfolio.change, currency)} <span>{percent(portfolio.changePct)}</span>
                </div>
              </div>
              <div>
                <div className="summary-label">Wallets</div>
                <div className="summary-small">{active.length}</div>
              </div>
              <div>
                <div className="summary-label">Assets</div>
                <div className="summary-small">{portfolio.holdings.length}</div>
              </div>
            </div>

            <TodayStrip holdings={portfolio.holdings} currency={currency} hidden={hidden} />

            {portfolio.cached ? (
              <Notice>Showing your last balances while Goldfelty checks the networks…</Notice>
            ) : outdated ? (
              <Notice tone="warn">
                These figures are from {relativeTime(updatedAt)} and haven’t refreshed since.{' '}
                <button type="button" className="link" onClick={refresh}>
                  Try again
                </button>
              </Notice>
            ) : portfolio.degraded ? (
              <Notice>{notes.length > 0 ? notes.join(' ') : 'Some networks or prices didn’t answer, so a few figures are from the last successful refresh.'}</Notice>
            ) : null}

            <Allocation holdings={portfolio.holdings} total={total} hidden={hidden} />

            <ValueChart data={portfolio.history} currency={currency} range={range} hidden={hidden} />

            <div className="section-head">
              <h2 className="section-title">Holdings</h2>
              <span className="section-tools">
                {smallCount ? (
                  <button type="button" className="link small" onClick={() => void updateSettings({ hideSmallBalances: !hideSmall })}>
                    {hideSmall ? `Show ${smallCount} small balance${smallCount === 1 ? '' : 's'}` : 'Hide small balances'}
                  </button>
                ) : null}
                {portfolio.holdings.length ? (
                  <button type="button" className="link small" onClick={() => void run(window.goldfelty.portfolio.exportCsv('holdings'))}>
                    Export CSV
                  </button>
                ) : null}
              </span>
            </div>
            {rows.length > 0 ? (
              <div className="holdings-wrap">
                <table className="table holdings">
                  <thead>
                    <tr>
                      {COLUMNS.map((c) => (
                        <SortHeader key={c.key} column={c} sort={sort} onSort={onSort} />
                      ))}
                      <th className="alloc-col">Share</th>
                      <th className="actions-col">
                        <span className="visually-hidden">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((h) => (
                      <HoldingRows
                        key={h.symbol}
                        holding={h}
                        total={total}
                        currency={currency}
                        hidden={hidden}
                        expanded={open.has(h.symbol)}
                        allCached={!!portfolio.cached}
                        staleSources={fresh?.staleSources ?? EMPTY}
                        chainById={chainById}
                        walletById={walletById}
                        onToggle={onToggle}
                        go={go}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            ) : smallCount > 0 && hideSmall ? (
              <div className="holdings-empty">
                <p>Everything here is worth less than {money(1, currency, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}.</p>
                <button type="button" className="link" onClick={() => void updateSettings({ hideSmallBalances: false })}>
                  Show {smallCount} small balance{smallCount === 1 ? '' : 's'}
                </button>
              </div>
            ) : refreshing || portfolio.cached ? (
              <HoldingsSkeleton />
            ) : (
              <div className="holdings-empty">
                <p>No balances found on the networks you have turned on.</p>
                <p className="muted">
                  Send something to one of your wallets, or turn on the networks where your assets are.{' '}
                  <button type="button" className="link" onClick={() => go({ name: 'receive' })}>
                    Show an address
                  </button>{' '}
                  ·{' '}
                  <button type="button" className="link" onClick={() => go({ name: 'settings' })}>
                    Choose networks
                  </button>
                </p>
              </div>
            )}

            <div className="section-head">
              <h2 className="section-title">Recent activity</h2>
              {transfers.length > 5 ? (
                <button type="button" className="link small" onClick={() => go({ name: 'activity' })}>
                  Show all
                </button>
              ) : null}
            </div>
            <ActivityTable rows={transfers.slice(0, 5)} compact />
          </>
        )}
      </div>
    </div>
  )
}

const EMPTY: Set<string> = new Set()
