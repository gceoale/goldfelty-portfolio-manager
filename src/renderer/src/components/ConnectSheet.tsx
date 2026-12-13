import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import QRCode from 'qrcode'
import { FRAME_ID, TRACK_ONLY_WALLETS, providerIdFor } from '@shared/walletRegistry.ts'
import type { BridgeStatus, ConnectStage, DetectedWallet, PendingConnection, Wallet } from '@shared/types.ts'
import { useApp } from '../state/app.tsx'
import { Button, Field, Notice, Sheet, Spinner, TextInput, WalletGlyph } from './ui.tsx'
import { CheckIcon, CopyIcon, ExternalIcon, SearchIcon, WarningIcon } from './Icons.tsx'
import {
  adviceFor,
  formatRemaining,
  hardwareStepFor,
  hardwareSteps,
  pinPosition,
  pinPositionLabel,
  searchEntries,
  type ConnectAction,
  type ConnectKind,
  type SearchEntry
} from './connectHelp.ts'
import '../styles/connect.css'

const api = window.goldfelty

const FRAME_HOMEPAGE = 'https://frame.sh'

/** What a browser-extension attempt was for, so it can be tried again. */
interface BrowserTarget {
  providerId: string
  name: string
  homepage: string | null
}

type Busy =
  | { kind: 'browser'; target: BrowserTarget; stage: ConnectStage | null; since: number }
  | { kind: 'frame'; stage: ConnectStage | null; since: number }
  | { kind: 'phone'; pending: PendingConnection; qr: string; failed: string | null }
  | { kind: 'hardware'; device: 'ledger' | 'trezor' }
  | null

type ConnectError = { via: 'browser'; target: BrowserTarget; message: string; code?: string } | { via: 'frame'; message: string; code?: string }

/** A row in the sheet: something to connect, and how. */
interface Entry extends SearchEntry {
  key: string
  color: string
  icon?: string | null
  note?: string
  /** The note shown in search results, where the section heading isn't. */
  resultNote: string
  run: () => void
}

/** A Trezor PIN request is on screen. The sheets below it ignore Escape until it’s answered. */
let pinOpen = false

/** Re-renders every second while `active`, for countdowns and elapsed times. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

/** Move focus between the sheet's pickable rows with the arrow keys, Home and End. */
function moveFocus(container: HTMLElement | null, e: ReactKeyboardEvent, search: HTMLInputElement | null): void {
  if (!container || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const rows = [...container.querySelectorAll<HTMLButtonElement>('button.pick-row:not(:disabled)')]
  if (!rows.length) return
  const at = rows.indexOf(document.activeElement as HTMLButtonElement)
  let next: HTMLElement | null = null
  if (e.key === 'Home') next = rows[0]
  else if (e.key === 'End') next = rows[rows.length - 1]
  else if (e.key === 'ArrowDown') next = at < 0 ? rows[0] : rows[Math.min(rows.length - 1, at + 1)]
  else if (e.key === 'ArrowUp') next = at <= 0 ? search : rows[at - 1]
  if (!next) return
  e.preventDefault()
  next.focus()
  next.scrollIntoView?.({ block: 'nearest' })
}

/**
 * Connect a wallet the user already has. Several ways in, no wallet created:
 * a browser extension through Goldfelty's own local connector, a Ledger or
 * Trezor over USB, the Frame desktop app over its local socket, a phone over
 * WalletConnect, or, for wallets that allow none of these, an address to
 * track read-only.
 */
export function ConnectSheet({ onDone }: { onDone?: (wallets: Wallet[]) => void }): JSX.Element {
  const { registry, openConnect, notify, run } = useApp()
  const [query, setQuery] = useState('')
  const [bridge, setBridge] = useState<BridgeStatus | null>(null)
  const [frameUp, setFrameUp] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<ConnectError | null>(null)
  const [copied, setCopied] = useState<'bridge' | 'phone' | null>(null)
  const [track, setTrack] = useState<{ providerId: string | null; name: string; why: string | null } | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  // Each browser or Frame attempt gets a number; a failure from one the user stopped waiting for is dropped.
  const attempt = useRef(0)
  const busyRef = useRef<Busy>(null)
  busyRef.current = busy
  // When earlier phone codes expire, so their expiry isn't taken for the current code failing.
  const oldPairings = useRef<number[]>([])
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  // Stable, so the sheet doesn't take focus back from the search box each time the bridge is polled.
  const close = useCallback((): void => openConnect(false), [openConnect])

  const added = useCallback(
    (wallets: Wallet[], name: string): void => {
      notify({ tone: 'good', title: `${name} connected`, body: `${wallets.length} account${wallets.length === 1 ? '' : 's'} added.` })
      onDoneRef.current?.(wallets)
      close()
    },
    [notify, close]
  )

  useEffect(() => {
    let live = true
    const poll = async (): Promise<void> => {
      const b = await api.connections.bridge()
      if (live && b.ok) setBridge(b.data)
    }
    void poll()
    void api.connections.detectFrame().then((r) => live && r.ok && setFrameUp(r.data))
    const timer = setInterval(() => void poll(), 1500)
    const offProgress = api.events.onConnectProgress((stage) =>
      setBusy((b) => (b && (b.kind === 'browser' || b.kind === 'frame') ? { ...b, stage, since: Date.now() } : b))
    )
    const offApproved = api.events.onConnectionApproved(({ connection, wallets }) => added(wallets, connection.name))
    // Only phone (WalletConnect) pairings report failures this way. One the
    // user has moved on from, or an earlier code running out, isn't news.
    const offFailed = api.events.onConnectionFailed((message) => {
      const now = Date.now()
      if (oldPairings.current.some((t) => Math.abs(now - t) < 15_000)) return
      const b = busyRef.current
      if (b?.kind === 'phone') setBusy({ ...b, failed: message })
    })
    return () => {
      live = false
      clearInterval(timer)
      offProgress()
      offApproved()
      offFailed()
    }
  }, [added])

  const view = track ? 'track' : busy?.kind === 'hardware' ? 'hardware' : busy?.kind === 'phone' ? 'phone' : 'list'
  // The sheet focuses itself when it opens; the search box should have it instead.
  useEffect(() => {
    if (view === 'list') searchRef.current?.focus()
  }, [view])

  // A wallet that does several chains announces once per chain; list it once.
  const detected = useMemo(() => {
    const byId = new Map<string, { d: DetectedWallet; families: Set<string> }>()
    for (const d of bridge?.detected ?? []) {
      const entry = byId.get(d.providerId)
      if (entry) {
        entry.families.add(d.family)
        if (!entry.d.icon && d.icon) entry.d = { ...entry.d, icon: d.icon }
      } else {
        byId.set(d.providerId, { d, families: new Set([d.family]) })
      }
    }
    return [...byId.values()]
  }, [bridge])

  const copyLink = async (): Promise<void> => {
    if (await run(api.connections.copyBridgeLink(), 'Couldn’t make a link')) {
      setCopied('bridge')
      setTimeout(() => setCopied((c) => (c === 'bridge' ? null : c)), 2000)
    }
  }

  const connectBrowser = async (target: BrowserTarget): Promise<void> => {
    const id = ++attempt.current
    setError(null)
    setBusy({ kind: 'browser', target, stage: null, since: Date.now() })
    const result = await api.connections.connectBrowser(target.providerId)
    // A success counts even if the user stopped waiting: the accounts really were added.
    if (result.ok) return added(result.data.wallets, result.data.connection.name)
    if (id !== attempt.current) return
    setBusy(null)
    setError({ via: 'browser', target, message: result.error, code: result.code })
  }

  const connectFrame = async (): Promise<void> => {
    const id = ++attempt.current
    setError(null)
    setBusy({ kind: 'frame', stage: null, since: Date.now() })
    const result = await api.connections.connectFrame()
    if (result.ok) return added(result.data.wallets, 'Frame')
    if (id !== attempt.current) return
    setBusy(null)
    setError({ via: 'frame', message: result.error, code: result.code })
    if (result.code === 'FRAME_UNAVAILABLE') setFrameUp(false)
  }

  const stopWaiting = (): void => {
    attempt.current++
    setBusy(null)
  }

  const connectPhone = async (): Promise<void> => {
    setError(null)
    const previous = busyRef.current
    const pending = await run(api.connections.connectWalletConnect(), 'Couldn’t start a phone connection')
    if (!pending) return
    if (previous?.kind === 'phone') oldPairings.current.push(previous.pending.expiresAt)
    const qr = await QRCode.toDataURL(pending.uri, { margin: 1, width: 220, errorCorrectionLevel: 'M' })
    setBusy({ kind: 'phone', pending, qr, failed: null })
  }

  const copyPhoneLink = async (uri: string): Promise<void> => {
    const r = await api.app.copy(uri)
    if (r.ok) {
      setCopied('phone')
      setTimeout(() => setCopied((c) => (c === 'phone' ? null : c)), 2000)
    } else {
      notify({ tone: 'bad', title: 'Couldn’t copy the link', body: 'Scan the code instead.' })
    }
  }

  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = []
    const detectedIds = new Set(detected.map(({ d }) => d.providerId))
    const byId = new Map(registry.map((w) => [w.id, w]))
    for (const { d, families } of detected) {
      const id = providerIdFor(d.rdns, d.name)
      const known = byId.get(id)
      const chains = familyNames([...families])
      list.push({
        key: `found:${d.providerId}`,
        name: d.name,
        kind: 'browser',
        aliases: known?.aliases,
        families: [...families],
        keywords: ['browser', 'extension'],
        detected: true,
        color: known?.color ?? '#8e8e93',
        icon: d.icon,
        // The end-to-end test finds these rows by this wording.
        note: `Found in your browser · ${chains}`,
        resultNote: `Found in your browser · ${chains}`,
        run: () => void connectBrowser({ providerId: id, name: d.name, homepage: known?.homepage ?? null })
      })
    }
    for (const w of registry) {
      if (w.id === FRAME_ID || detectedIds.has(w.id)) continue
      const families = w.families ?? ['evm']
      const chains = familyNames(families)
      list.push({
        key: w.id,
        name: w.name,
        kind: 'browser',
        aliases: w.aliases,
        families,
        keywords: ['browser', 'extension'],
        color: w.color,
        note: families.some((f) => f !== 'evm') ? chains : undefined,
        resultNote: `Browser extension · ${chains}`,
        run: () => void connectBrowser({ providerId: w.id, name: w.name, homepage: w.homepage })
      })
    }
    const hardware: Array<[ConnectKind, string, string, string, 'ledger' | 'trezor']> = [
      ['hardware', 'Ledger', '#1d1d1f', 'Nano S Plus, Nano X, Stax, Flex', 'ledger'],
      ['hardware', 'Trezor', '#0f6148', 'Model One, Model T, Safe 3, Safe 5', 'trezor']
    ]
    for (const [kind, name, color, models, device] of hardware) {
      list.push({
        key: device,
        name,
        kind,
        aliases: models.split(', ').map((m) => `${name} ${m}`),
        families: ['evm'],
        keywords: ['hardware', 'usb', 'cold', 'device'],
        color,
        note: models,
        resultNote: `Hardware wallet over USB · ${models}`,
        run: () => {
          setError(null)
          setBusy({ kind: 'hardware', device })
        }
      })
    }
    const frameNote = frameUp === null ? 'Checking…' : frameUp ? 'Running' : 'Not running. Open Frame first.'
    list.push({
      key: 'frame',
      name: 'Frame',
      kind: 'frame',
      aliases: ['gridplus', 'lattice', 'gridplus lattice'],
      families: ['evm'],
      keywords: ['desktop', 'computer', 'app'],
      color: '#16a085',
      note: frameNote,
      resultNote: `Desktop app · ${frameNote}`,
      run: () => void connectFrame()
    })
    list.push({
      key: 'phone',
      name: 'Phone wallet',
      kind: 'phone',
      aliases: ['walletconnect', 'wallet connect', 'mobile wallet'],
      families: ['evm'],
      keywords: ['phone', 'mobile', 'qr', 'scan', 'ios', 'android', 'iphone'],
      color: '#3b99fc',
      note: 'Scan a code with any WalletConnect wallet',
      resultNote: 'On your phone · Scan a code with any WalletConnect wallet',
      run: () => void connectPhone()
    })
    for (const w of TRACK_ONLY_WALLETS) {
      list.push({
        key: `track:${w.id}`,
        name: w.name,
        kind: 'track',
        keywords: ['track', 'watch', 'read only', 'address', 'desktop', 'phone'],
        color: w.color,
        note: `Desktop and phone apps: track the balance, send from ${w.name}`,
        resultNote: `Track only · Send from ${w.name} itself`,
        run: () => setTrack({ providerId: w.id, name: w.name, why: w.why })
      })
    }
    list.push({
      key: 'track:any',
      name: 'Another wallet',
      kind: 'track',
      aliases: ['track an address', 'watch an address', 'read only'],
      keywords: ['track', 'watch', 'address', 'other', 'view'],
      color: '#8e8e93',
      note: 'Track any address, read-only',
      resultNote: 'Track any address, read-only',
      run: () => setTrack({ providerId: null, name: 'Another wallet', why: null })
    })
    return list
    // connectBrowser, connectFrame and connectPhone only use refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detected, registry, frameUp])

  const results = useMemo(() => (query.trim() ? searchEntries(query, entries) : null), [query, entries])

  if (track) {
    return (
      <TrackForm
        target={track}
        onBack={() => setTrack(null)}
        onClose={close}
        onDone={(w) => {
          notify({ tone: 'good', title: `Tracking ${w.label}`, body: 'Its balances now count in your portfolio. Send from it in the wallet itself.' })
          onDoneRef.current?.([w])
          close()
        }}
      />
    )
  }

  if (busy?.kind === 'hardware') {
    return <HardwareSheet device={busy.device} onBack={() => setBusy(null)} onDone={added} />
  }

  if (busy?.kind === 'phone') {
    return (
      <PhoneSheet
        busy={busy}
        copied={copied === 'phone'}
        onCopy={() => void copyPhoneLink(busy.pending.uri)}
        onRenew={() => void connectPhone()}
        onBack={() => {
          // Its code still runs out later; that isn't a failure worth showing.
          oldPairings.current.push(busy.pending.expiresAt)
          setBusy(null)
        }}
        onClose={close}
      />
    )
  }

  const disabled = !!busy
  const row = (e: Entry, inResults: boolean): JSX.Element => (
    <PickRow key={e.key} name={e.name} color={e.color} icon={e.icon} note={inResults ? e.resultNote : e.note} disabled={disabled} onClick={e.run} />
  )
  const section = (kind: ConnectKind): Entry[] => entries.filter((e) => e.kind === kind)
  const found = entries.filter((e) => e.detected)
  const browser = section('browser').filter((e) => !e.detected)

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape' && query) {
      // Clear the search first; a second Escape closes the sheet.
      e.preventDefault()
      e.stopPropagation()
      setQuery('')
    } else if (e.key === 'Enter' && results?.length && !disabled) {
      e.preventDefault()
      results[0].run()
    } else if (e.key === 'ArrowDown') {
      moveFocus(listRef.current, e, searchRef.current)
    }
  }

  return (
    <Sheet
      title="Connect a wallet"
      onClose={close}
      wide
      footer={
        <span className="muted small">Goldfelty never sees your keys. Your wallet asks you to approve every transfer and signature.</span>
      }
    >
      {busy?.kind === 'browser' || busy?.kind === 'frame' ? (
        <ConnectProgress busy={busy} pages={bridge?.pages ?? 0} copied={copied === 'bridge'} onCopyLink={() => void copyLink()} onStop={stopWaiting} />
      ) : null}

      {error ? (
        <ErrorPanel
          error={error}
          copied={copied === 'bridge'}
          onAction={(action) => {
            if (action === 'retry') {
              if (error.via === 'browser') void connectBrowser(error.target)
              else if (error.via === 'frame') void connectFrame()
            } else if (action === 'install' && error.via === 'browser' && error.target.homepage) {
              void api.app.openExternal(error.target.homepage)
            } else if (action === 'get-frame') {
              void api.app.openExternal(FRAME_HOMEPAGE)
            } else if (action === 'copy-link') {
              void copyLink()
            }
          }}
          onDismiss={() => setError(null)}
        />
      ) : null}

      <div className="search cx-search">
        <SearchIcon />
        {/* A plain input: TextInput doesn't pass a ref through, and the sheet needs to focus this. */}
        <input
          ref={searchRef}
          className="input"
          type="search"
          spellCheck={false}
          autoComplete="off"
          placeholder="Search wallets, or a chain like Solana"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKey}
          aria-label="Search wallets"
          aria-describedby="cx-search-help"
        />
        <span id="cx-search-help" className="cx-sr">
          Press Enter to connect the first result, or the down arrow to move through the list.
        </span>
      </div>

      <div ref={listRef} onKeyDown={(e) => moveFocus(listRef.current, e, searchRef.current)}>
        {results ? (
          results.length ? (
            <>
              <h3 className="list-title" aria-live="polite">
                {results.length} {results.length === 1 ? 'match' : 'matches'}
              </h3>
              <ul className="pick-list cx-results">{results.map((e) => row(e, true))}</ul>
              <p className="muted small">Press Enter to connect the first one.</p>
            </>
          ) : (
            <div className="cx-empty" aria-live="polite">
              <p>
                <strong>No wallet matches “{query.trim()}”.</strong>
              </p>
              <p className="muted small">
                An extension that isn’t listed can still connect if it works with Ethereum sites: open the connector in your browser (or copy a
                one-time link into the browser that has it), and it shows up here. Many phone wallets connect by scanning a code.
              </p>
              <div className="cx-actions">
                <Button small onClick={() => void run(api.connections.openBridge(), 'Couldn’t open the connector')}>
                  <ExternalIcon size={12} /> Open the connector
                </Button>
                <Button small onClick={() => void copyLink()}>
                  {copied === 'bridge' ? <CheckIcon size={12} /> : <CopyIcon size={12} />} {copied === 'bridge' ? 'Copied' : 'Copy a one-time link'}
                </Button>
                <Button small onClick={() => void connectPhone()} disabled={disabled}>
                  Use a phone wallet
                </Button>
                <Button small onClick={() => setTrack({ providerId: null, name: 'Another wallet', why: null })}>
                  Track an address
                </Button>
              </div>
            </div>
          )
        ) : (
          <div className="connect-columns">
            <div>
              {found.length ? (
                <>
                  <h3 className="list-title">In your browser now</h3>
                  <ul className="pick-list cx-found">{found.map((e) => row(e, false))}</ul>
                </>
              ) : null}
              <h3 className="list-title">{found.length ? 'Other browser extensions' : 'Browser extensions'}</h3>
              {found.length ? null : (
                <p className="muted small cx-lead">
                  Pick your wallet. Goldfelty reaches it through a small connector page in your browser, kept out of the way.
                </p>
              )}
              <ul className="pick-list">{browser.map((e) => row(e, false))}</ul>
              <div className="list-foot">
                <span className="muted small">Wallet in another browser?</span>
                <Button small onClick={() => void copyLink()}>
                  {copied === 'bridge' ? <CheckIcon size={12} /> : <CopyIcon size={12} />} {copied === 'bridge' ? 'Copied' : 'Copy a one-time link'}
                </Button>
              </div>
            </div>

            <div>
              <h3 className="list-title">Hardware wallet, over USB</h3>
              <ul className="pick-list">{section('hardware').map((e) => row(e, false))}</ul>

              <h3 className="list-title">On this computer</h3>
              <ul className="pick-list">{section('frame').map((e) => row(e, false))}</ul>
              <p className="muted small">Frame also connects GridPlus Lattice.</p>

              <h3 className="list-title">On your phone</h3>
              <ul className="pick-list">{section('phone').map((e) => row(e, false))}</ul>

              <h3 className="list-title">Can’t connect</h3>
              <ul className="pick-list">{section('track').map((e) => row(e, false))}</ul>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  )
}

/** Where a browser or Frame connection has got to, step by step, with help if it stalls. */
function ConnectProgress({
  busy,
  pages,
  copied,
  onCopyLink,
  onStop
}: {
  busy: Extract<NonNullable<Busy>, { kind: 'browser' | 'frame' }>
  pages: number
  copied: boolean
  onCopyLink: () => void
  onStop: () => void
}): JSX.Element {
  const now = useNow(true)
  const waited = Math.max(0, now - busy.since)
  const stage = busy.stage
  const name = busy.kind === 'browser' ? busy.target.name : 'Frame'
  const approveIn = stage?.stage === 'approve-in-wallet' ? stage.wallet : name

  const steps =
    busy.kind === 'browser'
      ? [`Open the Goldfelty connector in your browser`, `Find ${name} there`, `Approve the connection in ${approveIn}`]
      : ['Reach Frame on this computer', 'Approve the connection in Frame']
  const at =
    busy.kind === 'browser'
      ? stage?.stage === 'approve-in-wallet'
        ? 2
        : stage?.stage === 'waiting-for-tab'
          ? 1
          : 0
      : stage?.stage === 'approve-in-wallet'
        ? 1
        : 0

  let hint: JSX.Element | null = null
  if (busy.kind === 'browser' && at < 2 && waited > 8_000) {
    hint = (
      <div className="cx-hint">
        <span>
          {pages > 0
            ? `Still looking for ${name}. If it’s installed in a different browser, open a one-time link there.`
            : 'Nothing opened? Copy a one-time link and paste it into the browser that has your wallet.'}
        </span>
        <Button small onClick={onCopyLink}>
          {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />} {copied ? 'Copied' : 'Copy link'}
        </Button>
      </div>
    )
  } else if (at === steps.length - 1 && waited > 12_000) {
    hint = (
      <div className="cx-hint">
        <span>
          {busy.kind === 'browser'
            ? `No pop-up? Click ${name}’s icon in your browser’s toolbar. The request may be waiting there, or behind another window.`
            : 'The request waits in Frame’s window. Open Frame to approve it.'}
        </span>
      </div>
    )
  }

  return (
    <section className="cx-progress" role="status" aria-live="polite" aria-label={`Connecting ${name}`}>
      <div className="cx-progress-head">
        <strong>Connecting {name}</strong>
        <Button small onClick={onStop}>
          Stop waiting
        </Button>
      </div>
      <ol className="cx-steps">
        {steps.map((label, i) => (
          <li key={i} className={i < at ? 'done' : i === at ? 'now' : 'todo'}>
            <span className="cx-step-mark" aria-hidden="true">
              {i < at ? <CheckIcon size={11} /> : i === at ? <Spinner /> : i + 1}
            </span>
            <span>
              {label}
              {i === at && waited > 3_000 ? (
                <span className="cx-elapsed" aria-hidden="true">
                  {' '}
                  · {Math.floor(waited / 1000)}s
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {hint}
    </section>
  )
}

/** A failed connection: what went wrong, what to do, and buttons to do it. */
function ErrorPanel({
  error,
  copied,
  onAction,
  onDismiss
}: {
  error: ConnectError
  copied: boolean
  onAction: (action: ConnectAction) => void
  onDismiss: () => void
}): JSX.Element {
  const advice = adviceFor(error.via, error.code, error.message, error.via === 'browser' && !!error.target.homepage)
  const name = error.via === 'browser' ? error.target.name : 'Frame'
  const label: Record<ConnectAction, JSX.Element> = {
    retry: <>Try again</>,
    install: (
      <>
        <ExternalIcon size={12} /> Get {name}
      </>
    ),
    'get-frame': (
      <>
        <ExternalIcon size={12} /> Get Frame
      </>
    ),
    'copy-link': (
      <>
        {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />} {copied ? 'Copied' : 'Copy a one-time link'}
      </>
    )
  }
  return (
    <div className="notice notice-warn cx-error" role="alert">
      <div className="cx-error-text">
        <WarningIcon size={14} />
        <div>
          <div>{error.message}</div>
          {advice.next ? <div className="cx-next">{advice.next}</div> : null}
        </div>
      </div>
      <div className="cx-actions">
        {advice.actions.map((a, i) => (
          <Button key={a} small variant={i === 0 ? 'primary' : 'default'} onClick={() => onAction(a)}>
            {label[a]}
          </Button>
        ))}
        <Button small variant="plain" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  )
}

/** The WalletConnect pairing code, with a countdown, a copyable link and a way to get a fresh one. */
function PhoneSheet({
  busy,
  copied,
  onCopy,
  onRenew,
  onBack,
  onClose
}: {
  busy: Extract<NonNullable<Busy>, { kind: 'phone' }>
  copied: boolean
  onCopy: () => void
  onRenew: () => void
  onBack: () => void
  onClose: () => void
}): JSX.Element {
  const now = useNow(true)
  const left = busy.pending.expiresAt - now
  const expired = left <= 0
  const stale = expired || !!busy.failed
  return (
    <Sheet
      title="Connect a phone wallet"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onBack}>Back</Button>
          {stale ? (
            <Button variant="primary" onClick={onRenew}>
              Make a new code
            </Button>
          ) : null}
        </>
      }
    >
      <div className="phone-connect">
        <div className={`cx-qr${stale ? ' cx-qr-stale' : ''}`}>
          <img src={busy.qr} width={220} height={220} alt="WalletConnect pairing code" />
          {stale ? <span className="cx-qr-cover">{expired ? 'Code expired' : 'Code no longer works'}</span> : null}
        </div>
        <div className="cx-qr-meta">
          {stale ? (
            <span className="muted small">{busy.failed ?? 'This code has expired.'}</span>
          ) : (
            <span className="muted small" aria-live="off">
              Code works for {formatRemaining(left)}
            </span>
          )}
          <Button small onClick={onCopy} disabled={stale}>
            {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />} {copied ? 'Copied' : 'Copy link'}
          </Button>
        </div>
        <ol className="steps">
          <li>Open your wallet app on your phone.</li>
          <li>Find its scanner (often under WalletConnect).</li>
          <li>Scan this code and approve the connection.</li>
        </ol>
        <p className="muted small">
          This one way in uses the WalletConnect relay, because a phone can’t reach this computer directly. Everything is still approved on
          your phone. A wallet on this computer that takes WalletConnect links can use the copied link instead.
        </p>
        {stale ? null : (
          <div className="waiting" role="status">
            <Spinner /> Waiting for your phone…
          </div>
        )}
      </div>
    </Sheet>
  )
}

/**
 * Connect a Ledger or Trezor directly. Reads a few addresses from the device,
 * lets the user pick, and remembers each one's path for signing later.
 */
function HardwareSheet({
  device,
  onBack,
  onDone
}: {
  device: 'ledger' | 'trezor'
  onBack: () => void
  onDone: (wallets: Wallet[], name: string) => void
}): JSX.Element {
  const name = device === 'ledger' ? 'Ledger' : 'Trezor'
  const [accounts, setAccounts] = useState<Array<{ address: string; path: string; label?: string }>>([])
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState<'find' | 'more' | 'add' | null>(null)
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const steps = hardwareSteps(device)
  const failedStep = error ? hardwareStepFor(device, error.code, error.message) : null
  const backRef = useRef(onBack)
  backRef.current = onBack
  // Stable, and ignores Escape meant for the PIN keypad on top of it.
  const back = useCallback((): void => {
    if (!pinOpen) backRef.current()
  }, [])

  const load = async (): Promise<void> => {
    setLoading(accounts.length ? 'more' : 'find')
    setError(null)
    const r = await api.hardware.accounts(device, accounts.length)
    setLoading(null)
    if (!r.ok) return setError({ message: r.error, code: r.code })
    setAccounts((a) => [...a, ...r.data])
    if (accounts.length === 0 && r.data[0]) setChosen(new Set([r.data[0].address]))
  }

  const connect = async (): Promise<void> => {
    setLoading('add')
    setError(null)
    const r = await api.hardware.connect(
      device,
      accounts.filter((a) => chosen.has(a.address))
    )
    setLoading(null)
    if (!r.ok) return setError({ message: r.error, code: r.code })
    onDone(r.data.wallets, name)
  }

  return (
    <Sheet title={`Connect a ${name}`} onClose={back}>
      {accounts.length === 0 ? (
        <div className="hardware-steps">
          <ol className="cx-checklist">
            {steps.map((s, i) => (
              <li key={i} className={failedStep === i ? 'attention' : undefined}>
                <span className="cx-step-mark" aria-hidden="true">
                  {failedStep === i ? '!' : i + 1}
                </span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <p className="muted small">
            Goldfelty reads your addresses from the {name} and asks it to sign each transfer, which you confirm on its screen. Your keys never
            leave it.
          </p>
          {loading === 'find' ? (
            <div className="waiting" role="status">
              <Spinner /> Reading accounts from your {name}…{device === 'trezor' ? ' If it asks, confirm on the Trezor.' : ''}
            </div>
          ) : null}
          {error ? (
            <div className="notice notice-warn cx-error" role="alert">
              <div className="cx-error-text">
                <WarningIcon size={14} />
                <div>
                  <div>{error.message}</div>
                  {failedStep !== null ? <div className="cx-next">Check step {failedStep + 1} above, then try again.</div> : null}
                </div>
              </div>
            </div>
          ) : null}
          <div className="sheet-actions">
            <Button onClick={onBack}>Back</Button>
            <Button variant="primary" busy={loading === 'find'} onClick={() => void load()}>
              {error ? 'Try again' : 'Find my accounts'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="hardware-steps">
          <p className="muted small">Choose the accounts to add. They work on Ethereum and all its networks.</p>
          <ul className="pick-list">
            {accounts.map((a, i) => (
              <li key={a.address}>
                <label className="pick-row" title={`Path m/${a.path}`}>
                  <input
                    type="checkbox"
                    checked={chosen.has(a.address)}
                    onChange={(e) =>
                      setChosen((c) => {
                        const next = new Set(c)
                        if (e.target.checked) next.add(a.address)
                        else next.delete(a.address)
                        return next
                      })
                    }
                  />
                  <span className="pick-text">
                    <span>{a.label ?? `Account ${i + 1}`}</span>
                    <span className="muted small mono">{a.address}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {error ? (
            <Notice tone="warn">
              {error.message}
              {failedStep !== null ? ` ${steps[failedStep]}` : ''}
            </Notice>
          ) : null}
          <div className="sheet-actions">
            <Button onClick={onBack}>Back</Button>
            <Button busy={loading === 'more'} disabled={!!loading} onClick={() => void load()}>
              Show 5 more
            </Button>
            <Button variant="primary" disabled={chosen.size === 0 || !!loading} busy={loading === 'add'} onClick={() => void connect()}>
              Add {chosen.size} account{chosen.size === 1 ? '' : 's'}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  )
}

/**
 * A Trezor One's PIN, entered by position: the device shows the digits
 * scrambled, and the user presses the matching spots here. The keypad is
 * laid out like a phone's numpad turned over (7 8 9 on top), as Trezor's is.
 * The number keys work too, by position, like Trezor's own keypad.
 */
export function TrezorPin(): JSX.Element | null {
  const [request, setRequest] = useState<string | null>(null)
  const [pin, setPin] = useState('')
  useEffect(() => api.events.onHardwarePin((id) => (setRequest(id), setPin(''))), [])
  useEffect(() => {
    pinOpen = !!request
    return () => {
      pinOpen = false
    }
  }, [request])

  const press = useCallback((n: number): void => setPin((p) => (p.length < 50 ? p + n : p)), [])
  const answer = useCallback(
    (value: string | null): void => {
      if (!request) return
      void api.hardware.answerPin(request, value)
      setRequest(null)
      setPin('')
    },
    [request]
  )
  const cancel = useCallback(() => answer(null), [answer])

  useEffect(() => {
    if (!request) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const n = pinPosition(e.key)
      if (n !== null) {
        e.preventDefault()
        press(n)
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        setPin((p) => p.slice(0, -1))
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        // On a focused button, Enter presses that button instead.
        e.preventDefault()
        if (pin) answer(pin)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [request, pin, press, answer])

  if (!request) return null
  return (
    <Sheet title="Enter your Trezor PIN" onClose={cancel}>
      <p className="muted small">
        Your Trezor shows the digits in a scrambled order. Press the spots here that match your PIN on its screen. The number keys work too: each
        one presses the spot in the same place on a numeric keypad.
      </p>
      <div className="pin-dots" role="status" aria-label={`${pin.length} ${pin.length === 1 ? 'position' : 'positions'} entered`}>
        {pin.replace(/./g, '•') || ' '}
      </div>
      <div className="pin-pad">
        {[7, 8, 9, 4, 5, 6, 1, 2, 3].map((n) => (
          <button key={n} type="button" aria-label={pinPositionLabel(n)} onClick={() => press(n)}>
            •
          </button>
        ))}
      </div>
      <div className="sheet-actions">
        <Button onClick={() => setPin((p) => p.slice(0, -1))} disabled={!pin}>
          Delete
        </Button>
        <Button variant="primary" disabled={!pin} onClick={() => answer(pin)}>
          Unlock
        </Button>
      </div>
    </Sheet>
  )
}

/** Track an address from a wallet that can't connect. Read-only by design. */
function TrackForm({
  target,
  onBack,
  onClose,
  onDone
}: {
  target: { providerId: string | null; name: string; why: string | null }
  onBack: () => void
  onClose: () => void
  onDone: (wallet: Wallet) => void
}): JSX.Element {
  const [address, setAddress] = useState('')
  const [label, setLabel] = useState(target.providerId ? target.name : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const addressRef = useRef<HTMLInputElement | null>(null)
  const app = target.providerId ? target.name : 'the wallet'

  // The sheet focuses itself when it opens; the address field should have it.
  useEffect(() => addressRef.current?.focus(), [])

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const r = await api.wallets.track({ address, label, providerId: target.providerId })
    setBusy(false)
    if (r.ok) onDone(r.data)
    else setError(r.error)
  }

  return (
    <Sheet
      title={target.providerId ? `Track ${target.name}` : 'Track an address'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onBack}>Back</Button>
          <Button variant="primary" busy={busy} disabled={!address.trim()} onClick={() => void submit()}>
            Track
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (address.trim() && !busy) void submit()
        }}
      >
        {target.why ? <Notice>{target.why}</Notice> : null}
        <p className="muted">
          Goldfelty will show this address’s balances in your portfolio. It can’t send from it, and it won’t offer it as a place to receive:
          do both in {app}.
        </p>
        {target.providerId === 'exodus-desktop' ? (
          <p className="muted small">In Exodus, open Ethereum (or any network you use), choose Receive, and copy the address. One address covers every network Goldfelty tracks.</p>
        ) : null}
        <Field label="Address" htmlFor="track-address" error={error}>
          <input
            ref={addressRef}
            id="track-address"
            className="input mono"
            spellCheck={false}
            autoComplete="off"
            placeholder="0x…, name.eth, bc1…, T…, r… or a Solana address"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value.trim())
              setError(null)
            }}
          />
        </Field>
        <Field label="Name" htmlFor="track-label">
          <TextInput id="track-label" maxLength={48} value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        {/* Lets Enter in either field submit. */}
        <button type="submit" hidden />
      </form>
    </Sheet>
  )
}

const FAMILY_NAMES: Record<string, string> = { evm: 'Ethereum', utxo: 'Bitcoin', solana: 'Solana', tron: 'Tron', xrp: 'XRP' }
const FAMILY_ORDER = ['evm', 'utxo', 'solana', 'tron', 'xrp']

function familyNames(families: string[]): string {
  return [...families].sort((a, b) => FAMILY_ORDER.indexOf(a) - FAMILY_ORDER.indexOf(b)).map((f) => FAMILY_NAMES[f] ?? f).join(', ')
}

function PickRow({
  name,
  color,
  icon,
  note,
  disabled,
  onClick
}: {
  name: string
  color: string
  icon?: string | null
  note?: string
  disabled?: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <li>
      <button type="button" className="pick-row" disabled={disabled} onClick={onClick}>
        <WalletGlyph name={name} color={color} icon={icon} size={22} />
        <span className="pick-text">
          <span>{name}</span>
          {note ? <span className="muted small">{note}</span> : null}
        </span>
      </button>
    </li>
  )
}
