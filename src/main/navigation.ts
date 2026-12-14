/**
 * Which URLs the app's own pages may load, and which may be handed to the
 * user's browser. Kept free of Electron so it can be tested directly.
 */

/**
 * True if url is the renderer itself: the same file (any #fragment), or in
 * development the same dev server origin. Nothing else may load in the window.
 */
export function isAppUrl(url: string, rendererUrl: string): boolean {
  let target: URL
  let app: URL
  try {
    target = new URL(url)
    app = new URL(rendererUrl)
  } catch {
    return false
  }
  if (target.username || target.password) return false
  if (app.protocol === 'file:') {
    return target.protocol === 'file:' && target.host === app.host && target.pathname === app.pathname
  }
  return (app.protocol === 'http:' || app.protocol === 'https:') && target.origin === app.origin
}

/**
 * The https URL to open in the user's browser, or null if this one shouldn't
 * be: anything but a plain https page could start some other local handler.
 */
export function externalUrl(url: string): string | null {
  if (typeof url !== 'string' || url.length > 2048) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) return null
    return parsed.toString()
  } catch {
    return null
  }
}
