/**
 * The connect sheet's logic, kept free of React and the DOM so it can be
 * tested on its own: wallet search, what to suggest after a failed
 * connection, which hardware step an error points at, and the small
 * formatting the sheet needs.
 */

export type ConnectKind = 'browser' | 'hardware' | 'frame' | 'phone' | 'track'

export interface SearchEntry {
  name: string
  kind: ConnectKind
  /** Other names the wallet goes by. */
  aliases?: string[]
  /** Chain families it connects for (`evm`, `utxo`, `solana`, `tron`, `xrp`). */
  families?: string[]
  /** Words that describe the way in, e.g. `usb` for hardware. */
  keywords?: string[]
  /** Found in the user's browser right now; ranks a little higher. */
  detected?: boolean
}

/** Words people type for a chain, by family. Matched as prefixes. */
const FAMILY_WORDS: Record<string, string[]> = {
  evm: ['ethereum', 'eth', 'evm', 'erc20', 'polygon', 'arbitrum', 'optimism', 'base', 'bnb', 'bsc', 'avalanche'],
  utxo: ['bitcoin', 'btc', 'ordinals'],
  solana: ['solana', 'sol', 'spl'],
  tron: ['tron', 'trx', 'trc20'],
  xrp: ['xrp', 'ripple']
}

/** Lower-case, accents gone, punctuation as spaces, runs of spaces as one. */
export function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const compact = (text: string): string => text.replace(/ /g, '')

/** How well `entry` matches an already-normalised query. 0 means not at all. */
export function scoreEntry(q: string, entry: SearchEntry): number {
  if (!q) return 1
  const cq = compact(q)
  const name = normalise(entry.name)
  const aliases = (entry.aliases ?? []).map(normalise)
  let score = 0
  if (name === q || compact(name) === cq) score = 100
  else if (name.startsWith(q) || compact(name).startsWith(cq)) score = 80
  else if (name.split(' ').some((w) => w.startsWith(q))) score = 65
  else if (aliases.some((a) => a === q || compact(a) === cq)) score = 60
  else if (aliases.some((a) => a.startsWith(q) || compact(a).startsWith(cq) || a.split(' ').some((w) => w.startsWith(q)))) score = 50
  else if (compact(name).includes(cq)) score = 40
  else if (aliases.some((a) => compact(a).includes(cq))) score = 30
  else if (cq.length >= 2 && (entry.keywords ?? []).some((k) => compact(normalise(k)).startsWith(cq))) score = 25
  else if (cq.length >= 3 && (entry.families ?? []).some((f) => (FAMILY_WORDS[f] ?? [f]).some((w) => w.startsWith(cq)))) score = 20
  if (score && entry.detected) score += 5
  return score
}

/**
 * Entries that match `query`, best first. Ties keep their original order,
 * so the sheet's own ordering (found-in-browser first, then the registry's
 * order) carries through. An empty query returns everything as given.
 */
export function searchEntries<T extends SearchEntry>(query: string, entries: T[]): T[] {
  const q = normalise(query)
  if (!q) return entries.slice()
  return entries
    .map((entry, i) => ({ entry, i, score: scoreEntry(q, entry) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.entry)
}

/* ---- after a failed connection ---------------------------------------------------- */

export type ConnectAction = 'retry' | 'install' | 'copy-link' | 'get-frame'

export interface Advice {
  /** What to do next, when the error message itself doesn't already say. */
  next: string | null
  /** Buttons to offer, in order. */
  actions: ConnectAction[]
}

const isDeclined = (code: string | undefined, message: string): boolean =>
  code === '4001' || code === 'ACTION_REJECTED' || /\b(declin|reject|denied|cancel)/i.test(message)

/**
 * The next step after a browser-extension or Frame connection fails, from
 * the error's code (as the main process sends it) and its message.
 */
export function adviceFor(via: 'browser' | 'frame', code: string | undefined, message: string, hasHomepage = false): Advice {
  if (via === 'frame') {
    if (code === 'FRAME_UNAVAILABLE') return { next: null, actions: ['retry', 'get-frame'] }
    if (isDeclined(code, message)) return { next: 'Nothing was connected. Try again when you’re ready.', actions: ['retry'] }
    if (code === 'NO_ACCOUNTS') return { next: 'In Frame, choose an account for Goldfelty, then try again.', actions: ['retry'] }
    if (code === 'FRAME_CLOSED') return { next: 'Check that Frame is still open, then try again.', actions: ['retry', 'get-frame'] }
    return { next: null, actions: ['retry'] }
  }
  switch (code) {
    // The wallet already has a connection request waiting (MetaMask’s code for it).
    case '-32002':
      return { next: 'Click the wallet’s icon in your browser’s toolbar and answer the request waiting there.', actions: ['retry'] }
    case 'NOT_INSTALLED':
      return {
        next: 'Install it and set it up, then try again. If it’s in a different browser, copy a one-time link and open it there.',
        actions: hasHomepage ? ['install', 'retry', 'copy-link'] : ['retry', 'copy-link']
      }
    case 'TIMEOUT':
      // Two kinds: the connector never opened, or the wallet never answered.
      if (/connector/i.test(message)) {
        return { next: 'If no tab opened, copy a one-time link and open it in the browser that has your wallet.', actions: ['retry', 'copy-link'] }
      }
      return { next: 'The request may still be waiting behind the wallet’s icon in your browser’s toolbar.', actions: ['retry'] }
    case 'BRIDGE_CLOSED':
    case 'BRIDGE_STOPPED':
    case 'PAGE_CLOSED':
    case 'NOT_FOUND':
      return { next: 'Trying again opens the connector in your browser.', actions: ['retry', 'copy-link'] }
    case 'LOCKED':
      return { next: null, actions: ['retry'] }
    case 'NO_ACCOUNTS':
      return { next: 'Make sure the wallet has an account and that you allowed at least one when it asked.', actions: ['retry'] }
  }
  if (isDeclined(code, message)) return { next: 'Nothing was connected. Try again when you’re ready.', actions: ['retry'] }
  return { next: null, actions: ['retry'] }
}

/* ---- hardware wallets ----------------------------------------------------------------- */

export type HardwareDevice = 'ledger' | 'trezor'

/** The things to do before Goldfelty can read a device, in order. */
export function hardwareSteps(device: HardwareDevice): string[] {
  if (device === 'ledger') {
    return ['Plug your Ledger into this computer with its USB cable.', 'Unlock it with its PIN.', 'Open the Ethereum app on it.']
  }
  return [
    'Plug your Trezor into this computer with its USB cable.',
    'Unlock it. A Trezor Model One asks for its PIN here, on a scrambled keypad.',
    'Close Trezor Suite if it’s open, so the Trezor is free.'
  ]
}

/** Which of `hardwareSteps(device)` an error points at, or null if none. */
export function hardwareStepFor(device: HardwareDevice, code: string | undefined, message = ''): number | null {
  if (code === 'NO_DEVICE') return 0
  if (code === 'LOCKED' || code === 'BAD_PIN') return 1
  if (device === 'ledger' && code === 'APP_NOT_OPEN') return 2
  if (device === 'trezor' && /another (window|app|application|session)|in use|occupied|already running|call in progress/i.test(message)) return 2
  return null
}

/* ---- small formatting -------------------------------------------------------------------- */

/** Time left as m:ss, never below 0:00. */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/**
 * The keypad position a key press stands for on the Trezor PIN pad, 1 to 9,
 * or null. The pad is laid out like a numeric keypad (7 8 9 on top), so the
 * number keys map straight onto it, as on Trezor’s own.
 */
export function pinPosition(key: string): number | null {
  return /^[1-9]$/.test(key) ? Number(key) : null
}

/** Where each keypad position sits, for screen readers. */
export function pinPositionLabel(n: number): string {
  const row = n >= 7 ? 'top' : n >= 4 ? 'middle' : 'bottom'
  const col = n % 3 === 1 ? 'left' : n % 3 === 2 ? 'centre' : 'right'
  return row === 'middle' && col === 'centre' ? 'Centre' : `${row[0].toUpperCase()}${row.slice(1)} ${col}`
}
