/*
 * Small, DOM-free helpers behind the shared UI primitives in ui.tsx.
 * Kept separate so they can be tested without a browser.
 */

export const INK_LIGHT = '#ffffff'
export const INK_DARK = '#1a1a1a'
/** Below this contrast with white, a disc's text switches to dark ink. Low enough that classic brand oranges (Bitcoin, MetaMask) keep their white. */
export const MIN_LIGHT_INK_CONTRAST = 2.2

/** Parses #rgb, #rrggbb (alpha ignored) or rgb()/rgba() into 0-255 channels. Null if it can't. */
export function parseColor(color: string | null | undefined): [number, number, number] | null {
  if (!color) return null
  const c = color.trim().toLowerCase()
  let m = /^#([0-9a-f]{3,4})$/.exec(c)
  if (m) {
    const [r, g, b] = m[1].split('').map((h) => parseInt(h + h, 16))
    return [r, g, b]
  }
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(c)
  if (m) {
    const n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(c)
  if (m) {
    const rgb = [Number(m[1]), Number(m[2]), Number(m[3])]
    if (rgb.every((v) => v <= 255)) return rgb as [number, number, number]
  }
  return null
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast ratio between two luminances, 1 to 21. */
export function contrast(a: number, b: number): number {
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * The text colour for a monogram on a brand-coloured disc. White reads best on
 * most brand colours, so it stays unless the background is too light for it
 * (yellows, limes, pale oranges), where dark ink takes over.
 */
export function readableInk(background: string | null | undefined): string {
  const rgb = parseColor(background)
  if (!rgb) return INK_LIGHT
  return contrast(1, luminance(rgb)) >= MIN_LIGHT_INK_CONTRAST ? INK_LIGHT : INK_DARK
}

/** Up to three characters for an asset disc, e.g. "USDC.e" → "USD", "wBTC" stays as written. */
export function assetMark(symbol: string): string {
  const clean = (symbol ?? '').replace(/[^\p{L}\p{N}$]/gu, '')
  return Array.from(clean || symbol || '?').slice(0, 3).join('')
}

/** Font size for an asset disc: short marks get a larger face so they fill the circle evenly. */
export function assetMarkSize(mark: string, size: number): number {
  const len = Array.from(mark).length
  return Math.max(7, Math.round(size * (len <= 1 ? 0.5 : len === 2 ? 0.42 : 0.33)))
}

/**
 * Roving focus for radio groups and similar: the index a key should move to,
 * or null when the key isn't a navigation key. Wraps at both ends.
 */
export function rovingIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null
  const from = current < 0 || current >= count ? 0 : current
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (from + 1) % count
    case 'ArrowLeft':
    case 'ArrowUp':
      return (from - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

/**
 * Focus trap: where Tab (or Shift+Tab) should go, given the index of the
 * focused element among the dialog's focusable elements (-1 if focus is on the
 * dialog itself or outside it). Null means let the browser move focus normally.
 * -1 as a result means focus the dialog itself (it has nothing focusable).
 */
export function trapIndex(active: number, count: number, shift: boolean): number | null {
  if (count === 0) return -1
  if (active < 0) return shift ? count - 1 : 0
  if (shift && active === 0) return count - 1
  if (!shift && active === count - 1) return 0
  return null
}

/** Adds an id to a space-separated id list (aria-describedby and friends), once. */
export function addIdRef(list: string | null | undefined, id: string): string {
  const ids = (list ?? '').split(/\s+/).filter(Boolean)
  if (!ids.includes(id)) ids.push(id)
  return ids.join(' ')
}

/** Removes an id from a space-separated id list. Empty string when nothing is left. */
export function removeIdRef(list: string | null | undefined, id: string): string {
  return (list ?? '')
    .split(/\s+/)
    .filter((x) => x && x !== id)
    .join(' ')
}

/** What a keyboard user can Tab to inside a container. */
export const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'
