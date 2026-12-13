import { useEffect, useRef, useState, type JSX, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Wallet } from '@shared/types.ts'
import mark from '../assets/mark.png'
import { useApp, type Page } from '../state/app.tsx'
import { ActivityIcon, ChevronIcon, LockIcon, OverviewIcon, PlusIcon, ReceiveIcon, SearchIcon, SendIcon, SettingsIcon } from './Icons.tsx'
import { Spinner, StatusDot, WalletGlyph } from './ui.tsx'
import { compactMoney } from '../lib/format.ts'
import { useUpdates } from '../state/updates.ts'
import {
  WALLET_SORTS,
  arrangeWallets,
  hiddenWallets,
  isWalletSort,
  openCommandPalette,
  shortcutLabel,
  stepForKey,
  stepIndex,
  updateBadge,
  type WalletSort
} from '../lib/navigation.ts'
import '../styles/navigation.css'

export const NAV: Array<{ page: Page; label: string; icon: (p: { size?: number }) => JSX.Element; key: string }> = [
  { page: { name: 'overview' }, label: 'Overview', icon: OverviewIcon, key: '1' },
  { page: { name: 'send' }, label: 'Send', icon: SendIcon, key: '2' },
  { page: { name: 'receive' }, label: 'Receive', icon: ReceiveIcon, key: '3' },
  { page: { name: 'activity' }, label: 'Activity', icon: ActivityIcon, key: '4' }
]

export const NAV_PAGES = NAV.map((n) => n.page)

const SORT_KEY = 'goldfelty.sidebar.walletSort'

function loadSort(): WalletSort {
  try {
    const saved = window.localStorage.getItem(SORT_KEY)
    return isWalletSort(saved) ? saved : 'value'
  } catch {
    return 'value'
  }
}

function saveSort(sort: WalletSort): void {
  try {
    window.localStorage.setItem(SORT_KEY, sort)
  } catch {
    // A preference only; the list still sorts for this session.
  }
}

/** Every button the arrow keys move between, in on-screen order. */
const ITEM = '[data-nav-item]'

/** A source list: where you are, then every wallet you’ve connected. */
export function Sidebar(): JSX.Element {
  const { page, go, wallets, connections, portfolio, settings, status, refreshing, openConnect, run } = useApp()
  const updates = useUpdates()
  const update = updateBadge(updates)
  const platform = status?.platform
  const currency = settings?.currency ?? 'USD'
  const hideBalances = settings?.hideBalances ?? false
  const [sort, setSortState] = useState<WalletSort>(loadSort)
  const [showHidden, setShowHidden] = useState(false)
  const navRef = useRef<HTMLElement | null>(null)

  const byWallet = new Map<string, number>()
  for (const b of portfolio?.balances ?? []) byWallet.set(b.walletId, (byWallet.get(b.walletId) ?? 0) + b.value)
  const active = new Map(connections.map((c) => [c.id, c.active]))
  const groups = arrangeWallets(wallets, byWallet, sort)
  const hidden = hiddenWallets(wallets)
  const anyVisible = groups.length > 0
  const onHiddenWallet = page.name === 'wallet' && hidden.some((w) => w.id === page.id)

  const setSort = (next: WalletSort): void => {
    setSortState(next)
    saveSort(next)
  }

  // Opening a hidden wallet from elsewhere (the palette, a link) shows where it lives.
  useEffect(() => {
    if (onHiddenWallet) setShowHidden(true)
  }, [onHiddenWallet])

  // Keep the current wallet in view when the list is long enough to scroll.
  const selectedId = page.name === 'wallet' ? page.id : null
  useEffect(() => {
    if (!selectedId) return
    navRef.current?.querySelector<HTMLElement>(`[data-wallet-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, showHidden])

  // Up/Down (and Home/End) move between the sidebar's items; Tab still leaves it.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    const target = e.target as HTMLElement
    if (!target.matches(ITEM)) return
    const step = stepForKey(e, { homeEnd: true })
    if (!step) return
    const items = [...(navRef.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])]
    const next = items[stepIndex(items.indexOf(target), items.length, step)]
    if (!next) return
    e.preventDefault()
    next.focus()
    next.scrollIntoView({ block: 'nearest' })
  }

  const walletButton = (w: Wallet, isHidden: boolean): JSX.Element => {
    const selected = page.name === 'wallet' && page.id === w.id
    const reachable = !!w.connectionId && active.get(w.connectionId) === true
    const value = byWallet.get(w.id) ?? 0
    const showDot = !isHidden && w.kind !== 'readonly'
    return (
      <li key={w.id}>
        <button
          type="button"
          data-nav-item=""
          data-wallet-id={w.id}
          className={`${selected ? 'selected' : ''}${isHidden ? ' nav-hidden-wallet' : ''}`}
          aria-current={selected ? 'page' : undefined}
          title={w.providerName && w.providerName !== w.label ? `${w.label} (${w.providerName})` : w.label}
          onClick={() => go({ name: 'wallet', id: w.id })}
        >
          <WalletGlyph name={w.providerName ?? w.label} color={w.color} size={16} />
          <span className="wallet-name">{w.label}</span>
          {/* Hidden wallets aren’t priced, so a value there would read as $0. */}
          <span className="source-meta">{isHidden || hideBalances ? '' : compactMoney(value, currency)}</span>
          {showDot ? <StatusDot on={reachable} label={reachable ? 'Reachable' : 'Not reachable right now'} /> : null}
        </button>
      </li>
    )
  }

  const runUpdate = (): void => {
    if (!update) return
    if (update.action === 'install') void window.goldfelty.updates.install()
    else if (update.action === 'download') void window.goldfelty.updates.check()
    else if (update.action === 'settings') go({ name: 'settings' })
    else if (update.action === 'release' && updates?.releaseUrl) void window.goldfelty.app.openExternal(updates.releaseUrl)
  }

  return (
    <nav className="sidebar nav-sidebar" aria-label="Goldfelty" ref={navRef} onKeyDown={onKeyDown}>
      <div className="sidebar-drag" />
      <div className="sidebar-brand">
        <img src={mark} alt="" />
        <span>Goldfelty</span>
      </div>

      <button type="button" data-nav-item="" className="nav-search" onClick={openCommandPalette} aria-keyshortcuts={platform === 'darwin' ? 'Meta+K' : 'Control+K'}>
        <SearchIcon size={13} />
        <span>Search</span>
        <kbd>{shortcutLabel('K', platform)}</kbd>
      </button>

      <ul className="source-list">
        {NAV.map((item) => {
          const Icon = item.icon
          const selected = page.name === item.page.name
          return (
            <li key={item.label}>
              <button
                type="button"
                data-nav-item=""
                className={selected ? 'selected' : ''}
                aria-current={selected ? 'page' : undefined}
                title={`${item.label} (${shortcutLabel(item.key, platform)})`}
                onClick={() => go(item.page)}
              >
                <Icon />
                <span>{item.label}</span>
              </button>
            </li>
          )
        })}
      </ul>

      <div className="source-heading">
        <span className="nav-heading-title">
          Wallets
          {refreshing ? (
            <span className="nav-refreshing" role="status" aria-label="Refreshing balances" title="Refreshing balances">
              <Spinner />
            </span>
          ) : null}
        </span>
        <span className="nav-heading-tools">
          {anyVisible ? <SortMenu sort={sort} onChange={setSort} /> : null}
          <button type="button" className="icon-btn" aria-label="Connect a wallet" title="Connect a wallet" onClick={() => openConnect(true)}>
            <PlusIcon size={14} />
          </button>
        </span>
      </div>

      <div className="nav-wallets">
        <ul className="source-list wallets">
          {!anyVisible ? (
            <li className="source-empty">
              <button type="button" className="link" onClick={() => openConnect(true)}>
                Connect a wallet
              </button>
            </li>
          ) : null}
          {groups.map((group) => (
            <li key={group.key} className="nav-group">
              {group.label ? (
                <div className="nav-group-label">
                  <span>{group.label}</span>
                  {group.key !== 'readonly' && !hideBalances ? <span>{compactMoney(group.total, currency)}</span> : null}
                </div>
              ) : null}
              <ul className="source-list wallets">{group.wallets.map((w) => walletButton(w, false))}</ul>
            </li>
          ))}
        </ul>

        {hidden.length ? (
          <div className="nav-hidden">
            <button
              type="button"
              data-nav-item=""
              className="nav-hidden-toggle"
              aria-expanded={showHidden}
              aria-controls="nav-hidden-list"
              onClick={() => setShowHidden((v) => !v)}
            >
              <ChevronIcon size={12} />
              <span>Hidden ({hidden.length})</span>
            </button>
            {showHidden ? (
              <ul className="source-list wallets" id="nav-hidden-list" aria-label="Hidden wallets">
                {hidden.map((w) => walletButton(w, true))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="sidebar-foot">
        {update ? (
          update.action ? (
            <button type="button" data-nav-item="" className={`update-ready nav-update nav-update-${update.tone}`} title={update.title} onClick={runUpdate}>
              <span className="update-dot" aria-hidden="true" />
              <span>{update.label}</span>
            </button>
          ) : (
            <div className="nav-update nav-update-busy" role="status" title={update.title}>
              <span className="nav-update-row">
                <Spinner />
                <span>{update.label}</span>
              </span>
              {update.progress !== null ? (
                <span className="nav-update-bar" aria-hidden="true">
                  <span style={{ width: `${Math.round(update.progress * 100)}%` }} />
                </span>
              ) : null}
            </div>
          )
        ) : null}
        <button
          type="button"
          data-nav-item=""
          className={page.name === 'settings' ? 'selected' : ''}
          aria-current={page.name === 'settings' ? 'page' : undefined}
          title={`Settings (${shortcutLabel(',', platform)})`}
          onClick={() => go({ name: 'settings' })}
        >
          <SettingsIcon />
          <span>Settings</span>
        </button>
        <button type="button" data-nav-item="" title={`Lock (${shortcutLabel('L', platform)})`} onClick={() => void run(window.goldfelty.vault.lock())}>
          <LockIcon />
          <span>Lock</span>
        </button>
        {status?.account ? <div className="sidebar-user">{status.account.username}</div> : null}
      </div>
    </nav>
  )
}

/** The wallet list’s sort order, as a small menu beside the heading. */
function SortMenu({ sort, onChange }: { sort: WalletSort; onChange: (sort: WalletSort) => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLSpanElement | null>(null)
  const button = useRef<HTMLButtonElement | null>(null)
  const current = WALLET_SORTS.find((s) => s.value === sort) ?? WALLET_SORTS[0]

  // Focus the chosen option on open; close on any click outside.
  useEffect(() => {
    if (!open) return
    wrap.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    const onDown = (e: MouseEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  const close = (refocus: boolean): void => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    // The menu handles its own keys; the sidebar's arrow-key handler stays out.
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      close(true)
      return
    }
    if (e.key === 'Tab') {
      close(false)
      return
    }
    const step = stepForKey(e, { homeEnd: true })
    if (!step) return
    e.preventDefault()
    const items = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
    items[stepIndex(items.indexOf(document.activeElement as HTMLElement), items.length, step)]?.focus()
  }

  return (
    <span className="nav-sort" ref={wrap}>
      <button
        type="button"
        ref={button}
        className="icon-btn nav-sort-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Sort wallets: ${current.label}`}
        title={`Sort wallets: ${current.label}`}
        onClick={() => setOpen((v) => !v)}
      >
        <SortIcon />
      </button>
      {open ? (
        <div className="nav-sort-menu" role="menu" aria-label="Sort wallets by" onKeyDown={onMenuKey}>
          <div className="nav-sort-title" aria-hidden="true">
            Sort by
          </div>
          {WALLET_SORTS.map((s) => (
            <button
              key={s.value}
              type="button"
              role="menuitemradio"
              aria-checked={s.value === sort}
              tabIndex={s.value === sort ? 0 : -1}
              onClick={() => {
                onChange(s.value)
                close(true)
              }}
            >
              <span className="nav-sort-check" aria-hidden="true">
                {s.value === sort ? '✓' : ''}
              </span>
              {s.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  )
}

function SortIcon(): JSX.Element {
  return (
    <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" aria-hidden="true">
      <path d="M3 4.5h10M4.5 8h7M6 11.5h4" />
    </svg>
  )
}
