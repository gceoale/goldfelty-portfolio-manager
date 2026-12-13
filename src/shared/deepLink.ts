/**
 * Parsing for links handed to the desktop app.
 *
 * Kept free of Electron so it can be tested directly. Since 1.1.1 a link can
 * only bring Goldfelty to the front: nothing that arrives this way reaches
 * the wallet layer, so a link on a web page cannot start a connection,
 * a signature or a transfer.
 *
 * Exactly these are accepted; anything else, including extra paths, query
 * strings, fragments, credentials or ports, is refused:
 *
 *   goldfelty://                  open the app
 *   goldfelty://open              the same
 *   https://goldfelty.com/open    the same, for clients that only follow https
 */

export const PROTOCOL = 'goldfelty'
export const WEB_ORIGIN = 'https://goldfelty.com'
/** Real links are a few dozen characters. */
const MAX_LENGTH = 256

export interface DeepLink {
  action: 'open'
}

/**
 * The accepted forms in full, matched on the text as given rather than on
 * what a URL parser makes of it, so percent-escapes, dot segments,
 * backslashes, credentials, ports, queries and fragments can't slip through
 * normalisation.
 */
const ACCEPTED = [/^goldfelty:\/\/(open)?\/?$/i, /^https:\/\/goldfelty\.com\/open\/?$/i]

export function parseDeepLink(raw: unknown): DeepLink | null {
  if (typeof raw !== 'string' || raw.length > MAX_LENGTH) return null
  if (!ACCEPTED.some((re) => re.test(raw))) return null
  // Belt and braces: it must also parse as what it looks like.
  try {
    const url = new URL(raw)
    const ours = url.protocol === `${PROTOCOL}:` || (url.protocol === 'https:' && url.origin === WEB_ORIGIN)
    return ours ? { action: 'open' } : null
  } catch {
    return null
  }
}

/**
 * Pull a link out of raw argv, which is how Windows and Linux deliver them.
 * Only arguments in our own scheme are looked at; flags and paths are skipped.
 */
export function linkFromArgv(argv: readonly unknown[]): DeepLink | null {
  if (!Array.isArray(argv)) return null
  for (const arg of argv) {
    if (typeof arg !== 'string' || !arg.toLowerCase().startsWith(`${PROTOCOL}:`)) continue
    const link = parseDeepLink(arg)
    if (link) return link
  }
  return null
}
