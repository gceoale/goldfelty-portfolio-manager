import { Fragment, memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { Chain, TransferRecord } from '@shared/types.ts'
import { txUrl } from '@shared/chains.ts'
import { useApp } from '../state/app.tsx'
import { Button, Empty, Notice, Segmented, Toolbar } from '../components/ui.tsx'
import { CheckIcon, CloseIcon, CopyIcon, ExternalIcon, SearchIcon, WarningIcon } from '../components/Icons.tsx'
import { dateTime, money, shortAddress, tokenAmount } from '../lib/format.ts'
import {
  NO_FILTER,
  REMOVED_WALLETS,
  activitySummary,
  filterTransfers,
  groupByDay,
  isFiltering,
  isStalePending,
  type ActivityFilter,
  type ActivityNames
} from '../lib/activity.ts'
import '../styles/activity.css'

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export function Activity(): JSX.Element {
  const { transfers, wallets, chains, run, go } = useApp()
  const [filter, setFilter] = useState<ActivityFilter>(NO_FILTER)
  // Typing stays responsive while a long list filters behind it.
  const query = useDeferredValue(filter.query)
  const set = (patch: Partial<ActivityFilter>): void => setFilter((f) => ({ ...f, ...patch }))

  const names = useMemo<ActivityNames>(() => {
    const walletLabels = new Map(wallets.map((w) => [w.id, w.label]))
    const chainNames = new Map(chains.map((c) => [c.id, c.name]))
    return { wallet: (id) => walletLabels.get(id) ?? null, chain: (id) => chainNames.get(id) ?? `Chain ${id}` }
  }, [wallets, chains])

  // Keyed on the deferred query, not the typed one, so a keystroke doesn’t refilter the whole list.
  const { wallet, network, status, kind } = filter
  const shown = useMemo(
    () => filterTransfers(transfers, { query, wallet, network, status, kind }, names),
    [transfers, query, wallet, network, status, kind, names]
  )
  const summary = useMemo(() => activitySummary(transfers), [transfers])

  // Only offer wallets and networks that appear in the history.
  const walletOptions = useMemo(() => {
    const ids = new Set(transfers.map((t) => t.walletId))
    const known = wallets.filter((w) => ids.has(w.id)).map((w) => ({ value: w.id, label: w.label }))
    const removed = [...ids].some((id) => names.wallet(id) === null)
    return removed ? [...known, { value: REMOVED_WALLETS, label: 'Removed wallets' }] : known
  }, [transfers, wallets, names])
  const networkOptions = useMemo(
    () =>
      [...new Set(transfers.map((t) => t.chainId))]
        .map((id) => ({ value: String(id), label: names.chain(id) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [transfers, names]
  )

  const filtering = isFiltering(filter)

  // Cmd/Ctrl+F jumps to the search box.
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && search.current) {
        e.preventDefault()
        search.current.focus()
        search.current.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="page">
      <Toolbar title="Activity" subtitle="Transfers sent from Goldfelty">
        <Button
          small
          disabled={transfers.length === 0}
          title="Exports your whole history, not only what’s shown"
          onClick={() => void run(window.goldfelty.portfolio.exportCsv('activity'))}
        >
          Export CSV
        </Button>
      </Toolbar>
      <div className="page-body">
        {transfers.length === 0 ? (
          <Empty title="Nothing sent yet">
            Transfers you send from Goldfelty show up here, with their status and a link to each one on its block explorer.
            <div>
              <Button onClick={() => go({ name: 'send' })}>Send</Button>
            </div>
          </Empty>
        ) : (
          <>
            {summary.flagged > 0 ? (
              <Notice tone="bad">
                <div className="activity-alert">
                  <WarningIcon size={14} />
                  <div className="activity-alert-text">
                    <strong>
                      {summary.flagged === 1
                        ? '1 transfer doesn’t match what you approved here.'
                        : `${summary.flagged} transfers don’t match what you approved here.`}
                    </strong>{' '}
                    The network recorded a different sender, recipient, amount or contents. Check {summary.flagged === 1 ? 'it' : 'them'} on the block explorer
                    before you send from that wallet again.
                  </div>
                  {filter.status !== 'flagged' ? (
                    <Button small onClick={() => setFilter({ ...NO_FILTER, status: 'flagged' })}>
                      {summary.flagged === 1 ? 'Show it' : 'Show them'}
                    </Button>
                  ) : null}
                </div>
              </Notice>
            ) : null}

            <div className="activity-filters" role="search">
              <label className="activity-search">
                <SearchIcon size={13} />
                <input
                  ref={search}
                  type="text"
                  className="input"
                  placeholder="Search address, asset or hash"
                  aria-label="Search activity"
                  spellCheck={false}
                  autoComplete="off"
                  value={filter.query}
                  onChange={(e) => set({ query: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && filter.query) {
                      e.preventDefault()
                      set({ query: '' })
                    }
                  }}
                />
                {filter.query ? (
                  <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => set({ query: '' })}>
                    <CloseIcon size={11} />
                  </button>
                ) : null}
              </label>
              <select className="input input-small" aria-label="Wallet" value={filter.wallet} onChange={(e) => set({ wallet: e.target.value })}>
                <option value="">All wallets</option>
                {walletOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <select className="input input-small" aria-label="Network" value={filter.network} onChange={(e) => set({ network: e.target.value })}>
                <option value="">All networks</option>
                {networkOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <select
                className="input input-small"
                aria-label="Status"
                value={filter.status}
                onChange={(e) => set({ status: e.target.value as ActivityFilter['status'] })}
              >
                <option value="all">Any status</option>
                <option value="pending">Pending{summary.pending ? ` (${summary.pending})` : ''}</option>
                <option value="confirmed">Confirmed</option>
                <option value="failed">Failed{summary.failed ? ` (${summary.failed})` : ''}</option>
                <option value="flagged">Doesn’t match{summary.flagged ? ` (${summary.flagged})` : ''}</option>
              </select>
              <Segmented
                label="Kind"
                value={filter.kind}
                onChange={(kind) => set({ kind })}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'transfer', label: 'Transfers' },
                  { value: 'fee', label: 'Fees' }
                ]}
              />
              <div className="activity-count" aria-live="polite">
                {filtering ? (
                  <>
                    {shown.length} of {transfers.length}
                    <button type="button" className="link" onClick={() => setFilter(NO_FILTER)}>
                      Clear
                    </button>
                  </>
                ) : (
                  plural(transfers.length, 'entry', 'entries')
                )}
              </div>
            </div>

            {shown.length === 0 ? (
              <Empty title="No matches">
                {filter.query.trim() ? `Nothing in your activity matches “${filter.query.trim()}” with these filters.` : 'Nothing in your activity matches these filters.'}
                <div>
                  <Button onClick={() => setFilter(NO_FILTER)}>Clear filters</Button>
                </div>
              </Empty>
            ) : (
              <ActivityTable rows={shown} grouped />
            )}
          </>
        )}
      </div>
    </div>
  )
}

const STATUS: Record<TransferRecord['status'], string> = { pending: 'Pending', confirmed: 'Confirmed', failed: 'Failed' }
const STATUS_HINT: Record<TransferRecord['status'], string> = {
  pending: 'Sent to the network and waiting to be confirmed',
  confirmed: 'Confirmed on the network',
  failed: 'The network rejected it. The amount didn’t move, though a network fee may have been charged'
}

/** How many rows to draw at first; the rest wait for “Show more”, so a full history opens instantly. */
const FIRST_PAGE = 200

/**
 * Transfers as a table. On the Activity page it's grouped by day; the
 * Overview shows a short, compact version.
 */
export function ActivityTable({ rows, compact = false, grouped = false }: { rows: TransferRecord[]; compact?: boolean; grouped?: boolean }): JSX.Element {
  const { wallets, chains, settings, run } = useApp()
  const [limit, setLimit] = useState(FIRST_PAGE)
  const currency = settings?.currency ?? 'USD'
  const hidden = settings?.hideBalances ?? false
  const chainById = useMemo(() => new Map(chains.map((c) => [c.id, c])), [chains])
  const walletById = useMemo(() => new Map(wallets.map((w) => [w.id, w.label])), [wallets])
  const groups = useMemo(() => (grouped ? groupByDay(rows) : [{ key: 'all', label: '', rows }]), [rows, grouped])
  const copy = useCallback(async (text: string): Promise<boolean> => (await run(window.goldfelty.app.copy(text), 'Couldn’t copy')) !== null, [run])

  if (rows.length === 0) {
    return compact ? <p className="muted">Nothing sent yet.</p> : <Empty title="Nothing sent yet">Transfers you send from Goldfelty show up here.</Empty>
  }

  let budget = grouped ? limit : rows.length
  const columns = compact ? 6 : 7
  return (
    <>
      <table className={`table activity${compact ? ' activity-compact' : ''}`}>
        <thead>
          <tr>
            <th>{grouped ? 'Time' : 'Date'}</th>
            <th>What</th>
            <th className="num">Amount</th>
            {compact ? null : <th>From</th>}
            <th>To</th>
            <th>Status</th>
            {compact ? <th aria-label="Explorer" /> : <th>Transaction</th>}
          </tr>
        </thead>
        {groups.map((g) => {
          if (budget <= 0) return null
          const visible = g.rows.slice(0, budget)
          budget -= visible.length
          return (
            <tbody key={g.key}>
              {grouped ? (
                <tr className="activity-day">
                  <th colSpan={columns} scope="colgroup">
                    {g.label}
                    <span className="activity-day-count">{plural(g.rows.length, 'entry', 'entries')}</span>
                  </th>
                </tr>
              ) : null}
              {visible.map((t) => (
                <ActivityRow
                  key={t.id}
                  t={t}
                  chain={chainById.get(t.chainId) ?? null}
                  walletName={walletById.get(t.walletId) ?? 'Removed wallet'}
                  currency={currency}
                  hidden={hidden}
                  compact={compact}
                  timeOnly={grouped}
                  columns={columns}
                  copy={copy}
                />
              ))}
            </tbody>
          )
        })}
      </table>
      {grouped && rows.length > limit ? (
        <div className="activity-more">
          <Button small onClick={() => setLimit((n) => n + 300)}>
            Show more
          </Button>
          <span className="muted small">
            {limit} of {rows.length} shown
          </span>
        </div>
      ) : null}
    </>
  )
}

const timeFormat: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }

const ActivityRow = memo(function ActivityRow({
  t,
  chain,
  walletName,
  currency,
  hidden,
  compact,
  timeOnly,
  columns,
  copy
}: {
  t: TransferRecord
  chain: Chain | null
  walletName: string
  currency: string
  hidden: boolean
  compact: boolean
  timeOnly: boolean
  columns: number
  copy: (text: string) => Promise<boolean>
}): JSX.Element {
  const explorer = chain ? txUrl(chain, t.hash) : null
  const open = (): void => {
    if (explorer) void window.goldfelty.app.openExternal(explorer)
  }
  return (
    <Fragment>
      <tr className={t.warning ? 'flagged' : ''}>
        <td className="nowrap" title={new Date(t.at).toLocaleString()}>
          {timeOnly ? new Date(t.at).toLocaleTimeString(undefined, timeFormat) : dateTime(t.at)}
        </td>
        <td>
          {t.kind === 'fee' ? 'Goldfelty fee' : `Sent ${t.symbol}`} <span className="muted">on {chain?.name ?? `chain ${t.chainId}`}</span>
          {compact && t.warning ? (
            <div className="row-warning">
              <WarningIcon size={12} /> {t.warning}
            </div>
          ) : null}
        </td>
        <td className="num">
          {hidden ? '•••' : tokenAmount(t.amount, t.symbol)}
          {!hidden && t.value ? <div className="muted small">{money(t.value, currency)}</div> : null}
        </td>
        {compact ? null : <td className="activity-wallet">{walletName}</td>}
        <td className="mono" title={t.counterparty}>
          {shortAddress(t.counterparty)}
        </td>
        <td>
          <StatusChip status={t.status} stale={isStalePending(t, chain?.family ?? null)} flagged={Boolean(t.warning)} />
        </td>
        <td className="nowrap">
          {compact ? null : <HashCopy hash={t.hash} copy={copy} />}
          {explorer ? (
            <button type="button" className="icon-btn" aria-label="Open in block explorer" title={`Open on ${chain?.name ?? 'the'} explorer`} onClick={open}>
              <ExternalIcon size={13} />
            </button>
          ) : null}
        </td>
      </tr>
      {!compact && t.warning ? (
        <tr className="activity-warning">
          <td colSpan={columns}>
            <WarningIcon size={13} />
            <span>
              <strong>Doesn’t match what you approved.</strong> {t.warning}
            </span>
          </td>
        </tr>
      ) : null}
    </Fragment>
  )
})

function StatusChip({ status, stale, flagged }: { status: TransferRecord['status']; stale: boolean; flagged: boolean }): JSX.Element {
  return (
    <span className="activity-status">
      <span
        className={`activity-chip activity-chip-${status}${stale ? ' activity-chip-stale' : ''}`}
        title={stale ? 'Goldfelty has stopped checking on this one. Its block explorer shows where it stands' : STATUS_HINT[status]}
      >
        <span className="activity-chip-dot" aria-hidden="true" />
        {STATUS[status]}
      </span>
      {flagged ? (
        <span className="activity-chip activity-chip-flagged" title="What the network recorded differs from what you approved">
          <WarningIcon size={11} />
          Check
        </span>
      ) : null}
    </span>
  )
}

function HashCopy({ hash, copy }: { hash: string; copy: (text: string) => Promise<boolean> }): JSX.Element {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])
  const onCopy = async (): Promise<void> => {
    if (!(await copy(hash))) return
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1500)
  }
  return (
    <span className="activity-hash">
      <span className="mono" title={hash}>
        {shortAddress(hash, 6, 4)}
      </span>
      <button
        type="button"
        className={`icon-btn${copied ? ' copied' : ''}`}
        aria-label={copied ? 'Copied' : 'Copy transaction hash'}
        title={copied ? 'Copied' : 'Copy transaction hash'}
        onClick={() => void onCopy()}
      >
        {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
      </button>
    </span>
  )
}
