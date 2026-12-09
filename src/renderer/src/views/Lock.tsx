import { useEffect, useId, useRef, useState, type JSX, type KeyboardEvent, type MouseEvent } from 'react'
import { useApp } from '../state/app.tsx'
import mark from '../assets/mark.png'
import { Button } from '../components/ui.tsx'
import { formatWait, secondsUntil, waitFraction } from './lockTime.ts'
import '../styles/lock.css'

const api = window.goldfelty

type Problem = { kind: 'wrong' | 'throttled' | 'other'; text: string }

const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

export function Lock(): JSX.Element {
  const { status, refreshStatus } = useApp()
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const [caps, setCaps] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)
  const [forgotOpen, setForgotOpen] = useState(false)
  const [folderError, setFolderError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const [waitStart, setWaitStart] = useState<{ retryAt: number; at: number } | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const fieldRef = useRef<HTMLDivElement | null>(null)

  const ids = { input: useId(), caps: useId(), message: useId(), forgot: useId() }

  const retryAt = status?.unlockRetryAt ?? null
  const seconds = secondsUntil(retryAt, now)
  const waiting = seconds > 0

  // Remember when this wait began, so the bar drains from full.
  useEffect(() => {
    if (retryAt !== null && retryAt > Date.now()) {
      setWaitStart((prev) => (prev?.retryAt === retryAt ? prev : { retryAt, at: Date.now() }))
      setNow(Date.now())
    }
  }, [retryAt])

  // Tick while waiting; when the wait is over, hand the field back.
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [waiting])

  const wasWaiting = useRef(waiting)
  useEffect(() => {
    if (wasWaiting.current && !waiting) {
      setProblem((p) => (p?.kind === 'throttled' ? null : p))
      inputRef.current?.focus()
    }
    wasWaiting.current = waiting
  }, [waiting])

  // Caps Lock can change while focus is elsewhere, and the password goes
  // back to dots whenever the window is left.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (typeof e.getModifierState === 'function') setCaps(e.getModifierState('CapsLock'))
    }
    const onBlur = (): void => setShow(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const readCaps = (e: KeyboardEvent | MouseEvent): void => setCaps(e.getModifierState('CapsLock'))

  const nudge = (): void => {
    const input = inputRef.current
    if (input) {
      input.focus()
      input.select()
    }
    if (!reducedMotion()) {
      fieldRef.current?.animate?.(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(0)' }],
        { duration: 320, easing: 'ease-out' }
      )
    }
  }

  const unlock = async (): Promise<void> => {
    setBusy(true)
    setProblem(null)
    const r = await api.vault.unlock(pw)
    if (r.ok) {
      setPw('')
      setBusy(false)
      await refreshStatus()
      return
    }
    const next = await refreshStatus()
    setBusy(false)
    if (r.code === 'WRONG_PASSWORD') {
      setProblem({ kind: 'wrong', text: 'Incorrect password. Check it and try again.' })
      nudge()
    } else if (r.code === 'THROTTLED') {
      // The countdown says it; keep the main process’s wording only if the status didn’t arrive.
      setProblem(next?.unlockRetryAt ? { kind: 'throttled', text: '' } : { kind: 'throttled', text: r.error })
      nudge()
    } else if (r.code === 'CORRUPT_DATA' || r.code === 'CORRUPT_VAULT') {
      setProblem({ kind: 'other', text: `${r.error} Your wallets and funds are unaffected.` })
    } else {
      setProblem({ kind: 'other', text: r.error })
    }
  }

  const showFolder = async (): Promise<void> => {
    setFolderError(null)
    const r = await api.settings.dataFolder()
    if (!r.ok) setFolderError(r.error)
  }

  const name = status?.greetingName
  const describedBy = [caps ? ids.caps : null, ids.message].filter(Boolean).join(' ')

  return (
    <div className="unlock">
      <div className="setup-drag" />
      <div className="unlock-column">
        <form
          className="unlock-card"
          onSubmit={(e) => {
            e.preventDefault()
            if (pw && !waiting && !busy) void unlock()
          }}
        >
          <div className="unlock-brand">
            <img className="unlock-mark" src={mark} alt="" />
            <span className="unlock-wordmark">Goldfelty</span>
          </div>
          <h1 className="unlock-title">{name ? `Welcome back, ${name}` : 'Welcome back'}</h1>
          <p className="unlock-sub">Goldfelty is locked. Enter your password to continue.</p>

          <div className={`unlock-field${problem?.kind === 'wrong' ? ' is-wrong' : ''}`} ref={fieldRef}>
            <input
              id={ids.input}
              className="input unlock-input"
              ref={inputRef}
              type={show ? 'text' : 'password'}
              placeholder="Password"
              aria-label="Password"
              aria-invalid={problem?.kind === 'wrong' || undefined}
              aria-describedby={describedBy}
              autoFocus
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={1024}
              readOnly={busy}
              value={pw}
              onChange={(e) => {
                setPw(e.target.value)
                if (problem?.kind === 'wrong') setProblem(null)
              }}
              onKeyDown={readCaps}
              onKeyUp={readCaps}
              onMouseDown={readCaps}
            />
            <button
              type="button"
              className="unlock-reveal"
              // A constant name with a pressed state; it avoids the word “password” so the field stays the only thing labelled that.
              aria-label="Show typed characters"
              aria-pressed={show}
              aria-controls={ids.input}
              title={show ? 'Hide what you’ve typed' : 'Show what you’ve typed'}
              // Keep the caret in the field.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShow((s) => !s)}
            >
              {show ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>

          {caps ? (
            <div className="unlock-caps" id={ids.caps}>
              <CapsIcon />
              Caps Lock is on
            </div>
          ) : null}

          <div className="unlock-message" id={ids.message} role="status">
            {waiting ? (
              <div className="unlock-wait">
                <div className="unlock-wait-text">
                  Too many wrong passwords. <span aria-hidden="true">Try again in {formatWait(seconds)}.</span>
                  {waitStart ? <span className="unlock-sr">Try again in {formatWait(secondsUntil(waitStart.retryAt, waitStart.at))}.</span> : null}
                </div>
                <div className="unlock-wait-bar" aria-hidden="true">
                  <span style={{ transform: `scaleX(${waitFraction(retryAt, waitStart?.at ?? null, now)})` }} />
                </div>
                <div className="unlock-wait-note">Each further wrong password makes the next wait longer, up to 15 minutes.</div>
              </div>
            ) : problem && problem.text ? (
              <div className={`unlock-problem ${problem.kind === 'other' ? 'is-other' : ''}`}>{problem.text}</div>
            ) : null}
          </div>

          <Button type="submit" variant="primary" className="unlock-submit" busy={busy} disabled={!pw || waiting}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </Button>
        </form>

        <div className="unlock-help">
          <button
            type="button"
            className="unlock-forgot"
            aria-expanded={forgotOpen}
            aria-controls={ids.forgot}
            onClick={() => setForgotOpen((o) => !o)}
          >
            Forgot your password?
          </button>
          {forgotOpen ? (
            <section className="unlock-recover" id={ids.forgot} aria-label="If you can’t unlock">
              <p>
                <strong>Your wallets and funds aren’t affected.</strong> They live in your wallet apps and hardware wallets, not in Goldfelty.
              </p>
              <p>
                Goldfelty can’t recover the password: it never leaves this computer, and no copy is kept anywhere. It only protects Goldfelty’s own data here. What
                you can do is reset Goldfelty and set it up again:
              </p>
              <ol>
                <li>Show Goldfelty’s data folder with the button below.</li>
                <li>Quit Goldfelty, then move that whole folder somewhere else, or rename it.</li>
                <li>Open Goldfelty again, choose a new password and reconnect your wallets.</li>
              </ol>
              <p className="unlock-recover-quiet">
                A reset starts Goldfelty’s own records afresh: connected wallets, labels, portfolio and send history, alerts and settings. Keep the old folder; if
                the password comes back to you, quit Goldfelty, put the folder back and unlock as before.
              </p>
              <Button small onClick={() => void showFolder()}>
                Show data folder
              </Button>
              {folderError ? <div className="unlock-problem is-other">{folderError}</div> : null}
            </section>
          ) : null}
        </div>
      </div>
      <p className="unlock-foot">Goldfelty never holds your keys. This password only opens its data on this computer.</p>
    </div>
  )
}

/* Small line icons in the app’s 16px style, used only here. */

function EyeIcon(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  )
}

function EyeOffIcon(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.3 3.7A6.4 6.4 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.7 2.2M4.2 4.9C2.5 6.1 1.5 8 1.5 8s2.4 4.5 6.5 4.5c1.2 0 2.3-.4 3.2-.9" />
      <path d="M6.6 6.6a2 2 0 0 0 2.8 2.8" />
      <path d="M2 2l12 12" />
    </svg>
  )
}

function CapsIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2 2.5 8H5.5v3h5V8h3z" />
      <path d="M5.5 14h5" />
    </svg>
  )
}
