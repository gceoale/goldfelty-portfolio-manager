/**
 * Pure helpers behind the sidebar and the command palette: fuzzy matching
 * and wallet ordering. No React and no app state, so they can be tested alone.
 */

export interface FuzzyMatch {
  score: number
  /** Positions in the text that matched, for highlighting. */
  indices: number[]
}

const WORD_BREAK = /[\s\-_./:·()]/

/**
 * Match `query` against `text` as an in-order subsequence, case-insensitively.
 * Returns null when some query character can't be placed. Higher scores mean
 * a better match: a prefix beats a word start, which beats a run of letters,
 * which beats scattered letters. Spaces in the query are ignored.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const q = query.toLowerCase().replace(/\s+/g, '')
  if (!q) return { score: 0, indices: [] }
  const t = text.toLowerCase()

  // A plain substring is the strongest signal; prefer it where it exists,
  // and prefer an occurrence that starts a word ("lock" in “Unlock or Lock”).
  let at = t.indexOf(q)
  if (at !== -1) {
    for (let i = at; i !== -1; i = t.indexOf(q, i + 1)) {
      if (i === 0 || WORD_BREAK.test(t[i - 1])) {
        at = i
        break
      }
    }
    const wordStart = at === 0 || WORD_BREAK.test(t[at - 1])
    const indices = Array.from({ length: q.length }, (_, i) => at + i)
    const score = 100 + q.length * 10 + (at === 0 ? 60 : wordStart ? 40 : 0) - at - (t.length - q.length) * 0.5
    return { score, indices }
  }

  // Otherwise walk forward, preferring characters that start a word.
  const indices: number[] = []
  let score = 0
  let from = 0
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi]
    let pick = -1
    // Look for this character at the start of a word first...
    for (let i = from; i < t.length; i++) {
      if (t[i] === ch && (i === 0 || WORD_BREAK.test(t[i - 1]))) {
        pick = i
        break
      }
    }
    // ...unless it simply continues the previous match.
    const next = t.indexOf(ch, from)
    if (next === -1) return null
    // A word start further on is only worth it if the rest of the query still fits after it.
    if (pick === -1 || (indices.length && next === indices[indices.length - 1] + 1) || !fits(q, qi + 1, t, pick + 1)) pick = next
    const prev = indices.length ? indices[indices.length - 1] : -2
    const wordStart = pick === 0 || WORD_BREAK.test(t[pick - 1])
    score += 10
    if (pick === prev + 1) score += 15
    if (wordStart) score += 20
    score -= Math.min(pick - prev - 1, 10) * 0.5
    indices.push(pick)
    from = pick + 1
  }
  score -= (t.length - q.length) * 0.25
  return { score, indices }
}

/** Whether q[qi..] is a subsequence of t[ti..]. */
function fits(q: string, qi: number, t: string, ti: number): boolean {
  for (; qi < q.length; qi++) {
    ti = t.indexOf(q[qi], ti)
    if (ti === -1) return false
    ti++
  }
  return true
}

export interface Searchable {
  title: string
  /** Extra words that should find this entry but aren't shown, e.g. an address. */
  keywords?: string[]
}

export interface Ranked<T> {
  item: T
  score: number
  /** Matched positions in the title; empty when only a keyword matched. */
  indices: number[]
}

/**
 * Filter and order `items` for a query. Title matches outrank keyword-only
 * matches; ties keep the original order, so callers decide what comes first.
 * An empty query returns everything, in order.
 */
export function rank<T extends Searchable>(items: T[], query: string): Array<Ranked<T>> {
  if (!query.trim()) return items.map((item) => ({ item, score: 0, indices: [] }))
  const out: Array<Ranked<T> & { order: number }> = []
  items.forEach((item, order) => {
    const title = fuzzyMatch(query, item.title)
    let best: Ranked<T> | null = title ? { item, score: title.score, indices: title.indices } : null
    for (const word of item.keywords ?? []) {
      const m = fuzzyMatch(query, word)
      // Keywords count for a little less than the visible title.
      if (m && (!best || m.score * 0.8 > best.score)) best = { item, score: m.score * 0.8, indices: [] }
    }
    if (best) out.push({ ...best, order })
  })
  out.sort((a, b) => b.score - a.score || a.order - b.order)
  return out.map(({ item, score, indices }) => ({ item, score, indices }))
}

/** Split text into runs that are and aren't highlighted, for rendering. */
export function highlightRuns(text: string, indices: number[]): Array<{ text: string; hit: boolean }> {
  if (!indices.length) return [{ text, hit: false }]
  const hits = new Set(indices)
  const runs: Array<{ text: string; hit: boolean }> = []
  for (let i = 0; i < text.length; i++) {
    const hit = hits.has(i)
    const last = runs[runs.length - 1]
    if (last && last.hit === hit) last.text += text[i]
    else runs.push({ text: text[i], hit })
  }
  return runs
}

/* ---- wallet ordering ---------------------------------------------------------- */

export type WalletSort = 'value' | 'name' | 'app'

export const WALLET_SORTS: Array<{ value: WalletSort; label: string }> = [
  { value: 'value', label: 'Value' },
  { value: 'name', label: 'Name' },
  { value: 'app', label: 'Wallet app' }
]

export interface SortableWallet {
  id: string
  label: string
  kind: string
  providerName: string | null
  archived: boolean
}

export interface WalletGroup<W> {
  key: string
  /** Shown above the group; null for the main, unlabelled list. */
  label: string | null
  wallets: W[]
  total: number
}

const KIND_LABEL: Record<string, string> = {
  browser: 'Browser wallets',
  frame: 'Frame',
  walletconnect: 'Phone wallets',
  hardware: 'Hardware wallets'
}

const byName = (a: SortableWallet, b: SortableWallet): number => a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true })

/**
 * Lay out the sidebar's wallet list. Archived wallets are left out. Read-only
 * wallets can't send, so they always sit in their own group at the end.
 *
 * - `value`: one list, largest first; equal values keep the stored order.
 *   Read-only wallets are ordered the same way, within their own group.
 * - `name`: one list, A to Z.
 * - `app`: a group per wallet app, the largest group first, largest wallet first within it.
 */
export function arrangeWallets<W extends SortableWallet>(wallets: W[], values: ReadonlyMap<string, number>, sort: WalletSort): Array<WalletGroup<W>> {
  const value = (w: W): number => values.get(w.id) ?? 0
  const sum = (list: W[]): number => list.reduce((s, w) => s + value(w), 0)
  const byValue = (a: W, b: W): number => value(b) - value(a)
  const ordered = sort === 'name' ? byName : byValue
  const live = wallets.filter((w) => !w.archived && w.kind !== 'readonly')
  const readonly = wallets.filter((w) => !w.archived && w.kind === 'readonly').sort(ordered)

  let groups: Array<WalletGroup<W>>
  if (sort === 'app') {
    const map = new Map<string, W[]>()
    for (const w of live) {
      const label = w.providerName?.trim() || KIND_LABEL[w.kind] || 'Other'
      const list = map.get(label) ?? []
      list.push(w)
      map.set(label, list)
    }
    groups = [...map.entries()]
      .map(([label, list]) => ({ key: `app:${label}`, label, wallets: list.sort((a, b) => byValue(a, b) || byName(a, b)), total: sum(list) }))
      .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
  } else {
    const list = [...live].sort(ordered)
    groups = list.length ? [{ key: 'all', label: null, wallets: list, total: sum(list) }] : []
  }
  if (readonly.length) groups.push({ key: 'readonly', label: 'Read-only', wallets: readonly, total: sum(readonly) })
  return groups
}

export function isWalletSort(value: unknown): value is WalletSort {
  return value === 'value' || value === 'name' || value === 'app'
}

/** Archived ("hidden") wallets, A to Z, for the sidebar's Hidden list and the palette. */
export function hiddenWallets<W extends SortableWallet>(wallets: W[]): W[] {
  return wallets.filter((w) => w.archived).sort(byName)
}

/* ---- keyboard ----------------------------------------------------------------- */

export type Step = 'next' | 'prev' | 'first' | 'last' | 'page-down' | 'page-up'

interface KeyLike {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}

/**
 * Which way a key moves through a list, or null if it doesn't. Arrow keys and
 * Page Up/Down always do; Home/End only where they don't belong to a text
 * field, and Ctrl+N / Ctrl+P (the macOS and Emacs habit) only where asked.
 */
export function stepForKey(e: KeyLike, options: { homeEnd?: boolean; emacs?: boolean } = {}): Step | null {
  if (e.metaKey || e.altKey || e.shiftKey) return null
  if (e.ctrlKey) {
    if (!options.emacs) return null
    if (e.key === 'n' || e.key === 'N') return 'next'
    if (e.key === 'p' || e.key === 'P') return 'prev'
    return null
  }
  switch (e.key) {
    case 'ArrowDown':
      return 'next'
    case 'ArrowUp':
      return 'prev'
    case 'PageDown':
      return 'page-down'
    case 'PageUp':
      return 'page-up'
    case 'Home':
      return options.homeEnd ? 'first' : null
    case 'End':
      return options.homeEnd ? 'last' : null
    default:
      return null
  }
}

/**
 * The index a step lands on in a list of `count` items. Up and down wrap
 * around; a page jump stops at the ends. A current index of -1 means nothing
 * is chosen yet. An empty list always gives -1.
 */
export function stepIndex(current: number, count: number, step: Step, page = 8): number {
  if (count <= 0) return -1
  const at = Math.min(current, count - 1)
  switch (step) {
    case 'first':
      return 0
    case 'last':
      return count - 1
    case 'next':
      return at < 0 ? 0 : (at + 1) % count
    case 'prev':
      return at < 0 ? count - 1 : (at - 1 + count) % count
    case 'page-down':
      return Math.min(count - 1, Math.max(at, 0) + page)
    case 'page-up':
      return Math.max(0, at - page)
  }
}

/** How a Cmd/Ctrl shortcut reads on this platform: “⌘K” on a Mac, “Ctrl+K” elsewhere. */
export function shortcutLabel(key: string, platform: string | null | undefined): string {
  const k = key.length === 1 ? key.toUpperCase() : key
  return platform === 'darwin' ? `⌘${k}` : `Ctrl+${k}`
}

/** Cmd+K on a Mac, Ctrl+K elsewhere: the command palette’s shortcut. */
export function isPaletteShortcut(e: KeyLike, platform: string | null | undefined): boolean {
  if (e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return false
  return platform === 'darwin' ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey
}

/* ---- command palette ------------------------------------------------------------- */

const PALETTE_EVENT = 'goldfelty:command-palette'

/** Open the command palette from anywhere in the renderer (it listens for this). */
export function openCommandPalette(): void {
  window.dispatchEvent(new Event(PALETTE_EVENT))
}

export function onOpenCommandPalette(handler: () => void): () => void {
  window.addEventListener(PALETTE_EVENT, handler)
  return () => window.removeEventListener(PALETTE_EVENT, handler)
}

/* ---- update indicator -------------------------------------------------------------- */

/** The parts of the updater's status the sidebar reads. */
export interface UpdateStatusLike {
  state: string
  current: string
  latest: string | null
  progress: number | null
  kind: string
  message: string | null
  releaseUrl: string | null
}

export interface UpdateBadge {
  /** `ready` and `available` ask for a click; `busy` is progress to watch. */
  tone: 'ready' | 'available' | 'busy'
  label: string
  /** The longer explanation, for the tooltip. */
  title: string
  action: 'install' | 'download' | 'release' | 'settings' | null
  /** 0 to 1 while downloading, when known. */
  progress: number | null
}

/**
 * What the sidebar says about updates, if anything. It stays quiet when
 * there’s nothing to do (up to date, checking, an error the Settings page
 * explains), so it only appears when something is worth a glance.
 */
export function updateBadge(u: UpdateStatusLike | null): UpdateBadge | null {
  if (!u) return null
  const version = u.latest ? `version ${u.latest}` : 'the new version'
  switch (u.state) {
    case 'available':
      return { tone: 'available', label: 'Update available', title: `Download ${version}`, action: 'download', progress: null }
    case 'downloading': {
      const pct = u.progress === null ? null : Math.max(0, Math.min(1, u.progress))
      return {
        tone: 'busy',
        label: pct === null ? 'Downloading update' : `Downloading update ${Math.round(pct * 100)}%`,
        title: `Downloading ${version}`,
        action: null,
        progress: pct
      }
    }
    case 'ready':
      return u.message
        ? { tone: 'available', label: 'Finish updating', title: u.message, action: 'settings', progress: null }
        : { tone: 'ready', label: 'Restart to update', title: `Install ${version} and restart`, action: 'install', progress: null }
    case 'installing':
      return { tone: 'busy', label: 'Installing update', title: `Installing ${version}`, action: null, progress: null }
    case 'manual':
      // A dev build is always “manual”; only mention a real, newer release.
      if (u.kind === 'dev' || !u.latest || u.latest === u.current) return null
      return {
        tone: 'available',
        label: `Version ${u.latest} available`,
        title: u.message ?? `Version ${u.latest} is available from the release page.`,
        action: u.releaseUrl ? 'release' : 'settings',
        progress: null
      }
    default:
      return null
  }
}
