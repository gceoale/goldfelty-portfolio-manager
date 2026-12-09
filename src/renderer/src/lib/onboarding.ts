import type { Wallet, WalletKind } from '@shared/types.ts'

/**
 * The pure parts of first-run setup: what the password fields say, and how
 * the wallets added so far are summarised. Kept free of React and of the
 * preload bridge so they can be tested directly.
 */

/** Mirrors MIN_PASSWORD_SCORE in src/main/crypto.ts (a test keeps them equal). */
export const MIN_SETUP_SCORE = 2

export interface PasswordStrength {
  score: number
  label: string
  problems: string[]
}

export interface PasswordCheck {
  /** One line under the first field: the rule before typing, the strength after. */
  hint: string
  /** Whether the strength is good enough to continue. */
  strongEnough: boolean
  /** Shown under the second field once it can no longer turn into a match. */
  mismatch: string | null
  /** Both fields filled, equal, and strong enough. */
  matches: boolean
  canContinue: boolean
}

/**
 * `strength` must be the score for `pw` itself: scoring is asynchronous, so a
 * stale score (for what was typed a keystroke ago) counts as no score yet.
 */
export function checkPassword(pw: string, pw2: string, strength: PasswordStrength | null): PasswordCheck {
  const scored = pw ? strength : null
  const strongEnough = !!scored && scored.score >= MIN_SETUP_SCORE
  let hint = 'At least 10 characters. A few unrelated words make a strong one that’s easy to remember.'
  if (pw && scored) {
    // A common password is the problem to fix first, whatever else it lacks.
    const first = scored.problems.find((p) => /common/i.test(p)) ?? scored.problems[0]
    if (!strongEnough) hint = `${scored.label}. ${first ?? 'Make it longer.'}`
    else hint = first ? `${scored.label}. To make it stronger: ${lowerFirst(first)}` : `${scored.label}.`
  } else if (pw) {
    hint = 'Checking…'
  }
  // While the second field is still a prefix of the first, the user is typing toward a match.
  const diverged = !!pw2 && pw2 !== pw && (pw2.length >= pw.length || !pw.startsWith(pw2))
  const matches = !!pw && pw === pw2
  return {
    hint,
    strongEnough,
    mismatch: diverged ? 'The passwords don’t match.' : null,
    matches,
    canContinue: strongEnough && matches
  }
}

function lowerFirst(text: string): string {
  return text ? text[0].toLowerCase() + text.slice(1) : text
}

/** How a wallet reaches Goldfelty, in a few words. */
export function kindLabel(kind: WalletKind): string {
  switch (kind) {
    case 'browser':
      return 'Browser extension'
    case 'hardware':
      return 'Hardware wallet, USB'
    case 'walletconnect':
      return 'Phone, WalletConnect'
    case 'frame':
      return 'Frame'
    default:
      return 'Tracked, read-only'
  }
}

export interface WalletGroup {
  key: string
  /** The wallet app or device, or the tracked address’s own name. */
  name: string
  kind: WalletKind
  color: string
  wallets: Wallet[]
}

/**
 * The wallets added during setup, one row per wallet app or device (a wallet
 * that shares five accounts is one row), tracked addresses one row each, in
 * the order they were added.
 */
export function groupWallets(wallets: Wallet[]): WalletGroup[] {
  const groups = new Map<string, WalletGroup>()
  const sorted = wallets.filter((w) => !w.archived).sort((a, b) => a.createdAt - b.createdAt)
  for (const w of sorted) {
    const key = w.kind === 'readonly' ? `readonly:${w.id}` : `${w.kind}:${w.connectionId ?? w.providerName ?? w.label}`
    const group = groups.get(key)
    if (group) group.wallets.push(w)
    else groups.set(key, { key, name: w.kind === 'readonly' ? w.label : (w.providerName ?? w.label), kind: w.kind, color: w.color, wallets: [w] })
  }
  return [...groups.values()]
}

/** "3 accounts connected and 1 address tracked", or null with none. */
export function walletSummary(wallets: Wallet[]): string | null {
  const live = wallets.filter((w) => !w.archived)
  const connected = live.filter((w) => w.kind !== 'readonly').length
  const tracked = live.length - connected
  const parts: string[] = []
  if (connected) parts.push(`${connected} account${connected === 1 ? '' : 's'} connected`)
  if (tracked) parts.push(`${tracked} address${tracked === 1 ? '' : 'es'} tracked`)
  return parts.length ? parts.join(' and ') : null
}
