import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type JSX } from 'react'
import QRCode from 'qrcode'
import type { ReceivableAsset, RouteOption } from '@shared/types.ts'
import { CHAIN_BY_ID, TOKEN_BY_KEY } from '@shared/chains.ts'
import { useApp } from '../state/app.tsx'
import { Button, Empty, Field, Spinner, Toolbar, WalletGlyph } from '../components/ui.tsx'
import { CheckIcon, CopyIcon, WarningIcon } from '../components/Icons.tsx'
import { shortAddress } from '../lib/format.ts'
import {
  addressGroups,
  clipboardText,
  initialWallet,
  networksFor,
  pickRoute,
  receiveGuidance,
  routeKey,
  shouldCopyOnShortcut,
  walletChoices
} from '../lib/receive.ts'
import '../styles/receive.css'

const api = window.goldfelty
const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent)
const QR_SIZE = 200

export function Receive({ symbol: initialSymbol }: { symbol?: string }): JSX.Element {
  const { run, openConnect } = useApp()
  const [assets, setAssets] = useState<ReceivableAsset[] | null>(null)
  const [symbol, setSymbol] = useState(initialSymbol ?? '')
  const [routes, setRoutes] = useState<RouteOption[] | null>(null)
  const [walletId, setWalletId] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [copiedOnce, setCopiedOnce] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The wallet chosen so far, read when the asset changes without re-running the load.
  const walletRef = useRef<string | null>(null)
  walletRef.current = walletId

  useEffect(() => {
    void run(api.receive.assets()).then((list) => {
      setAssets(list ?? [])
      if (list && list.length && !list.some((a) => a.symbol === symbol)) setSymbol(list.find((a) => a.symbol === 'ETH')?.symbol ?? list[0].symbol)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!symbol) return
    let cancelled = false
    setRoutes(null)
    setSelected(null)
    void run(api.receive.routes(symbol)).then((r) => {
      if (cancelled) return
      const list = r ?? []
      // Keep the wallet across assets when it has this one too; the network is
      // chosen again unless there is only one.
      const current = walletRef.current
      const next = current && list.some((x) => x.walletId === current) ? current : initialWallet(list)
      setRoutes(list)
      setWalletId(next)
      setSelected(pickRoute(list, next, null))
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol])

  const route = routes?.find((r) => routeKey(r) === selected) ?? null
  const wallets = useMemo(() => walletChoices(routes ?? []), [routes])
  const networks = useMemo(() => networksFor(routes ?? [], walletId), [routes, walletId])
  const chain = route ? CHAIN_BY_ID.get(route.chainId) : undefined
  const token = route ? TOKEN_BY_KEY.get(route.tokenKey) : undefined
  const guidance = route && chain ? receiveGuidance({ symbol, chain, token, walletKind: route.walletKind, providerName: route.providerName }) : null

  useEffect(() => {
    setQr(null)
    setCopied(false)
    setCopiedOnce(false)
    if (!route) return
    let cancelled = false
    // Plain address in the code: every wallet scanner reads that. SVG keeps the
    // modules sharp at any zoom or screen density.
    void QRCode.toString(route.address, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((svg) => {
        if (!cancelled) setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [route?.address, route?.chainId, route?.walletId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current)
    },
    []
  )

  const copy = useCallback(async (): Promise<void> => {
    if (!route) return
    if (await run(api.app.copy(route.address), 'Couldn’t copy the address')) {
      setCopied(true)
      setCopiedOnce(true)
      if (copiedTimer.current) clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(false), 2500)
    }
  }, [route, run])

  // Ctrl+C (Cmd+C on a Mac) copies the address when nothing else is selected.
  useEffect(() => {
    if (!route) return
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const inEditable =
        !!target &&
        (target.isContentEditable ||
          target instanceof HTMLTextAreaElement ||
          (target instanceof HTMLInputElement && !['radio', 'checkbox', 'button', 'submit'].includes(target.type)))
      const hasSelection = !!window.getSelection()?.toString()
      if (!shouldCopyOnShortcut({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, isMac: IS_MAC, hasSelection, inEditable }))
        return
      e.preventDefault()
      void copy()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [route, copy])

  if (assets && assets.length === 0) {
    return (
      <div className="page">
        <Toolbar title="Receive" />
        <div className="page-body">
          <Empty title="No wallet to receive into">
            <p>Connect a wallet first. Goldfelty shows its address; the funds go straight to that wallet.</p>
            <Button variant="primary" onClick={() => openConnect(true)}>
              Connect a wallet
            </Button>
          </Empty>
        </div>
      </div>
    )
  }

  const chooseWallet = (id: string): void => {
    const previousChain = route?.chainId ?? null
    setWalletId(id)
    setSelected(pickRoute(routes ?? [], id, previousChain))
  }

  // The groups are spaced for reading; a selected-and-copied address must not carry the spaces.
  const onCopyAddress = (e: ClipboardEvent<HTMLParagraphElement>): void => {
    const text = window.getSelection()?.toString() ?? ''
    if (!text) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', clipboardText(text))
  }

  const groups = route ? addressGroups(route.address) : []
  const shortcut = IS_MAC ? '⌘C' : 'Ctrl+C'

  return (
    <div className="page">
      <Toolbar title="Receive" />
      <div className="page-body split recv">
        <div className="form">
          <Field label="Asset" htmlFor="recv-asset">
            <select id="recv-asset" className="input" value={symbol} onChange={(e) => setSymbol(e.target.value)} disabled={!assets}>
              {!assets ? <option value="">Loading…</option> : null}
              {(assets ?? []).map((a) => (
                <option key={a.symbol} value={a.symbol}>
                  {a.symbol}, {a.name}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Wallet" hint={wallets.length > 1 ? 'The wallet the funds should arrive in.' : undefined}>
            {!routes ? (
              <div className="recv-loading muted" role="status">
                <Spinner /> Finding wallets…
              </div>
            ) : wallets.length === 0 ? (
              <p className="muted recv-loading">
                None of your connected wallets is set up for {symbol}. Turn on its network in Settings, under Networks.
              </p>
            ) : (
              <div className="route-list" role="radiogroup" aria-label="Wallet">
                {wallets.map((w) => (
                  <label key={w.walletId} className={`route${walletId === w.walletId ? ' selected' : ''}`}>
                    <input type="radio" name="recv-wallet" checked={walletId === w.walletId} onChange={() => chooseWallet(w.walletId)} />
                    <WalletGlyph name={w.providerName ?? w.label} color={w.color} size={20} />
                    <span className="route-text">
                      <span>
                        {w.label}
                        {w.providerName ? <span className="muted"> · {w.providerName}</span> : null}
                      </span>
                      <span className="muted small mono">{shortAddress(w.address)}</span>
                    </span>
                    <span className="muted small recv-count">{w.networks === 1 ? '1 network' : `${w.networks} networks`}</span>
                  </label>
                ))}
              </div>
            )}
          </Field>

          {routes && wallets.length ? (
            <Field label="Network" htmlFor="recv-network" hint={walletId ? 'The sender must send on this exact network.' : 'Choose a wallet first.'}>
              <select
                id="recv-network"
                className="input"
                value={selected ?? ''}
                disabled={!walletId}
                onChange={(e) => setSelected(e.target.value || null)}
                aria-describedby={route ? 'recv-warning' : undefined}
              >
                {networks.length !== 1 ? (
                  <option value="" disabled>
                    {walletId ? 'Choose a network…' : '—'}
                  </option>
                ) : null}
                {networks.map((r) => (
                  <option key={routeKey(r)} value={routeKey(r)}>
                    {r.chainName}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>

        <aside className="review receive-card recv-card" aria-label={route ? `${symbol} address on ${route.chainName}` : 'Address'}>
          {!route || !guidance ? (
            <div className="recv-placeholder">
              <div className="recv-qr-empty" aria-hidden="true" />
              <p className="muted">
                {!routes
                  ? 'Loading…'
                  : !wallets.length
                    ? 'No address to show yet.'
                    : !walletId
                      ? 'Choose the wallet the funds should arrive in.'
                      : 'Choose the network the sender will use. The address appears once you do.'}
              </p>
            </div>
          ) : (
            <>
              <div className="recv-title">
                <span className="recv-chain-dot" style={{ background: route.chainColor }} aria-hidden="true" />
                <span>
                  <strong>{symbol}</strong> on <strong>{route.chainName}</strong>
                </span>
              </div>

              <div className="notice notice-warn recv-warning" id="recv-warning" role="note">
                <WarningIcon size={14} />
                <div>
                  <strong>{guidance.headline}</strong> {guidance.consequence}
                </div>
              </div>

              <div className="qr recv-qr">
                {qr ? (
                  <img src={qr} width={QR_SIZE} height={QR_SIZE} alt={`QR code of ${route.walletLabel}’s ${route.chainName} address`} draggable={false} />
                ) : null}
              </div>

              <p className="recv-address mono" onCopy={onCopyAddress} title="Select to copy, or use the button below">
                {groups.map((g, i) => (
                  <Fragment key={i}>
                    {i ? ' ' : null}
                    <span className={i === 0 || i === groups.length - 1 ? 'recv-edge' : undefined}>{g}</span>
                  </Fragment>
                ))}
              </p>

              <Button variant="primary" className="wide recv-copy" onClick={() => void copy()} aria-describedby="recv-copy-hint">
                {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />} {copied ? 'Copied' : 'Copy address'}
              </Button>
              <p id="recv-copy-hint" className="muted small recv-hint">
                {copiedOnce
                  ? 'After pasting, check the first and last characters match. Some malware swaps addresses on the clipboard.'
                  : `Or press ${shortcut}.`}
              </p>
              <span className="recv-sr-only" role="status" aria-live="polite">
                {copied ? 'Address copied' : ''}
              </span>

              <dl className="recv-details">
                <dt>Wallet</dt>
                <dd>
                  {route.walletLabel}
                  {route.providerName ? <span className="muted"> · {route.providerName}</span> : null}
                </dd>
                <dt>Network</dt>
                <dd>{route.chainName}</dd>
                {token?.address ? (
                  <>
                    <dt>Token contract</dt>
                    <dd>
                      <span className="mono small" title={token.address}>
                        {shortAddress(token.address)}
                      </span>
                    </dd>
                  </>
                ) : null}
              </dl>

              {guidance.notes.length ? (
                <ul className="recv-notes">
                  {guidance.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}

              <p className="muted small">Before sharing it, open {route.providerName ?? 'the wallet'} and check it shows this same address.</p>
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
