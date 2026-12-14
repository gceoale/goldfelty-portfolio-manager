import { useCallback, useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react'
import type { AccountApiStatus, PriceAlert, WalletConnection as Connection, Settings as SettingsT } from '@shared/types.ts'
import { useApp } from '../state/app.tsx'
import { useUpdates } from '../state/updates.ts'
import { Button, Field, Group, Notice, Row, Segmented, Sheet, Spinner, StatusDot, TextInput, Toggle, Toolbar, WalletGlyph } from '../components/ui.tsx'
import { money, shortAddress } from '../lib/format.ts'
import {
  AUTO_LOCK_PRESETS,
  CURRENCY_CODES,
  DEFAULT_PRICE_SOURCE,
  REFRESH_PRESETS,
  SETTINGS_SECTIONS,
  aboutLine,
  currencyOptionLabel,
  currentSection,
  endpointHost,
  feeRangeLabel,
  formatDuration,
  sectionAnchor,
  withCurrent,
  type SettingsSectionId
} from '../lib/settingsPage.ts'
import '../styles/settings.css'
import '../styles/settings-networks.css'

const api = window.goldfelty
const TERMS_URL = 'https://goldfelty.com/terms/'
const PRIVACY_URL = 'https://goldfelty.com/privacy/'

type Update = (patch: Partial<SettingsT>) => Promise<boolean>

export function Settings(): JSX.Element {
  const { settings, updateSettings } = useApp()
  if (!settings) return <div className="page" />
  return (
    <div className="page">
      <Toolbar title="Settings" />
      <div className="page-body narrow settings-body">
        <SectionIndex />
        <div className="settings-sections">
          <Section id="wallets">
            <Connections />
          </Section>
          <Section id="account">
            <AccountSection />
          </Section>
          <Section id="security">
            <Security settings={settings} update={updateSettings} />
          </Section>
          <Section id="appearance">
            <Appearance settings={settings} update={updateSettings} />
          </Section>
          <Section id="alerts">
            <AlertsSection currency={settings.currency} />
          </Section>
          <Section id="networks">
            <Networks settings={settings} update={updateSettings} />
          </Section>
          <Section id="advanced">
            <Advanced settings={settings} update={updateSettings} />
          </Section>
          <Section id="fees">
            <FeesSection />
          </Section>
          <Section id="data">
            <DataSection />
          </Section>
          <Section id="updates">
            <Updates />
          </Section>
          <Section id="about">
            <About />
          </Section>
        </div>
      </div>
    </div>
  )
}

/* ---- section index ------------------------------------------------------------ */

function Section({ id, children }: { id: SettingsSectionId; children: ReactNode }): JSX.Element {
  return (
    <div id={sectionAnchor(id)} className="settings-section" tabIndex={-1}>
      {children}
    </div>
  )
}

/** The element that scrolls the page: the app's content pane, or the window. */
function scrollerOf(el: Element | null): HTMLElement | null {
  let node = el?.parentElement ?? null
  while (node) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
    node = node.parentElement
  }
  return null
}

function SectionIndex(): JSX.Element {
  const navRef = useRef<HTMLElement | null>(null)
  const [active, setActive] = useState<SettingsSectionId>(SETTINGS_SECTIONS[0].id)
  // After a click, the clicked section stays current until the reader scrolls
  // by hand: short sections near the end may never reach the line.
  const pinned = useRef(false)

  useEffect(() => {
    const scroller = scrollerOf(navRef.current)
    const target: HTMLElement | Window = scroller ?? window
    const measure = (): void => {
      if (pinned.current) return
      const origin = scroller ? scroller.getBoundingClientRect().top : 0
      const first = document.getElementById(sectionAnchor(SETTINGS_SECTIONS[0].id))
      const line = (first ? parseFloat(getComputedStyle(first).scrollMarginTop) || 0 : 0) + 24
      const tops = SETTINGS_SECTIONS.flatMap((s) => {
        const el = document.getElementById(sectionAnchor(s.id))
        return el ? [{ id: s.id, top: el.getBoundingClientRect().top - origin }] : []
      })
      const atBottom = scroller
        ? scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4
        : window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      const next = currentSection(tops, line, atBottom)
      if (next) setActive(next)
    }
    const release = (): void => {
      pinned.current = false
    }
    const manual = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const
    measure()
    target.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    for (const type of manual) window.addEventListener(type, release, { passive: true, capture: true })
    return () => {
      target.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
      for (const type of manual) window.removeEventListener(type, release, { capture: true })
    }
  }, [])

  // In the narrow layout the index scrolls sideways: keep the current entry in view.
  useEffect(() => {
    const nav = navRef.current
    const button = nav?.querySelector<HTMLElement>('[aria-current]')
    if (!nav || !button || nav.scrollWidth <= nav.clientWidth) return
    const left = button.offsetLeft
    const right = left + button.offsetWidth
    if (left < nav.scrollLeft) nav.scrollLeft = Math.max(0, left - 8)
    else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth + 8
  }, [active])

  const go = (id: SettingsSectionId): void => {
    const el = document.getElementById(sectionAnchor(id))
    if (!el) return
    setActive(id)
    el.focus({ preventScroll: true })
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' })
    // Set after the pointer/key events that release it have run.
    pinned.current = true
  }

  return (
    <nav className="settings-index" aria-label="Settings sections" ref={navRef}>
      {SETTINGS_SECTIONS.map((s) => (
        <button
          key={s.id}
          type="button"
          className={active === s.id ? 'on' : ''}
          aria-current={active === s.id ? 'true' : undefined}
          onClick={() => go(s.id)}
        >
          {s.label}
        </button>
      ))}
    </nav>
  )
}

/* ---- confirmation ------------------------------------------------------------- */

/** A confirmation sheet for anything that can’t be undone with one click. */
function Confirm({
  title,
  action,
  busy,
  disabled,
  onConfirm,
  onCancel,
  children
}: {
  title: string
  action: string
  busy?: boolean
  disabled?: boolean
  onConfirm: () => void
  onCancel: () => void
  children: ReactNode
}): JSX.Element {
  const formId = useId()
  return (
    <Sheet
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" form={formId} variant="danger" busy={busy} disabled={disabled}>
            {action}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="settings-confirm"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !disabled) onConfirm()
        }}
      >
        {children}
      </form>
    </Sheet>
  )
}

/** A password field that takes focus once its sheet has opened. */
function ConfirmPassword({ value, onChange }: { value: string; onChange: (v: string) => void }): JSX.Element {
  const ref = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    // The sheet focuses itself when it opens; take focus after it.
    const frame = requestAnimationFrame(() => ref.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <input
      ref={ref}
      className="input"
      type="password"
      placeholder="Password"
      autoComplete="current-password"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Your Goldfelty password"
    />
  )
}

/* ---- connections ------------------------------------------------------------ */

const KIND_LABEL = {
  browser: 'Browser extension',
  frame: 'Desktop app',
  walletconnect: 'Phone, via WalletConnect',
  hardware: 'Hardware wallet, over USB'
} as const

function Connections(): JSX.Element {
  const { connections, wallets, registry, openConnect, run, notify } = useApp()
  const [leaving, setLeaving] = useState<Connection | null>(null)
  const [busy, setBusy] = useState(false)
  const accountsOf = (id: string): number => wallets.filter((w) => w.connectionId === id).length
  const close = useCallback(() => setLeaving(null), [])

  const disconnect = async (c: Connection): Promise<void> => {
    setBusy(true)
    const ok = await run(api.connections.disconnect(c.id), `Couldn’t disconnect ${c.name}`)
    setBusy(false)
    if (ok !== null) {
      setLeaving(null)
      notify({ tone: 'info', title: `${c.name} disconnected` })
    }
  }

  return (
    <Group
      title="Connected wallets"
      footer="Disconnecting stops Goldfelty asking that wallet for anything. Its accounts stay listed, read-only, until you reconnect."
    >
      {connections.length === 0 ? <Row label="None yet" detail="Connect a wallet you already use. Goldfelty never sees its keys." /> : null}
      {connections.map((c) => {
        const count = accountsOf(c.id)
        const color = registry.find((r) => r.id === c.providerId)?.color ?? '#8e8e93'
        return (
          <Row
            key={c.id}
            label={
              <span className="inline">
                <WalletGlyph name={c.name} color={color} icon={c.icon} size={18} /> {c.name}
              </span>
            }
            detail={
              <>
                <StatusDot on={c.active} label={c.active ? 'Reachable' : 'Not reachable'} /> {KIND_LABEL[c.kind]} · {count} account{count === 1 ? '' : 's'}
                {c.active ? '' : c.kind === 'browser' ? ' · Goldfelty reconnects it when needed' : ''}
              </>
            }
          >
            <Button small onClick={() => setLeaving(c)}>
              Disconnect…
            </Button>
          </Row>
        )
      })}
      <Row label="Add another" detail="Browser extensions, phone wallets, Frame, Ledger and Trezor.">
        <Button small variant="primary" onClick={() => openConnect(true)}>
          Connect a wallet…
        </Button>
      </Row>
      <Row
        label="Browser connector"
        detail="Browser wallets are reached through a small Goldfelty window in your browser. It opens by itself when needed; you never have to keep anything open."
      >
        <Button small onClick={() => void run(api.connections.openBridge())}>
          Reconnect now
        </Button>
      </Row>
      {leaving ? (
        <Confirm title={`Disconnect ${leaving.name}?`} action="Disconnect" busy={busy} onConfirm={() => void disconnect(leaving)} onCancel={close}>
          <p>
            Goldfelty stops asking {leaving.name} for anything. {accountsOf(leaving.id) === 1 ? 'Its account stays' : `Its ${accountsOf(leaving.id)} accounts stay`}{' '}
            listed, read-only, and can’t send until you connect {leaving.name} again.
          </p>
          <p className="muted small">Nothing changes in the wallet itself.</p>
        </Confirm>
      ) : null}
    </Group>
  )
}

/* ---- goldfelty.com account ---------------------------------------------------- */

function AccountSection(): JSX.Element {
  const { status, wallets, settings, updateSettings, run, notify, refreshStatus } = useApp()
  const [apiStatus, setApiStatus] = useState<AccountApiStatus | null>(null)
  const [signer, setSigner] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [forgetting, setForgetting] = useState(false)
  const account = status?.account ?? null
  const signers = wallets.filter((w) => w.kind !== 'readonly' && (w.family ?? 'evm') === 'evm' && w.connectionId && !w.archived)
  const closeCreate = useCallback(() => setCreating(false), [])
  const closeForget = useCallback(() => setForgetting(false), [])

  useEffect(() => {
    void api.account.apiStatus().then((r) => r.ok && setApiStatus(r.data))
  }, [])
  useEffect(() => {
    if (!signers.some((w) => w.id === signer) && signers[0]) setSigner(signers[0].id)
  }, [signer, signers])

  const link = async (): Promise<void> => {
    setBusy(true)
    const result = await run(api.account.link(signer), 'Couldn’t link the account')
    setBusy(false)
    if (result) {
      notify({ tone: result.linked ? 'good' : 'info', title: result.linked ? 'Linked to goldfelty.com' : 'Still saved on this computer', body: result.message })
      await refreshStatus()
    }
  }

  const forget = async (): Promise<void> => {
    setBusy(true)
    const ok = await run(api.account.forget(), 'Couldn’t remove the account')
    setBusy(false)
    if (ok) {
      setForgetting(false)
      // So a future account doesn’t start sharing without being asked again.
      if (settings?.shareTotals) await updateSettings({ shareTotals: false })
      notify({ tone: 'info', title: 'Account removed from this computer' })
      await refreshStatus()
    }
  }

  return (
    <Group
      title="goldfelty.com account"
      footer="Linking sends your username, email and one wallet’s signature to goldfelty.com. Never your password or keys, and your balances only if you turn on sharing."
    >
      {account ? (
        <>
          <Row label={account.username} detail={account.email}>
            <Button small onClick={() => setForgetting(true)}>
              Remove…
            </Button>
          </Row>
          <Row
            label="Status"
            detail={
              account.linked
                ? `Linked${account.address ? ` with ${shortAddress(account.address)}` : ''}`
                : apiStatus?.reachable === false
                  ? 'Saved on this computer. goldfelty.com isn’t reachable right now.'
                  : 'Saved on this computer only.'
            }
          >
            {!account.linked ? (
              signers.length ? (
                <>
                  <select className="input input-small" value={signer} onChange={(e) => setSigner(e.target.value)} aria-label="Sign with">
                    {signers.map((w) => (
                      <option key={w.id} value={w.id}>
                        Sign with {w.label}
                      </option>
                    ))}
                  </select>
                  <Button small variant="primary" busy={busy} disabled={apiStatus?.reachable === false} onClick={() => void link()}>
                    Link
                  </Button>
                </>
              ) : (
                <span className="muted small">Connect a wallet to link</span>
              )
            ) : null}
          </Row>
          <Row
            label="Share my portfolio total"
            detail={`Sends goldfelty.com your total value, its currency and how many wallets it spans, at most every six hours. Never addresses or holdings. Turning this off deletes what was shared.${account.linked ? '' : ' Starts once the account is linked.'}`}
          >
            <Toggle
              label="Share my portfolio total"
              checked={settings?.shareTotals ?? false}
              onChange={(shareTotals) => void updateSettings({ shareTotals })}
            />
          </Row>
        </>
      ) : (
        <Row label="No account" detail="Optional. It reserves your username on goldfelty.com, and never holds funds or keys.">
          <Button small onClick={() => setCreating(true)}>
            Set up…
          </Button>
        </Row>
      )}
      {creating ? <CreateAccount apiStatus={apiStatus} onClose={closeCreate} /> : null}
      {forgetting && account ? (
        <Confirm title="Remove the account from this computer?" action="Remove" busy={busy} onConfirm={() => void forget()} onCancel={closeForget}>
          <p>
            Goldfelty forgets {account.username} and its email on this computer and turns portfolio sharing off
            {account.linked ? ', deleting any total goldfelty.com holds' : ''}. Your wallets and history stay.
          </p>
          {account.linked ? (
            <p className="muted small">The account itself stays on goldfelty.com. To have it deleted, write to support@goldfelty.com.</p>
          ) : null}
        </Confirm>
      ) : null}
    </Group>
  )
}

function CreateAccount({ apiStatus, onClose }: { apiStatus: AccountApiStatus | null; onClose: () => void }): JSX.Element {
  const { wallets, notify, refreshStatus } = useApp()
  const signers = wallets.filter((w) => w.kind !== 'readonly' && (w.family ?? 'evm') === 'evm' && w.connectionId && !w.archived)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [signer, setSigner] = useState(signers[0]?.id ?? '')
  const [problems, setProblems] = useState<{ username: string | null; email: string | null }>({ username: null, email: null })
  const [availability, setAvailability] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const formId = useId()
  const online = !!apiStatus?.reachable && signers.length > 0
  const signerName = signers.find((w) => w.id === signer)?.providerName ?? 'your wallet'

  useEffect(() => {
    // The sheet focuses itself when it opens; move on to the first field after it.
    const frame = requestAnimationFrame(() => document.getElementById(`${formId}-username`)?.focus())
    return () => cancelAnimationFrame(frame)
  }, [formId])

  useEffect(() => {
    setAvailability(null)
    if (!username) return
    const timer = setTimeout(() => {
      void api.account.checkUsername(username).then((r) => {
        if (!r.ok) return
        setAvailability(r.data.offline ? null : r.data.available ? 'Available' : (r.data.reason ?? 'Taken'))
      })
    }, 400)
    return () => clearTimeout(timer)
  }, [username])

  const submit = async (): Promise<void> => {
    const v = await api.account.validate(username, email)
    if (v.ok && (v.data.username || v.data.email)) return setProblems(v.data)
    setProblems({ username: null, email: null })
    setBusy(true)
    setError(null)
    const r = await api.account.register({ username, email, walletId: online ? signer : null })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    notify({ tone: r.data.linked ? 'good' : 'info', title: r.data.linked ? 'Account created on goldfelty.com' : 'Account saved on this computer', body: r.data.message })
    await refreshStatus()
    onClose()
  }

  return (
    <Sheet
      title="Set up a goldfelty.com account"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} variant="primary" busy={busy} disabled={!username || !email || apiStatus === null}>
            {busy && online ? `Waiting for ${signerName}…` : 'Create account'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) void submit()
        }}
      >
        <Field label="Username" htmlFor={`${formId}-username`} error={problems.username} hint={availability ?? 'Lowercase letters, numbers, - and _.'}>
          <TextInput id={`${formId}-username`} value={username} maxLength={24} onChange={(e) => setUsername(e.target.value.toLowerCase())} />
        </Field>
        <Field label="Email" htmlFor={`${formId}-email`} error={problems.email}>
          <TextInput id={`${formId}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        {online ? (
          <Field label="Prove it’s you" hint={`${signerName} will ask you to sign a short message. Signing costs nothing and moves no funds.`}>
            <select className="input" value={signer} onChange={(e) => setSigner(e.target.value)} aria-label="Sign with">
              {signers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label} ({shortAddress(w.address)})
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Notice>
            {apiStatus === null
              ? 'Checking goldfelty.com…'
              : !apiStatus.reachable
                ? 'goldfelty.com can’t be reached right now, so the account will be saved on this computer. You can link it here later.'
                : 'With no wallet connected, the account is saved on this computer. You can link it here once one is connected.'}
          </Notice>
        )}
        {error ? <Notice tone="bad">{error}</Notice> : null}
      </form>
    </Sheet>
  )
}

/* ---- security ---------------------------------------------------------------------- */

function Security({ settings, update }: { settings: SettingsT; update: Update }): JSX.Element {
  const { run, notify } = useApp()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = !!current && next.length >= 10
  const change = async (): Promise<void> => {
    setBusy(true)
    const ok = await run(api.vault.changePassword(current, next), 'Password not changed')
    setBusy(false)
    if (ok) {
      setCurrent('')
      setNext('')
      notify({ tone: 'good', title: 'Password changed' })
    }
  }
  return (
    <Group title="Security" footer="Goldfelty also locks when your computer sleeps or its screen locks.">
      <Row label="Lock after" detail="How long Goldfelty can sit unused before it asks for your password again.">
        <select
          className="input input-small"
          value={settings.autoLockMinutes}
          onChange={(e) => void update({ autoLockMinutes: Number(e.target.value) })}
          aria-label="Lock after"
        >
          {withCurrent(AUTO_LOCK_PRESETS, settings.autoLockMinutes).map((m) => (
            <option key={m} value={m}>
              {formatDuration(m * 60)}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Change password" detail="At least 10 characters. Your local data is re-protected under the new one.">
        <form
          className="settings-inline-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && !busy) void change()
          }}
        >
          <TextInput
            type="password"
            placeholder="Current"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            aria-label="Current password"
          />
          <TextInput type="password" placeholder="New" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-label="New password" />
          <Button small type="submit" busy={busy} disabled={!ready}>
            Change
          </Button>
        </form>
      </Row>
    </Group>
  )
}

/* ---- appearance ------------------------------------------------------------------- */

function Appearance({ settings, update }: { settings: SettingsT; update: Update }): JSX.Element {
  return (
    <Group title="Appearance">
      <Row label="Theme" detail="Automatic follows your computer’s light or dark setting.">
        <Segmented
          label="Theme"
          value={settings.theme}
          options={[
            { value: 'system', label: 'Automatic' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' }
          ]}
          onChange={(theme) => void update({ theme })}
        />
      </Row>
      <Row label="Currency" detail="Totals, prices and price alerts are shown in this currency.">
        <select
          className="input input-small"
          value={settings.currency}
          onChange={(e) => void update({ currency: e.target.value as SettingsT['currency'] })}
          aria-label="Currency"
        >
          {CURRENCY_CODES.map((c) => (
            <option key={c} value={c}>
              {currencyOptionLabel(c)}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Hide balances" detail="Shows dots instead of amounts, for screen sharing.">
        <Toggle label="Hide balances" checked={settings.hideBalances} onChange={(hideBalances) => void update({ hideBalances })} />
      </Row>
      <Row label="Hide small balances" detail={`Leaves holdings worth less than ${money(1, settings.currency)} out of the overview.`}>
        <Toggle label="Hide small balances" checked={settings.hideSmallBalances} onChange={(hideSmallBalances) => void update({ hideSmallBalances })} />
      </Row>
    </Group>
  )
}

/* ---- price alerts ---------------------------------------------------------------- */

function AlertsSection({ currency }: { currency: SettingsT['currency'] }): JSX.Element {
  const { tokens, portfolio, run } = useApp()
  const [alerts, setAlerts] = useState<PriceAlert[]>([])
  const held = (portfolio?.holdings ?? []).map((h) => h.symbol)
  const symbols = [...new Set([...held, ...tokens.filter((t) => t.priceId).map((t) => t.symbol.toUpperCase())])]
  const [symbol, setSymbol] = useState(held[0] ?? 'ETH')
  const [direction, setDirection] = useState<'above' | 'below'>('above')
  const [price, setPrice] = useState('')
  const now = portfolio?.holdings.find((h) => h.symbol === symbol)?.price
  const valid = Number(price) > 0

  const load = async (): Promise<void> => {
    const r = await api.alerts.list()
    if (r.ok) setAlerts(r.data)
  }
  useEffect(() => {
    void load()
    const offAlerts = api.events.onAlertsChanged(() => void load())
    // Clearing wallets and history also clears alerts, and announces itself this way.
    const offConnections = api.events.onConnectionsChanged(() => void load())
    return () => {
      offAlerts()
      offConnections()
    }
  }, [])

  const add = async (): Promise<void> => {
    const r = await run(api.alerts.add({ symbol, direction, price: Number(price) }))
    if (r) {
      setPrice('')
      void load()
    }
  }

  return (
    <Group title="Price alerts" footer="Goldfelty checks prices each time it refreshes and tells you once, with a notification, when a level is crossed.">
      {alerts.length === 0 ? <Row label="No alerts yet" detail="Add one below to hear when an asset crosses a price." /> : null}
      {alerts.map((a) => (
        <Row
          key={a.id}
          label={`${a.symbol} ${a.direction} ${money(a.price, a.currency)}`}
          detail={a.firedAt ? `Reached ${new Date(a.firedAt).toLocaleString()}` : 'Waiting'}
        >
          <Button small onClick={() => void run(api.alerts.remove(a.id)).then(() => load())}>
            Remove
          </Button>
        </Row>
      ))}
      <Row label="New alert" detail={now ? `${symbol} is ${money(now, currency)} now.` : undefined}>
        <form
          className="settings-inline-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) void add()
          }}
        >
          <select className="input input-small" value={symbol} onChange={(e) => setSymbol(e.target.value)} aria-label="Asset">
            {symbols.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <Segmented
            label="Direction"
            value={direction}
            options={[
              { value: 'above', label: 'Above' },
              { value: 'below', label: 'Below' }
            ]}
            onChange={setDirection}
          />
          <TextInput className="input-small" inputMode="decimal" placeholder={`Price (${currency})`} value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Price" />
          <Button small type="submit" variant="primary" disabled={!valid}>
            Add
          </Button>
        </form>
      </Row>
    </Group>
  )
}

/* ---- networks ---------------------------------------------------------------------- */

function Networks({ settings, update }: { settings: SettingsT; update: Update }): JSX.Element {
  const { chains, run } = useApp()
  const [rpc, setRpc] = useState<Record<number, string>>({ ...settings.customRpc })
  const [probe, setProbe] = useState<Record<number, string>>({})
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [scan, setScan] = useState<{ busy: boolean; text: string | null }>({ busy: false, text: null })
  const test = async (id: number): Promise<void> => {
    setProbe((p) => ({ ...p, [id]: 'Checking…' }))
    const r = await run(api.settings.probeChain(id), null)
    setProbe((p) => ({ ...p, [id]: r?.ok ? `Block ${r.blockNumber}, ${r.latencyMs} ms` : `No answer${r?.error ? `: ${r.error}` : ''}` }))
  }
  const findMine = async (): Promise<void> => {
    setScan({ busy: true, text: null })
    const r = await run(api.settings.scanNetworks(), null)
    const names = (r?.found ?? []).map((id) => chains.find((c) => c.id === id)?.name).filter(Boolean)
    setScan({
      busy: false,
      text: !r
        ? null
        : names.length
          ? `Turned on ${names.join(', ')}.`
          : `Checked ${r.scanned} networks. Nothing new${r.unreachable.length ? `; ${r.unreachable.length} didn’t answer and will be tried again tomorrow` : ''}.`
    })
  }
  const saveRpc = async (id: number): Promise<void> => {
    const value = (rpc[id] ?? '').trim()
    if (value === (settings.customRpc[id] ?? '')) return
    // A rejected address goes back to what is saved, so the field never shows one that isn’t in use.
    if (!(await update({ customRpc: { [id]: value } }))) setRpc((r) => ({ ...r, [id]: settings.customRpc[id] ?? '' }))
  }

  const evmCount = chains.filter((c) => c.family === 'evm').length
  const q = query.trim().toLowerCase()
  const isOn = (c: (typeof chains)[number]): boolean => c.family !== 'evm' || settings.enabledChains.includes(c.id)
  const onCount = chains.filter(isOn).length
  const visible = chains
    .filter((c) => (q ? c.name.toLowerCase().includes(q) || c.nativeSymbol.toLowerCase() === q || String(c.id) === q : showAll || isOn(c)))
    .sort((a, b) => Number(isOn(b)) - Number(isOn(a)))

  return (
    <Group
      title={`Networks (${onCount} of ${chains.length} on)`}
      footer="Custom endpoints must be https://, or http:// on this computer. They’re tried before the built-in ones."
    >
      <Row
        label="Find my networks"
        detail={scan.text ?? `Checks all ${evmCount} EVM networks for your wallets’ balances and history, and turns on the ones you use. It also runs once a day.`}
      >
        <Button small busy={scan.busy} onClick={() => void findMine()}>
          Scan now
        </Button>
      </Row>
      <Row label="Search">
        <TextInput
          className="input-small"
          type="search"
          placeholder="Name, symbol or chain id"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search networks"
        />
        {!q ? (
          <Button small onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show only on' : `Show all ${chains.length}`}
          </Button>
        ) : null}
      </Row>
      {visible.length === 0 ? <Row label="No networks match." detail="Try a name like “Base”, a symbol like “POL”, or a chain id like 8453." /> : null}
      {visible.map((c) => {
        const evm = c.family === 'evm'
        // Other chains are always on: their wallets are only ever on that chain.
        const on = isOn(c)
        return (
          <Row
            key={c.id}
            label={
              <span className="chain-label">
                <span className="dot" style={{ background: c.color }} aria-hidden />
                {c.name}
              </span>
            }
            detail={probe[c.id] ?? (c.testnet ? 'Test network' : !c.canSend ? 'Balances only' : `${c.nativeSymbol}${evm ? ` · chain ${c.id}` : ''}`)}
          >
            {on ? (
              <>
                <TextInput
                  className="input-small"
                  placeholder={evm ? 'Custom RPC (optional)' : 'Custom API (optional)'}
                  value={rpc[c.id] ?? ''}
                  onChange={(e) => setRpc((r) => ({ ...r, [c.id]: e.target.value }))}
                  onBlur={() => void saveRpc(c.id)}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  aria-label={`${c.name} custom ${evm ? 'RPC' : 'API'}`}
                />
                <Button small onClick={() => void test(c.id)}>
                  Test
                </Button>
              </>
            ) : null}
            {evm ? (
              <Toggle
                label={c.name}
                checked={on}
                onChange={(v) =>
                  void update({ enabledChains: v ? [...settings.enabledChains, c.id] : settings.enabledChains.filter((x) => x !== c.id) })
                }
              />
            ) : null}
          </Row>
        )
      })}
    </Group>
  )
}

/* ---- advanced --------------------------------------------------------------------- */

function Advanced({ settings, update }: { settings: SettingsT; update: Update }): JSX.Element {
  const [priceSource, setPriceSource] = useState(settings.priceProviderUrl)
  const [projectId, setProjectId] = useState(settings.walletConnectProjectId)
  useEffect(() => setPriceSource(settings.priceProviderUrl), [settings.priceProviderUrl])
  useEffect(() => setProjectId(settings.walletConnectProjectId), [settings.walletConnectProjectId])
  const isDefaultSource = settings.priceProviderUrl === DEFAULT_PRICE_SOURCE

  const savePriceSource = async (value: string): Promise<void> => {
    const next = value.trim() || DEFAULT_PRICE_SOURCE
    if (next === settings.priceProviderUrl) return setPriceSource(next)
    if (!(await update({ priceProviderUrl: next }))) setPriceSource(settings.priceProviderUrl)
  }
  const saveProjectId = async (value: string): Promise<void> => {
    const next = value.trim()
    if (next.toLowerCase() === settings.walletConnectProjectId) return setProjectId(settings.walletConnectProjectId)
    if (!(await update({ walletConnectProjectId: next }))) setProjectId(settings.walletConnectProjectId)
  }

  return (
    <Group title="Advanced">
      <Row label="Refresh every" detail="How often balances and prices update while Goldfelty is open.">
        <select
          className="input input-small"
          value={settings.refreshIntervalSeconds}
          onChange={(e) => void update({ refreshIntervalSeconds: Number(e.target.value) })}
          aria-label="Refresh every"
        >
          {withCurrent(REFRESH_PRESETS, settings.refreshIntervalSeconds).map((s) => (
            <option key={s} value={s}>
              {formatDuration(s)}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label="Price source"
        detail={
          isDefaultSource
            ? `Prices come from ${endpointHost(DEFAULT_PRICE_SOURCE)}. Any CoinGecko-compatible API over https:// works here.`
            : `Prices come from ${endpointHost(settings.priceProviderUrl)} instead of ${endpointHost(DEFAULT_PRICE_SOURCE)}.`
        }
      >
        <TextInput
          className="input-small settings-wide-input"
          value={priceSource}
          placeholder={DEFAULT_PRICE_SOURCE}
          onChange={(e) => setPriceSource(e.target.value)}
          onBlur={() => void savePriceSource(priceSource)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          aria-label="Price source"
        />
        {!isDefaultSource ? (
          <Button small onClick={() => void savePriceSource('')}>
            Use default
          </Button>
        ) : null}
      </Row>
      <Row
        label="WalletConnect project ID"
        detail="Only for your own WalletConnect project; leave it empty to use Goldfelty’s. Phone wallets may need connecting again after a change."
      >
        <TextInput
          className="input-small settings-wide-input"
          mono
          value={projectId}
          placeholder="Goldfelty’s own"
          maxLength={32}
          onChange={(e) => setProjectId(e.target.value)}
          onBlur={() => void saveProjectId(projectId)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          aria-label="WalletConnect project ID"
        />
      </Row>
    </Group>
  )
}

/* ---- fees and terms --------------------------------------------------------------- */

function FeesSection(): JSX.Element {
  const { fee } = useApp()
  return (
    <Group title="Fees and terms">
      <Row
        label="Goldfelty fee"
        detail={
          fee?.enabled
            ? `${fee.schedule[0].toUpperCase()}${fee.schedule.slice(1)}, worked out from the dollar value of each send. It’s shown before every send and approved in your wallet, in one approval wherever the wallet allows. Testnets are free.`
            : 'This build charges no fee.'
        }
      >
        <strong>{fee?.enabled ? feeRangeLabel(fee.tiers) : '0%'}</strong>
      </Row>
      <Row label="Terms of Service" detail="The fee schedule is built into the app; nothing outside it can raise it.">
        <Button small onClick={() => void api.app.openExternal(TERMS_URL)}>
          Read
        </Button>
      </Row>
      <Row label="Privacy Policy" detail="What goldfelty.com and the services the app contacts can see.">
        <Button small onClick={() => void api.app.openExternal(PRIVACY_URL)}>
          Read
        </Button>
      </Row>
    </Group>
  )
}

/* ---- data ---------------------------------------------------------------------------- */

function DataSection(): JSX.Element {
  const { run, notify } = useApp()
  const [confirm, setConfirm] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const close = useCallback(() => {
    setConfirm(false)
    setPassword('')
  }, [])
  const reset = async (): Promise<void> => {
    setBusy(true)
    const ok = await run(api.settings.resetData(password), 'Not cleared')
    setBusy(false)
    if (ok) {
      notify({ tone: 'info', title: 'Wallets and history cleared' })
      close()
    }
  }
  return (
    <Group title="Data" footer="Everything Goldfelty stores is encrypted with your password. No keys are stored; your wallets hold those.">
      <Row label="Data folder" detail="Where Goldfelty keeps its encrypted file on this computer.">
        <Button small onClick={() => void run(api.settings.dataFolder())}>
          Show
        </Button>
      </Row>
      <Row label="Clear wallets and history" detail="Disconnects and removes every wallet, with its balances, activity and price alerts. Settings and your account stay.">
        <Button small variant="danger" onClick={() => setConfirm(true)}>
          Clear…
        </Button>
      </Row>
      {confirm ? (
        <Confirm title="Clear wallets and history?" action="Clear" busy={busy} disabled={!password} onConfirm={() => void reset()} onCancel={close}>
          <p>
            Every wallet is disconnected and removed from Goldfelty, along with its balances, activity, portfolio history and your price alerts. Your
            settings and goldfelty.com account stay. This can’t be undone, though you can connect your wallets again at any time.
          </p>
          <p>Enter your password to confirm.</p>
          <ConfirmPassword value={password} onChange={setPassword} />
        </Confirm>
      ) : null}
    </Group>
  )
}

/* ---- updates ---------------------------------------------------------------------- */

function Updates(): JSX.Element {
  const u = useUpdates()
  const [busy, setBusy] = useState(false)
  if (!u) {
    return (
      <Group title="Updates">
        <Row label="Checking for updates…">
          <Spinner />
        </Row>
      </Group>
    )
  }
  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    await fn()
    setBusy(false)
  }
  const check = (): Promise<void> => act(() => api.updates.check())
  const pct = u.progress === null ? '' : ` ${Math.round(u.progress * 100)}%`

  let text: string
  let control: JSX.Element | null = null
  switch (u.state) {
    case 'checking':
      text = 'Checking for updates…'
      control = <Spinner />
      break
    case 'up-to-date':
      text = 'Goldfelty is up to date.'
      control = <Button small busy={busy} onClick={() => void check()}>Check now</Button>
      break
    case 'available':
      text = `Version ${u.latest} is available.`
      control = <Button small variant="primary" busy={busy} onClick={() => void check()}>Download</Button>
      break
    case 'downloading':
      text = `Downloading version ${u.latest}…${pct}`
      control = <Spinner />
      break
    case 'ready':
      text = u.message ?? `Version ${u.latest} is ready. It installs when you restart or quit.`
      control = <Button small variant="primary" busy={busy} onClick={() => void act(() => api.updates.install())}>Restart to update</Button>
      break
    case 'installing':
      text = 'Installing…'
      control = <Spinner />
      break
    case 'manual':
      text = u.message ?? `Version ${u.latest} is available.`
      control =
        u.kind === 'dev' ? null : (
          <Button small onClick={() => u.releaseUrl && void api.app.openExternal(u.releaseUrl)}>
            Release page
          </Button>
        )
      break
    case 'error':
      text = u.message ?? 'Something went wrong.'
      control = <Button small busy={busy} onClick={() => void check()}>Try again</Button>
      break
    default:
      text = 'Updates are checked a little after launch, then every six hours.'
      control = <Button small busy={busy} onClick={() => void check()}>Check now</Button>
  }

  return (
    <Group
      title="Updates"
      footer={
        u.kind === 'dev'
          ? undefined
          : `Installed as: ${u.kindLabel}. Updates come in the same form, and each is checked against the release’s checksums before it installs.`
      }
    >
      <Row label={`Version ${u.current}`} detail={text}>
        {control}
      </Row>
      {u.kind !== 'dev' ? (
        <Row label="Install updates automatically" detail="Downloads new versions in the background. They install when you restart or quit.">
          <Toggle label="Install updates automatically" checked={u.autoUpdate} onChange={(on) => void api.updates.setAuto(on)} />
        </Row>
      ) : null}
    </Group>
  )
}

/* ---- about ------------------------------------------------------------------------- */

function About(): JSX.Element {
  const { status } = useApp()
  return (
    <Group title="About" footer="Goldfelty never holds your keys. Every send is approved in your own wallet.">
      <Row label="Goldfelty Portfolio Manager" detail={aboutLine(status)}>
        <Button small onClick={() => void api.app.openExternal('https://goldfelty.com')}>
          goldfelty.com
        </Button>
      </Row>
    </Group>
  )
}
