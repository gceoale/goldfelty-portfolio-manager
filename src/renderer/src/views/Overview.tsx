import { Fragment, useEffect, useRef, useState, type JSX } from 'react'
import type { AssetHolding, Chain, HistoryRange } from '@shared/types.ts'
import { useApp } from '../state/app.tsx'
import { ValueChart } from '../components/Chart.tsx'
import { AssetGlyph, Button, Empty, Notice, Segmented, Toolbar } from '../components/ui.tsx'
import { ChevronIcon, RefreshIcon } from '../components/Icons.tsx'
import { money, percent, relativeTime, shortAddress, signedMoney, tokenAmount } from '../lib/format.ts'
import { ActivityTable } from './Activity.tsx'

const RANGES: Array<{ value: HistoryRange; label: string }> = [
  { value: '24h', label: '1D' },
  { value: '7d', label: '1W' },
  { value: '30d', label: '1M' },
  { value: '1y', label: '1Y' },
  { value: 'all', label: 'All' }
]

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

/** "$22,322.51" with the cents set smaller, the way a price tag reads. */
function BigMoney({ value, currency, hidden }: { value: number; currency: string; hidden: boolean }): JSX.Element {
  if (hidden) return <>•••••</>
  const text = money(value, currency)
  const m = /^(.*?)([.,]\d{2})(\D*)$/.exec(text)
  if (!m) return <>{text}</>
  return (
    <>
      {m[1]}
      <span className="cents">{m[2]}</span>
      {m[3]}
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

/** Small dots for the networks an asset sits on. */
function ChainDots({ holding, chains }: { holding: AssetHolding; chains: Chain[] }): JSX.Element | null {
  const ids = [...new Set(holding.sources.map((s) => s.chainId))]
  if (ids.length < 2) return null
  const known = ids.map((id) => chains.find((c) => c.id === id)).filter((c): c is Chain => !!c)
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
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="skeleton" style={{ height: 30, marginBottom: 8, opacity: 1 - i * 0.18 }} />
      ))}
    </div>
  )
}

export function Overview(): JSX.Element {
  const { portfolio, settings, wallets, range, setRange, refreshing, refreshPortfolio, status, go, openConnect, transfers, run, refreshStatus, chains, updateSettings } = useApp()
  const [open, setOpen] = useState<string | null>(null)
  const currency = settings?.currency ?? 'USD'
  const hidden = settings?.hideBalances ?? false
  const show = (v: number): string => (hidden ? '•••••' : money(v, currency))
  const total = portfolio?.total ?? 0
  const shownTotal = useTween(total)
  // Dust: worth less than one unit of the display currency.
  const hideSmall = settings?.hideSmallBalances ?? false
  const small = (portfolio?.holdings ?? []).filter((h) => h.value < 1)
  const holdings = (portfolio?.holdings ?? []).filter((h) => !hideSmall || h.value >= 1)
  const up = (portfolio?.change ?? 0) >= 0
  const active = wallets.filter((w) => !w.archived)
  const notice = status?.upgradeNotice

  return (
    <div className="page">
      <Toolbar title="Overview" subtitle={portfolio ? `Updated ${relativeTime(portfolio.updatedAt)}` : undefined}>
        <Segmented label="Period" value={range} options={RANGES} onChange={setRange} />
        <Button small onClick={() => void refreshPortfolio()} busy={refreshing} aria-label="Refresh">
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
                  <BigMoney value={shownTotal} currency={currency} hidden={hidden} />
                </div>
              </div>
              <div>
                <div className="summary-label">Change, {RANGES.find((r) => r.value === range)?.label}</div>
                <div className={`summary-change ${up ? 'up' : 'down'}`}>
                  {hidden ? '•••' : signedMoney(portfolio?.change ?? 0, currency)} <span>{percent(portfolio?.changePct ?? 0)}</span>
                </div>
              </div>
              <div>
                <div className="summary-label">Wallets</div>
                <div className="summary-small">{active.length}</div>
              </div>
              <div>
                <div className="summary-label">Assets</div>
                <div className="summary-small">{portfolio?.holdings.length ?? 0}</div>
              </div>
            </div>

            {portfolio?.cached ? (
              <Notice>Showing your last balances while Goldfelty checks the networks…</Notice>
            ) : portfolio?.degraded ? (
              <Notice>Some networks or prices didn’t answer, so a few figures are from the last successful refresh.</Notice>
            ) : null}

            <Allocation holdings={portfolio.holdings} total={total} hidden={hidden} />

            <ValueChart data={portfolio?.history ?? []} currency={currency} range={range} hidden={hidden} />

            <div className="section-head">
              <h2 className="section-title">Holdings</h2>
              <span className="section-tools">
                {small.length ? (
                  <button type="button" className="link small" onClick={() => void updateSettings({ hideSmallBalances: !hideSmall })}>
                    {hideSmall ? `Show ${small.length} small balance${small.length === 1 ? '' : 's'}` : 'Hide small balances'}
                  </button>
                ) : null}
                <button type="button" className="link small" onClick={() => void run(window.goldfelty.portfolio.exportCsv('holdings'))}>
                  Export CSV
                </button>
              </span>
            </div>
            {portfolio && holdings.length > 0 ? (
              <table className="table holdings">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th className="num">Price</th>
                    <th className="num">24h</th>
                    <th className="num">Balance</th>
                    <th className="num">Value</th>
                    <th className="alloc-col">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {holdings.map((h) => {
                    const share = total > 0 ? (h.value / total) * 100 : 0
                    const expanded = open === h.symbol
                    return (
                      <Fragment key={h.symbol}>
                        <tr className="clickable" onClick={() => setOpen(expanded ? null : h.symbol)} aria-expanded={expanded}>
                          <td>
                            <span className="asset-cell">
                              <ChevronIcon size={11} className={`disclosure${expanded ? ' open' : ''}`} />
                              <AssetGlyph symbol={h.symbol} color={h.color} size={20} />
                              <span>
                                <strong>{h.symbol}</strong> <span className="muted">{h.name}</span>
                                <ChainDots holding={h} chains={chains} />
                              </span>
                            </span>
                          </td>
                          <td className="num">{h.price ? money(h.price, currency) : '–'}</td>
                          <td className={`num ${h.change24h >= 0 ? 'up' : 'down'}`}>{h.price ? percent(h.change24h) : '–'}</td>
                          <td className="num">{hidden ? '•••' : tokenAmount(h.amount)}</td>
                          <td className="num">{show(h.value)}</td>
                          <td className="alloc-col">
                            <span className="alloc">
                              <span className="alloc-bar" style={{ width: `${Math.max(1, share)}%` }} />
                            </span>
                            <span className="alloc-text">{share.toFixed(1)}%</span>
                          </td>
                        </tr>
                        {expanded
                          ? h.sources.map((s) => (
                              <tr key={`${s.walletId}:${s.tokenKey}`} className="subrow">
                                <td>
                                  <span className="sub-cell">
                                    {s.walletLabel} <span className="muted">on {s.chainName} · {shortAddress(s.address)}</span>
                                  </span>
                                </td>
                                <td />
                                <td />
                                <td className="num">{hidden ? '•••' : tokenAmount(s.amount)}</td>
                                <td className="num">{show(s.value)}</td>
                                <td className="alloc-col">
                                  <button type="button" className="link small" onClick={() => go({ name: 'send', symbol: h.symbol })}>
                                    Send
                                  </button>
                                </td>
                              </tr>
                            ))
                          : null}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <p className="muted">{refreshing ? 'Reading balances…' : 'No balances found on the networks you have turned on.'}</p>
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
