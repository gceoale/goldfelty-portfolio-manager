/**
 * Where the main window opens, and the colour it shows before the page paints.
 *
 * Kept free of Electron so it can be tested directly: the caller passes in the
 * displays' work areas, primary first.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface WindowState {
  /** The window's normal (not maximised) bounds. */
  bounds: Rect
  maximized: boolean
}

export interface Placement {
  /** x and y are left out when the window should open centred. */
  bounds: { x?: number; y?: number; width: number; height: number }
  minWidth: number
  minHeight: number
  maximized: boolean
}

export const DEFAULT_SIZE = { width: 1240, height: 800 } as const
export const MIN_SIZE = { width: 960, height: 640 } as const
/** No real screen is bigger than this; anything larger is a damaged file. */
const MAX_EDGE = 16384
/** How much of a window must be on a screen for the screen to count as its home. */
const MIN_VISIBLE = { width: 120, height: 60 } as const

/** The page's own background (--bg in app.css), so the window never flashes white. */
export const BACKGROUND = { dark: '#1e1e1f', light: '#ffffff' } as const

export const backgroundFor = (dark: boolean): string => (dark ? BACKGROUND.dark : BACKGROUND.light)

const isInt = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max

/** Read a saved window state, or null if it isn't one. */
export function parseWindowState(raw: unknown): WindowState | null {
  if (!raw || typeof raw !== 'object') return null
  const { bounds, maximized } = raw as { bounds?: unknown; maximized?: unknown }
  if (!bounds || typeof bounds !== 'object') return null
  const { x, y, width, height } = bounds as Record<string, unknown>
  if (!isInt(x, -MAX_EDGE, MAX_EDGE) || !isInt(y, -MAX_EDGE, MAX_EDGE)) return null
  if (!isInt(width, 1, MAX_EDGE) || !isInt(height, 1, MAX_EDGE)) return null
  return { bounds: { x, y, width, height }, maximized: maximized === true }
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return { width: Math.max(0, width), height: Math.max(0, height) }
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), Math.max(lo, hi))

/**
 * Where to open the window: where it was last time, if that is still on a
 * screen, pulled fully onto that screen and shrunk to fit it; otherwise
 * centred on the primary screen. The minimum size never exceeds the screen.
 */
export function placeWindow(saved: WindowState | null, workAreas: Rect[]): Placement {
  const primary = workAreas[0] ?? { x: 0, y: 0, ...DEFAULT_SIZE }

  let home: Rect | null = null
  if (saved) {
    let best = 0
    for (const area of workAreas) {
      const o = overlap(saved.bounds, area)
      if (o.width < MIN_VISIBLE.width || o.height < MIN_VISIBLE.height) continue
      if (o.width * o.height > best) {
        best = o.width * o.height
        home = area
      }
    }
  }

  const screen = home ?? primary
  const minWidth = Math.min(MIN_SIZE.width, screen.width)
  const minHeight = Math.min(MIN_SIZE.height, screen.height)
  const want = saved && home ? saved.bounds : DEFAULT_SIZE
  const width = clamp(want.width, minWidth, screen.width)
  const height = clamp(want.height, minHeight, screen.height)

  if (!saved || !home) {
    return { bounds: { width, height }, minWidth, minHeight, maximized: saved?.maximized ?? false }
  }
  return {
    bounds: {
      x: clamp(saved.bounds.x, screen.x, screen.x + screen.width - width),
      y: clamp(saved.bounds.y, screen.y, screen.y + screen.height - height),
      width,
      height
    },
    minWidth,
    minHeight,
    maximized: saved.maximized
  }
}

export function sameState(a: WindowState | null, b: WindowState | null): boolean {
  if (!a || !b) return a === b
  return (
    a.maximized === b.maximized &&
    a.bounds.x === b.bounds.x &&
    a.bounds.y === b.bounds.y &&
    a.bounds.width === b.bounds.width &&
    a.bounds.height === b.bounds.height
  )
}
