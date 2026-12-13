import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes
} from 'react'
import { monogram } from '@shared/walletRegistry.ts'
import type { Toast } from '../state/app.tsx'
import { CloseIcon } from './Icons.tsx'
import { FOCUSABLE, addIdRef, assetMark, assetMarkSize, readableInk, removeIdRef, rovingIndex, trapIndex } from './uiKit.ts'
import '../styles/ui-kit.css'

/* ---- buttons --------------------------------------------------------------- */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'plain' | 'danger'
  small?: boolean
  busy?: boolean
  /** What a screen reader hears while busy, after the button's own label. */
  busyLabel?: string
}

/**
 * While busy, the button stays focusable (aria-disabled rather than disabled)
 * so a keyboard user's focus isn't thrown back to the top of the page, but
 * clicks and form submits are ignored until the work is done.
 */
export function Button({ variant = 'default', small, busy, busyLabel = 'Working…', className = '', children, disabled, onClick, ...rest }: ButtonProps): JSX.Element {
  const waiting = Boolean(busy) && !disabled
  return (
    <button
      type="button"
      className={`btn btn-${variant}${small ? ' btn-small' : ''} ${className}`}
      {...rest}
      disabled={disabled}
      aria-disabled={waiting || rest['aria-disabled'] || undefined}
      aria-busy={busy || undefined}
      onClick={(e: ReactMouseEvent<HTMLButtonElement>) => {
        if (busy) {
          e.preventDefault()
          return
        }
        onClick?.(e)
      }}
    >
      {busy ? <Spinner /> : null}
      {children}
      {busy ? <span className="ui-sr-only"> {busyLabel}</span> : null}
    </button>
  )
}

export function Spinner(): JSX.Element {
  return <span className="spinner" aria-hidden="true" />
}

/* ---- form controls ---------------------------------------------------------- */

/**
 * A labelled form row. With htmlFor, the label points at that control and the
 * hint or error is attached to it (aria-describedby, aria-invalid). Without
 * it, the row is a labelled group, for radio lists and other compound inputs.
 */
export function Field({
  label,
  hint,
  error,
  children,
  htmlFor
}: {
  label: string
  hint?: ReactNode
  error?: string | null
  children: ReactNode
  htmlFor?: string
}): JSX.Element {
  const uid = useId()
  const labelId = `${uid}label`
  const noteId = `${uid}note`
  const hasNote = Boolean(error || hint)
  const invalid = Boolean(error)

  // Runs after every render: the control can be swapped out by its parent.
  useEffect(() => {
    if (!htmlFor) return
    const el = document.getElementById(htmlFor)
    if (!el) return
    const before = el.getAttribute('aria-invalid')
    if (hasNote) el.setAttribute('aria-describedby', addIdRef(el.getAttribute('aria-describedby'), noteId))
    if (invalid) el.setAttribute('aria-invalid', 'true')
    return () => {
      const rest = removeIdRef(el.getAttribute('aria-describedby'), noteId)
      if (rest) el.setAttribute('aria-describedby', rest)
      else el.removeAttribute('aria-describedby')
      if (invalid) {
        if (before === null) el.removeAttribute('aria-invalid')
        else el.setAttribute('aria-invalid', before)
      }
    }
  })

  // The wrapper is always there, so an error appearing (or a hint changing,
  // e.g. “Checking…” to “Available”) is read out politely, without cutting
  // into what the user is typing the way role="alert" would.
  const note = (
    <div aria-live="polite">
      {error ? (
        <div className="field-error" id={noteId}>
          {error}
        </div>
      ) : hint ? (
        <div className="field-hint" id={noteId}>
          {hint}
        </div>
      ) : null}
    </div>
  )

  if (htmlFor) {
    return (
      <div className="field">
        <label className="field-label" htmlFor={htmlFor} id={labelId}>
          {label}
        </label>
        <div className="field-control">
          {children}
          {note}
        </div>
      </div>
    )
  }
  return (
    <div className="field" role="group" aria-labelledby={labelId} aria-describedby={hasNote ? noteId : undefined}>
      <div className="field-label" id={labelId}>
        {label}
      </div>
      <div className="field-control">
        {children}
        {note}
      </div>
    </div>
  )
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }): JSX.Element {
  const { mono, className = '', ...rest } = props
  return <input className={`input${mono ? ' mono' : ''} ${className}`} spellCheck={false} autoComplete="off" {...rest} />
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  label: string
}): JSX.Element {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const selected = options.findIndex((o) => o.value === value)
  // One tab stop for the group, on the selected option; arrow keys move and select.
  const tabStop = selected >= 0 ? selected : 0
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const current = refs.current.findIndex((b) => b === document.activeElement)
    const next = rovingIndex(e.key, current, options.length)
    if (next === null) return
    e.preventDefault()
    refs.current[next]?.focus()
    if (options[next].value !== value) onChange(options[next].value)
  }
  return (
    <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={i === tabStop ? 0 : -1}
          className={o.value === value ? 'on' : ''}
          onClick={() => o.value !== value && onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  id
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
  id?: string
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      className="toggle"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span aria-hidden="true" />
    </button>
  )
}

/* ---- grouped lists (System Settings style) --------------------------------- */

export function Group({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <section className="group">
      {title ? <h3 className="group-title">{title}</h3> : null}
      <div className="group-body">{children}</div>
      {footer ? <div className="group-footer">{footer}</div> : null}
    </section>
  )
}

export function Row({ label, detail, children }: { label: ReactNode; detail?: ReactNode; children?: ReactNode }): JSX.Element {
  return (
    <div className="row">
      <div className="row-text">
        <div className="row-label">{label}</div>
        {detail ? <div className="row-detail">{detail}</div> : null}
      </div>
      {children ? <div className="row-accessory">{children}</div> : null}
    </div>
  )
}

/* ---- sheets ------------------------------------------------------------------ */

/** Open sheets, innermost last. Only the top one answers Escape and traps Tab. */
const openSheets: object[] = []

/** What Tab can reach inside a container, in order, as the browser would see it. */
function tabbable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.tabIndex < 0 || el.closest('[inert]') || el.getClientRects().length === 0) return false
    // In a radio group only the checked radio (or the first, if none is) is a tab stop.
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      const scope = el.form ?? container
      const group = Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="radio"]')).filter((r) => r.name === el.name)
      const checked = group.find((r) => r.checked)
      return checked ? checked === el : group[0] === el
    }
    return true
  })
}

/**
 * A modal sheet. Focus moves into it on open (a child's autoFocus wins), Tab
 * stays inside it, Escape or a click outside closes it, and focus returns to
 * where it was. With sheets stacked, only the top one reacts to keys.
 */
export function Sheet({
  title,
  onClose,
  children,
  footer,
  wide,
  dismissible = true
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  /** False while something must finish first: no close button, and Escape and clicks outside do nothing. */
  dismissible?: boolean
}): JSX.Element {
  const id = useId()
  const ref = useRef<HTMLDivElement | null>(null)
  // Where focus was when the sheet opened, read before any child's autoFocus moves it.
  const [opener] = useState<Element | null>(() => (typeof document === 'undefined' ? null : document.activeElement))
  // Callers often pass a new onClose on every render. Keep the latest one
  // without re-running the effect below, which would pull focus out of
  // whatever field the user is typing in.
  const latest = useRef({ onClose, dismissible })
  useLayoutEffect(() => {
    latest.current = { onClose, dismissible }
  })

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const token = {}
    openSheets.push(token)

    // Where focus goes back to on close. If the opener has gone (one sheet
    // replaced another), use wherever focus is now, outside this sheet.
    const active = document.activeElement
    const returnTo =
      opener instanceof HTMLElement && opener.isConnected && !dialog.contains(opener)
        ? opener
        : active instanceof HTMLElement && active !== document.body && !dialog.contains(active)
          ? active
          : null

    if (!dialog.contains(document.activeElement)) dialog.focus()

    const onKey = (e: KeyboardEvent): void => {
      if (openSheets[openSheets.length - 1] !== token || e.defaultPrevented) return
      if (e.key === 'Escape' && !e.isComposing) {
        if (!latest.current.dismissible) return
        e.preventDefault()
        latest.current.onClose()
      } else if (e.key === 'Tab') {
        const nodes = tabbable(dialog)
        const next = trapIndex(nodes.indexOf(document.activeElement as HTMLElement), nodes.length, e.shiftKey)
        if (next === null) return
        e.preventDefault()
        ;(next === -1 ? dialog : nodes[next]).focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      const at = openSheets.indexOf(token)
      if (at >= 0) openSheets.splice(at, 1)
      // Only once the sheet has really gone: React removes the DOM before this
      // runs, while StrictMode's rehearsal unmount leaves it in place.
      if (dialog.isConnected) return
      const now = document.activeElement
      const lost = !now || now === document.body || dialog.contains(now)
      if (lost && returnTo?.isConnected) returnTo.focus()
    }
  }, [opener])

  return (
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && dismissible && onClose()}>
      <div className={`sheet${wide ? ' sheet-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} ref={ref}>
        <header className="sheet-head">
          <h2 id={id}>{title}</h2>
          {dismissible ? (
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <CloseIcon />
            </button>
          ) : null}
        </header>
        <div className="sheet-body">{children}</div>
        {footer ? <footer className="sheet-foot">{footer}</footer> : null}
      </div>
    </div>
  )
}

/* ---- identity ------------------------------------------------------------------ */

/** A wallet app's mark: its own icon if it gave us one, else a monogram in its colour. */
export function WalletGlyph({ name, color, icon, size = 20 }: { name: string; color: string; icon?: string | null; size?: number }): JSX.Element {
  if (icon && /^data:image\/(png|svg\+xml|webp|jpeg|gif);/.test(icon)) {
    return <img className="glyph" src={icon} alt="" width={size} height={size} draggable={false} />
  }
  return (
    <span
      className="glyph glyph-mono"
      style={{ width: size, height: size, background: color || undefined, color: readableInk(color), fontSize: Math.round(size * 0.5) }}
      aria-hidden="true"
    >
      {monogram(name) || '?'}
    </span>
  )
}

/** A token's disc: up to three characters of its symbol, in ink that stays readable on light brand colours. */
export function AssetGlyph({ symbol, color, size = 22 }: { symbol: string; color: string; size?: number }): JSX.Element {
  const mark = assetMark(symbol)
  return (
    <span
      className="glyph glyph-asset"
      style={{ width: size, height: size, background: color || undefined, color: readableInk(color), fontSize: assetMarkSize(mark, size) }}
      aria-hidden="true"
    >
      {mark}
    </span>
  )
}

export function StatusDot({ on, label }: { on: boolean; label: string }): JSX.Element {
  return <span className={`dot ${on ? 'dot-on' : 'dot-off'}`} role="img" aria-label={label} title={label} />
}

/* ---- notifications --------------------------------------------------------------- */

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }): JSX.Element {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`}>
          <div>
            <div className="toast-title">{t.title}</div>
            {t.body ? <div className="toast-body">{t.body}</div> : null}
          </div>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => onDismiss(t.id)}>
            <CloseIcon size={12} />
          </button>
        </div>
      ))}
    </div>
  )
}

/**
 * An inline message. Problems ("bad") are alerts, read out as soon as they
 * appear; the rest are polite status messages. Pass role="note" for standing
 * advice that shouldn't be announced.
 */
export function Notice({
  tone = 'info',
  role,
  children
}: {
  tone?: 'info' | 'warn' | 'bad'
  role?: 'status' | 'alert' | 'note'
  children: ReactNode
}): JSX.Element {
  return (
    <div className={`notice notice-${tone}`} role={role ?? (tone === 'bad' ? 'alert' : 'status')}>
      {children}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }): JSX.Element {
  return (
    <div className="empty">
      <h2 className="empty-title">{title}</h2>
      {children ? <div className="empty-body">{children}</div> : null}
    </div>
  )
}

/** A page's top bar: title on the left, controls on the right. Drags the window on macOS. */
export function Toolbar({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }): JSX.Element {
  return (
    <header className="toolbar">
      <div className="toolbar-title">
        <h1>{title}</h1>
        {subtitle ? <span className="toolbar-subtitle">{subtitle}</span> : null}
      </div>
      <div className="toolbar-actions">{children}</div>
    </header>
  )
}
