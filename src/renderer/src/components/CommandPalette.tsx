import { useEffect, useId, useMemo, useRef, useState, type JSX, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import type { ReceivableAsset, SendableAsset, Wallet } from '@shared/types.ts'
import { useApp } from '../state/app.tsx'
import { LockIcon, PlusIcon, RefreshIcon, SearchIcon, SettingsIcon } from './Icons.tsx'
import { AssetGlyph, WalletGlyph } from './ui.tsx'
import { NAV } from './Sidebar.tsx'
import { compactMoney, shortAddress, tokenAmount } from '../lib/format.ts'
import {
  arrangeWallets,
  hiddenWallets,
  highlightRuns,
  isPaletteShortcut,
  onOpenCommandPalette,
  rank,
  shortcutLabel,
  stepForKey,
  stepIndex,
  type Searchable
} from '../lib/navigation.ts'
import '../styles/navigation.css'

type Section = 'Pages' | 'Actions' | 'Wallets' | 'Hidden wallets' | 'Send' | 'Receive'

interface Command extends Searchable {
  id: string
  section: Section
  /** A second line of detail: an address, an asset’s name. */
  detail?: string
  /** Shown at the right: a shortcut, a value. */
  hint?: string
  icon: ReactNode
  run: () => void
}

/** What a result is, shown beside it once the list is a mix of everything. */
const KIND: Record<Section, string> = {
  Pages: 'Page',
  Actions: 'Action',
  Wallets: 'Wallet',
  'Hidden wallets': 'Hidden wallet',
  Send: 'Send',
  Receive: 'Receive'
}

const KIND_WORDS: Record<string, string> = {
  browser: 'browser extension',
  frame: 'frame desktop',
  walletconnect: 'phone walletconnect',
  hardware: 'hardware usb',
  readonly: 'read-only watch'
}

const MAX_RESULTS = 60

/**
 * Cmd/Ctrl+K: jump to any page or wallet, or run an action, by typing a few
 * letters. Everything works from the keyboard; the mouse works too.
 */
export function CommandPalette(): JSX.Element | null {
  const { status, settings, page, wallets, portfolio, connectOpen, go, openConnect, refreshPortfolio, updateSettings, run } = useApp()
  const platform = status?.platform
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [sendable, setSendable] = useState<SendableAsset[]>([])
  const [receivable, setReceivable] = useState<ReceivableAsset[]>([])
  const input = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLDivElement | null>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const listId = useId()

  // Cmd/Ctrl+K toggles; the sidebar's Search button opens it too. Not over
  // the Connect sheet, which is its own modal with its own Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!isPaletteShortcut(e, platform)) return
      e.preventDefault()
      if (!connectOpen) setOpen((v) => !v)
    }
    window.addEventListener('keydown', onKey)
    const off = onOpenCommandPalette(() => !connectOpen && setOpen(true))
    return () => {
      window.removeEventListener('keydown', onKey)
      off()
    }
  }, [platform, connectOpen])

  // A shortcut that changes page (Cmd/Ctrl+1..4) closes it.
  useEffect(() => setOpen(false), [page])

  useEffect(() => {
    if (!open) return
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setQuery('')
    setActive(0)
    input.current?.focus()
    // What can be sent or received depends on the wallets connected right now.
    void run(window.goldfelty.send.assets(), null).then((a) => a && setSendable(a))
    void run(window.goldfelty.receive.assets(), null).then((a) => a && setReceivable(a))
    return () => {
      const back = returnFocus.current
      if (back && back.isConnected) back.focus()
    }
  }, [open, run])

  const commands = useMemo<Command[]>(() => {
    const currency = settings?.currency ?? 'USD'
    const hide = settings?.hideBalances ?? false
    const values = new Map<string, number>()
    for (const b of portfolio?.balances ?? []) values.set(b.walletId, (values.get(b.walletId) ?? 0) + b.value)

    const pageWords: Record<string, string[]> = {
      overview: ['home', 'portfolio', 'total', 'dashboard'],
      send: ['transfer', 'pay'],
      receive: ['deposit', 'address', 'qr code'],
      activity: ['history', 'transactions']
    }
    const out: Command[] = NAV.map((n) => {
      const Icon = n.icon
      return {
        id: `page:${n.page.name}`,
        section: 'Pages',
        title: n.label,
        keywords: pageWords[n.page.name] ?? [],
        hint: shortcutLabel(n.key, platform),
        icon: <Icon />,
        run: () => go(n.page)
      }
    })
    out.push({
      id: 'page:settings',
      section: 'Pages',
      title: 'Settings',
      keywords: ['preferences', 'options', 'theme', 'currency', 'auto-lock', 'password', 'updates', 'price alerts', 'account'],
      hint: shortcutLabel(',', platform),
      icon: <SettingsIcon />,
      run: () => go({ name: 'settings' })
    })

    out.push(
      {
        id: 'action:connect',
        section: 'Actions',
        title: 'Connect a wallet',
        keywords: ['add wallet', 'new wallet', 'metamask', 'rabby', 'phantom', 'walletconnect', 'ledger', 'trezor', 'frame', 'watch address'],
        icon: <PlusIcon />,
        run: () => openConnect(true)
      },
      {
        id: 'action:refresh',
        section: 'Actions',
        title: 'Refresh balances',
        keywords: ['reload', 'sync', 'prices', 'update balances'],
        icon: <RefreshIcon />,
        run: () => void refreshPortfolio()
      },
      {
        id: 'action:hide',
        section: 'Actions',
        title: hide ? 'Show balances' : 'Hide balances',
        keywords: ['privacy', 'mask', 'screen share', hide ? 'hide balances' : 'show balances'],
        icon: <EyeIcon off={!hide} />,
        run: () => void updateSettings({ hideBalances: !hide })
      },
      {
        id: 'action:lock',
        section: 'Actions',
        title: 'Lock Goldfelty',
        keywords: ['lock', 'sign out', 'log out', 'password'],
        hint: shortcutLabel('L', platform),
        icon: <LockIcon />,
        run: () => void run(window.goldfelty.vault.lock())
      }
    )

    const walletCommand = (w: Wallet, section: Section): Command => {
      const value = values.get(w.id) ?? 0
      const isHidden = section === 'Hidden wallets'
      return {
        id: `wallet:${w.id}`,
        section,
        title: w.label,
        detail: [w.providerName, w.address ? shortAddress(w.address) : null].filter(Boolean).join(' · '),
        keywords: [w.address, w.providerName ?? '', KIND_WORDS[w.kind] ?? '', w.family ?? '', isHidden ? 'hidden archived' : ''].filter(Boolean),
        // Hidden wallets aren’t priced; a value there would read as $0.
        hint: hide || isHidden ? undefined : compactMoney(value, currency),
        icon: <WalletGlyph name={w.providerName ?? w.label} color={w.color} size={16} />,
        run: () => go({ name: 'wallet', id: w.id })
      }
    }
    for (const group of arrangeWallets(wallets, values, 'value')) for (const w of group.wallets) out.push(walletCommand(w, 'Wallets'))
    for (const w of hiddenWallets(wallets)) out.push(walletCommand(w, 'Hidden wallets'))

    for (const a of sendable) {
      out.push({
        id: `send:${a.symbol}`,
        section: 'Send',
        title: `Send ${a.symbol}`,
        detail: a.name,
        keywords: [a.name, `send ${a.name}`, 'transfer'],
        hint: hide ? undefined : tokenAmount(a.amount, a.symbol),
        icon: <AssetGlyph symbol={a.symbol} color={a.color} size={16} />,
        run: () => go({ name: 'send', symbol: a.symbol })
      })
    }
    for (const a of receivable) {
      out.push({
        id: `receive:${a.symbol}`,
        section: 'Receive',
        title: `Receive ${a.symbol}`,
        detail: a.name,
        keywords: [a.name, `receive ${a.name}`, 'deposit', 'address'],
        icon: <AssetGlyph symbol={a.symbol} color={a.color} size={16} />,
        run: () => go({ name: 'receive', symbol: a.symbol })
      })
    }
    return out
  }, [settings, portfolio, wallets, sendable, receivable, platform, go, openConnect, refreshPortfolio, updateSettings, run])

  const searching = query.trim().length > 0
  const results = useMemo(() => {
    // With nothing typed, show the short list: pages, actions and wallets.
    // Per-asset Send and Receive entries appear once you search.
    if (!searching) return rank(commands.filter((c) => c.section !== 'Send' && c.section !== 'Receive'), '')
    return rank(commands, query).slice(0, MAX_RESULTS)
  }, [commands, query, searching])

  const current = Math.min(active, results.length - 1)
  const optionId = (i: number): string => `${listId}-opt-${i}`

  useEffect(() => {
    if (!open || current < 0) return
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, current])

  if (!open) return null

  const choose = (i: number): void => {
    const picked = results[i]?.item
    if (!picked) return
    setOpen(false)
    picked.run()
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    // Keys stop here, so a sheet underneath doesn't also act on Escape.
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      choose(current)
      return
    }
    if (e.key === 'Tab') {
      // Focus stays in the palette; Tab and Shift+Tab move like Down and Up.
      e.preventDefault()
      setActive(stepIndex(current, results.length, e.shiftKey ? 'prev' : 'next'))
      return
    }
    const step = stepForKey(e, { emacs: true })
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    setActive(stepIndex(current, results.length, step))
  }

  let lastSection: Section | null = null
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search Goldfelty">
        <div className="palette-search">
          <SearchIcon size={15} />
          <input
            ref={input}
            className="palette-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current >= 0 ? optionId(current) : undefined}
            placeholder="Search pages, wallets and actions"
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
          />
          <kbd className="palette-esc">esc</kbd>
        </div>
        <div className="palette-list" id={listId} role="listbox" aria-label="Results" ref={list} onMouseDown={(e) => e.preventDefault()}>
          {results.length === 0 ? (
            <div className="palette-empty">
              Nothing matches “{query.trim()}”. Try a page, a wallet’s name or address, or an asset such as ETH.
            </div>
          ) : null}
          {results.map((r, i) => {
            const c = r.item
            const heading = !searching && c.section !== lastSection ? c.section : null
            lastSection = c.section
            return (
              <div key={c.id} role="presentation">
                {heading ? (
                  <div className="palette-section" role="presentation">
                    {heading}
                  </div>
                ) : null}
                <div
                  id={optionId(i)}
                  data-index={i}
                  role="option"
                  aria-selected={i === current}
                  className={`palette-item${i === current ? ' active' : ''}`}
                  onMouseMove={() => i !== current && setActive(i)}
                  onClick={() => choose(i)}
                >
                  <span className="palette-icon">{c.icon}</span>
                  <span className="palette-text">
                    <span className="palette-title">
                      {highlightRuns(c.title, r.indices).map((run, k) => (run.hit ? <mark key={k}>{run.text}</mark> : <span key={k}>{run.text}</span>))}
                    </span>
                    {c.detail ? <span className="palette-detail">{c.detail}</span> : null}
                  </span>
                  {searching ? <span className="palette-kind">{KIND[c.section]}</span> : null}
                  {c.hint ? <span className="palette-hint">{c.hint}</span> : null}
                </div>
              </div>
            )
          })}
        </div>
        <div className="palette-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>↵</kbd> to open
          </span>
          <span>
            <kbd>esc</kbd> to close
          </span>
        </div>
      </div>
    </div>
  )
}

function EyeIcon({ off }: { off: boolean }): JSX.Element {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
      {off ? <path d="M2.5 13.5l11-11" /> : null}
    </svg>
  )
}
