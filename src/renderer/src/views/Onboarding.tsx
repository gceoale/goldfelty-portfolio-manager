import { useEffect, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import type { AccountApiStatus } from '@shared/types.ts'
import { useApp } from '../state/app.tsx'
import { ConnectSheet, TrezorPin } from '../components/ConnectSheet.tsx'
import { Button, Field, Notice, TextInput, WalletGlyph } from '../components/ui.tsx'
import { CheckIcon, LockIcon } from '../components/Icons.tsx'
import { shortAddress } from '../lib/format.ts'
import { checkPassword, groupWallets, kindLabel, walletSummary, type PasswordStrength } from '../lib/onboarding.ts'
import mark from '../assets/mark.png'
import '../styles/onboarding.css'

const api = window.goldfelty
const TERMS_URL = 'https://goldfelty.com/terms/'

type Step = 'welcome' | 'password' | 'connect' | 'account' | 'done'
const STEPS: Array<{ id: Step; label: string; note?: string }> = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'password', label: 'Password' },
  { id: 'connect', label: 'Wallets' },
  { id: 'account', label: 'Account', note: 'Optional' },
  { id: 'done', label: 'Done' }
]

/** What happened at the account step, for the closing summary. */
type AccountOutcome = { username: string; linked: boolean; message: string | null } | null

/**
 * First run, laid out like a setup assistant: a step list on the left, one
 * question at a time on the right. If setup was interrupted after the
 * password, it picks up at the wallet step.
 */
export function Onboarding(): JSX.Element {
  const { status, refreshStatus } = useApp()
  const resumed = !!status?.initialized && !status.locked
  const [step, setStep] = useState<Step>(resumed ? 'connect' : 'welcome')
  const [account, setAccount] = useState<AccountOutcome>(null)
  // Kept here so going Back from the password step doesn't untick it.
  const [agreed, setAgreed] = useState(false)
  const at = STEPS.findIndex((x) => x.id === step)

  const toDone = (outcome: AccountOutcome): void => {
    setAccount(outcome)
    setStep('done')
  }

  return (
    <div className="setup">
      <div className="setup-drag" />
      <aside className="setup-steps ob-steps">
        <div className="setup-brand">
          <img className="brand-mark" src={mark} alt="" /> Goldfelty
        </div>
        <ol aria-label="Setup steps">
          {STEPS.map((s, i) => (
            <li key={s.id} className={i === at ? 'current' : i < at ? 'done' : ''} aria-current={i === at ? 'step' : undefined}>
              {s.label}
              {s.note ? <span className="ob-step-note">{s.note}</span> : null}
            </li>
          ))}
        </ol>
        <p className="ob-keys">
          <LockIcon size={13} />
          <span>Goldfelty never holds your keys or recovery phrase. Your wallets approve everything.</span>
        </p>
      </aside>
      <main className="setup-main">
        <div className="ob-panel" key={step}>
          {step === 'welcome' ? <Welcome agreed={agreed} onAgree={setAgreed} onNext={() => setStep('password')} /> : null}
          {step === 'password' ? <Password onBack={() => setStep('welcome')} onNext={() => setStep('connect')} /> : null}
          {step === 'connect' ? <ConnectStep onNext={() => setStep('account')} /> : null}
          {step === 'account' ? <AccountStep onBack={() => setStep('connect')} onDone={toDone} /> : null}
          {step === 'done' ? <Done account={account} onOpen={() => void refreshStatus()} /> : null}
        </div>
      </main>
      {/* The shell isn't mounted yet, so a Trezor One connected here asks for its PIN through this. */}
      <TrezorPin />
    </div>
  )
}

/* ---- 1. welcome ------------------------------------------------------------------ */

function Welcome({ agreed, onAgree, onNext }: { agreed: boolean; onAgree: (v: boolean) => void; onNext: () => void }): JSX.Element {
  return (
    <form
      className="setup-panel"
      onSubmit={(e) => {
        e.preventDefault()
        if (agreed) onNext()
      }}
      // A checkbox doesn't submit its form on Enter; this does, once the Terms are accepted.
      onKeyDown={(e) => {
        if (e.key === 'Enter' && agreed && (e.target as HTMLElement).tagName === 'INPUT') {
          e.preventDefault()
          onNext()
        }
      }}
    >
      <h1>Welcome to Goldfelty</h1>
      <p>One view of the crypto wallets you already use: what you hold across all of them, what it’s worth, and one place to send and receive.</p>
      <ul className="ob-points">
        <Point title="Your keys stay in your wallets">
          Goldfelty doesn’t create wallets and never sees a private key or recovery phrase. It can’t move funds on its own: every transfer and
          signature is approved in your wallet, or on your Ledger or Trezor’s screen.
        </Point>
        <Point title="Connect what you already have">
          Browser extensions like MetaMask, Rabby and Phantom, a Ledger or Trezor over USB, Frame, or a phone wallet. Or just track an address or
          ENS name to watch its balance.
        </Point>
        <Point title="Private on this computer">
          What Goldfelty knows about your wallets stays here, encrypted with a password you choose next. There’s no analytics, and no account is
          needed.
        </Point>
      </ul>
      <label className="check ob-agree">
        <input type="checkbox" autoFocus checked={agreed} onChange={(e) => onAgree(e.target.checked)} />
        <span>
          I agree to the{' '}
          <button type="button" className="link" onClick={() => void api.app.openExternal(TERMS_URL)}>
            Terms of Service
          </button>
          , including the send fee: 0.5% of the first $10,000, 0.3% above, at most $150 a send.
        </span>
      </label>
      <div className="setup-actions">
        <span className="muted small">{agreed ? 'Press Enter to continue.' : 'Tick the box to continue. Receiving and viewing are free.'}</span>
        <Button type="submit" variant="primary" disabled={!agreed}>
          Continue
        </Button>
      </div>
    </form>
  )
}

function Point({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <li>
      <span className="ob-point-mark" aria-hidden="true">
        <CheckIcon size={12} />
      </span>
      <span>
        <strong>{title}.</strong> {children}
      </span>
    </li>
  )
}

/* ---- 2. password ----------------------------------------------------------------- */

function Password({ onBack, onNext }: { onBack: () => void; onNext: () => void }): JSX.Element {
  const { refreshStatus } = useApp()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [caps, setCaps] = useState(false)
  // The score and the password it was computed for, so a late answer for an older value is ignored.
  const [scored, setScored] = useState<{ for: string; strength: PasswordStrength } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!pw) return setScored(null)
    let live = true
    void api.setup.scorePassword(pw).then((r) => live && r.ok && setScored({ for: pw, strength: r.data }))
    return () => {
      live = false
    }
  }, [pw])

  const check = checkPassword(pw, pw2, scored?.for === pw ? scored.strength : null)
  const strength = scored?.for === pw ? scored.strength : null

  const create = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const r = await api.setup.create(pw)
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setPw('')
    setPw2('')
    await refreshStatus()
    onNext()
  }

  const watchCaps = (e: KeyboardEvent<HTMLInputElement>): void => setCaps(e.getModifierState('CapsLock'))

  return (
    <form
      className="setup-panel"
      onSubmit={(e) => {
        e.preventDefault()
        if (busy) return
        if (check.canContinue) return void create()
        // Enter in the first field moves on to the second once it's strong enough.
        if (check.strongEnough && document.activeElement?.id === 'pw') document.getElementById('pw2')?.focus()
      }}
    >
      <h1>Choose a password</h1>
      <p>
        It unlocks Goldfelty on this computer and encrypts what it stores. It can’t be recovered, but forgetting it never costs you funds: your
        wallets hold those, and you can set Goldfelty up again.
      </p>
      <Field label="Password" htmlFor="pw" hint={<span className={strength && !check.strongEnough ? 'ob-weak' : undefined}>{check.hint}</span>}>
        <div className="ob-reveal">
          <TextInput
            id="pw"
            type={show ? 'text' : 'password'}
            autoFocus
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            onKeyUp={watchCaps}
            onKeyDown={watchCaps}
            aria-describedby="pw-meter"
          />
          <button type="button" className="ob-reveal-btn" aria-pressed={show} onClick={() => setShow((s) => !s)}>
            {show ? 'Hide' : 'Show'}
          </button>
        </div>
        <div className="meter" id="pw-meter" role="img" aria-label={strength ? `Strength: ${strength.label}` : 'Strength not checked yet'}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={strength && i < strength.score ? `on s${strength.score}` : ''} />
          ))}
        </div>
      </Field>
      <Field
        label="Confirm password"
        htmlFor="pw2"
        error={check.mismatch}
        hint={check.matches ? <span className="ob-good">Passwords match.</span> : null}
      >
        <TextInput
          id="pw2"
          type={show ? 'text' : 'password'}
          value={pw2}
          onChange={(e) => setPw2(e.target.value)}
          onKeyUp={watchCaps}
          onKeyDown={watchCaps}
        />
      </Field>
      {caps ? <p className="ob-caps small">Caps Lock is on.</p> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="setup-actions">
        <Button variant="plain" onClick={onBack} disabled={busy}>
          Back
        </Button>
        <span className="spacer" />
        <Button type="submit" variant="primary" disabled={!check.canContinue} busy={busy}>
          {busy ? 'Encrypting…' : 'Continue'}
        </Button>
      </div>
    </form>
  )
}

/* ---- 3. wallets ------------------------------------------------------------------ */

const WAYS: Array<{ title: string; detail: string }> = [
  { title: 'Browser extension', detail: 'MetaMask, Rabby, Phantom, Coinbase Wallet and 30 more, through a small connector page in your browser.' },
  { title: 'Ledger or Trezor', detail: 'Plugged in over USB. You confirm each transfer on the device.' },
  { title: 'Phone or Frame', detail: 'Scan a code with any WalletConnect wallet, or connect the Frame desktop app.' },
  { title: 'Track an address', detail: 'Any address or ENS name, read-only. See its balance; send from the wallet that holds it.' }
]

function ConnectStep({ onNext }: { onNext: () => void }): JSX.Element {
  const { wallets, connectOpen, openConnect, refreshData } = useApp()
  useEffect(() => {
    void refreshData()
  }, [refreshData])

  const groups = groupWallets(wallets)
  const any = groups.length > 0

  // When the sheet closes, put focus back where Enter does the next useful thing.
  useEffect(() => {
    if (connectOpen) return
    document.getElementById(any ? 'ob-continue' : 'ob-connect')?.focus()
  }, [connectOpen, any])

  return (
    <section className="setup-panel">
      <h1>Connect your wallets</h1>
      <p>Add the wallets you use. Each one asks you to approve the connection, and Goldfelty adds every account it shares. You can add more later from the sidebar.</p>
      {any ? (
        <>
          <h2 className="ob-subhead">Added so far</h2>
          <ul className="setup-wallets ob-wallets">
            {groups.map((g) => (
              <li key={g.key}>
                <WalletGlyph name={g.name} color={g.color} size={22} />
                <span className="ob-wallet-text">
                  <span>{g.name}</span>
                  <span className="muted small">
                    {g.wallets.length > 1 ? `${g.wallets.length} accounts` : shortAddress(g.wallets[0].address)} · {kindLabel(g.kind)}
                  </span>
                </span>
                <CheckIcon size={14} />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <ul className="ob-ways">
          {WAYS.map((w) => (
            <li key={w.title}>
              <strong>{w.title}</strong>
              <span className="muted small">{w.detail}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="setup-actions">
        <Button id="ob-connect" variant={any ? 'default' : 'primary'} onClick={() => openConnect(true)}>
          {any ? 'Add another…' : 'Connect a wallet…'}
        </Button>
        <span className="spacer" />
        <Button id="ob-continue" variant={any ? 'primary' : 'plain'} onClick={onNext}>
          {any ? 'Continue' : 'Skip for now'}
        </Button>
      </div>
      {connectOpen ? <ConnectSheet onDone={() => void refreshData()} /> : null}
    </section>
  )
}

/* ---- 4. goldfelty.com account (optional) ----------------------------------------- */

function AccountStep({ onBack, onDone }: { onBack: () => void; onDone: (outcome: AccountOutcome) => void }): JSX.Element {
  const { wallets, updateSettings } = useApp()
  const [share, setShare] = useState(false)
  const signers = wallets.filter((w) => w.kind !== 'readonly' && (w.family ?? 'evm') === 'evm' && w.connectionId && !w.archived)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [signer, setSigner] = useState(signers[0]?.id ?? '')
  const [problems, setProblems] = useState<{ username: string | null; email: string | null }>({ username: null, email: null })
  const [availability, setAvailability] = useState<{ ok: boolean; text: string } | null>(null)
  const [apiStatus, setApiStatus] = useState<AccountApiStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void api.account.apiStatus().then((r) => r.ok && setApiStatus(r.data))
  }, [])

  useEffect(() => {
    if (!signer && signers[0]) setSigner(signers[0].id)
  }, [signer, signers])

  useEffect(() => {
    setAvailability(null)
    if (username.length < 3) return
    let live = true
    const timer = setTimeout(() => {
      void api.account.checkUsername(username).then((r) => {
        if (!live || !r.ok || r.data.offline) return
        setAvailability(r.data.available ? { ok: true, text: `“${username}” is available.` } : { ok: false, text: r.data.reason ?? 'That username is taken.' })
      })
    }, 400)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [username])

  const willSign = !!(signers.length && apiStatus?.reachable)
  const signerName = signers.find((w) => w.id === signer)?.providerName ?? 'your wallet'

  const submit = async (): Promise<void> => {
    if (busy || apiStatus === null) return
    // Enter in an unfinished form moves to the field still to fill.
    if (!username || !email) return document.getElementById(username ? 'email' : 'username')?.focus()
    const v = await api.account.validate(username, email)
    if (v.ok && (v.data.username || v.data.email)) {
      setProblems(v.data)
      document.getElementById(v.data.username ? 'username' : 'email')?.focus()
      return
    }
    setProblems({ username: null, email: null })
    setBusy(true)
    setError(null)
    const r = await api.account.register({ username, email, walletId: willSign ? signer : null })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    if (share) await updateSettings({ shareTotals: true })
    onDone({ username: r.data.account.username, linked: r.data.linked, message: r.data.message ?? null })
  }

  return (
    <form
      className="setup-panel"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <h1>Your goldfelty.com account</h1>
      <p>
        <span className="ob-optional">Optional</span> Reserves your username on goldfelty.com. It never holds funds or keys, and Goldfelty works the
        same without one.
      </p>
      <Field
        label="Username"
        htmlFor="username"
        error={problems.username}
        hint={availability ? <span className={availability.ok ? 'ob-good' : 'ob-weak'}>{availability.text}</span> : '3 to 24 lowercase letters, numbers, - and _.'}
      >
        <TextInput
          id="username"
          autoFocus
          value={username}
          maxLength={24}
          onChange={(e) => {
            setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))
            setProblems((p) => ({ ...p, username: null }))
          }}
        />
      </Field>
      <Field label="Email" htmlFor="email" error={problems.email}>
        <TextInput
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            setProblems((p) => ({ ...p, email: null }))
          }}
        />
      </Field>
      {willSign ? (
        <Field label="Prove it’s you" hint={`${signerName} will ask you to sign a short message. Signing is free and moves no funds.`}>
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
              ? 'goldfelty.com can’t be reached right now, so the account will be saved on this computer. Link it later from Settings.'
              : 'With no wallet that can sign connected, the account is saved on this computer. Link it later from Settings.'}
        </Notice>
      )}
      <label className="check">
        <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
        <span>
          Share my portfolio total with goldfelty.com. Only the total value, its currency and the number of wallets, never addresses or holdings. You
          can turn this off in Settings, which deletes what was shared.
        </span>
      </label>
      {busy && willSign ? <Notice>Check {signerName}: it’s showing the message to sign.</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="setup-actions">
        <Button variant="plain" onClick={onBack} disabled={busy}>
          Back
        </Button>
        <span className="spacer" />
        <Button variant="plain" onClick={() => onDone(null)} disabled={busy}>
          Skip
        </Button>
        <Button type="submit" variant="primary" busy={busy} disabled={!username || !email || apiStatus === null}>
          {busy ? (willSign ? `Waiting for ${signerName}…` : 'Saving…') : 'Create account'}
        </Button>
      </div>
    </form>
  )
}

/* ---- 5. you're set ----------------------------------------------------------------- */

function Done({ account, onOpen }: { account: AccountOutcome; onOpen: () => void }): JSX.Element {
  const { wallets, settings, status, openConnect } = useApp()
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const summary = walletSummary(wallets)
  const minutes = settings?.autoLockMinutes ?? null
  const mod = status?.platform === 'darwin' ? '⌘' : 'Ctrl+'

  // Mark setup finished now, so quitting here doesn't bring it back next time.
  // The portfolio opens when the user says so (the status refresh swaps the view).
  useEffect(() => {
    void api.setup.finish()
  }, [])

  const open = async (connect: boolean): Promise<void> => {
    setOpening(true)
    setError(null)
    const r = await api.setup.finish()
    // A refresh either way: if setup can't finish because Goldfelty locked, this shows the lock screen.
    onOpen()
    if (!r.ok) {
      setOpening(false)
      return setError(r.error)
    }
    if (connect) openConnect(true)
  }

  return (
    <section className="setup-panel ob-done">
      <img className="brand-mark large" src={mark} alt="" />
      <h1>You’re set</h1>
      <p>{summary ? 'Your portfolio is ready. Balances load as each network answers, so the first view can take a few seconds.' : 'Goldfelty is ready for your first wallet.'}</p>
      <ul className="ob-summary">
        <SummaryRow ok title="Password">
          {minutes ? `Goldfelty locks after ${minutes} minute${minutes === 1 ? '' : 's'} without use. Change that in Settings.` : 'Goldfelty locks itself when you’re away. Change when in Settings.'}
        </SummaryRow>
        <SummaryRow ok={!!summary} title="Wallets">
          {summary ? `${summary}.` : 'None yet. Connect one from the sidebar whenever you’re ready.'}
        </SummaryRow>
        <SummaryRow ok={!!account} title="goldfelty.com">
          {account
            ? account.linked
              ? `Signed up as ${account.username}.${account.message ? ` ${account.message}` : ''}`
              : `${account.username}, saved on this computer. ${account.message ?? 'Link it from Settings later.'}`
            : 'No account. Goldfelty works the same without one.'}
        </SummaryRow>
      </ul>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <p className="muted small">
        Tip: {mod}1 to {mod}4 switch pages, and {mod}, opens Settings.
      </p>
      <div className="setup-actions">
        {summary ? null : (
          <Button onClick={() => void open(true)} disabled={opening}>
            Connect a wallet…
          </Button>
        )}
        <span className="spacer" />
        <Button variant="primary" autoFocus busy={opening} onClick={() => void open(false)}>
          {summary ? 'Open my portfolio' : 'Open Goldfelty'}
        </Button>
      </div>
    </section>
  )
}

function SummaryRow({ ok, title, children }: { ok: boolean; title: string; children: ReactNode }): JSX.Element {
  return (
    <li className={ok ? 'ok' : ''}>
      <span className="ob-point-mark" aria-hidden="true">
        {ok ? <CheckIcon size={12} /> : null}
      </span>
      <span>
        <strong>{title}</strong>
        <span className="muted">{children}</span>
      </span>
    </li>
  )
}
