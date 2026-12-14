import { app } from 'electron'
import { linkFromArgv, parseDeepLink, PROTOCOL, type DeepLink } from '../shared/deepLink.ts'

export { PROTOCOL, parseDeepLink, linkFromArgv, type DeepLink }

/**
 * Deep links and second launches.
 *
 * Both only ever bring the window forward. A link is parsed strictly (see
 * shared/deepLink.ts) and nothing in it is acted on beyond that; one that
 * doesn't parse is dropped, though a second launch still shows the window.
 */

/** Called with the link, or null for a plain second launch. */
type Handler = (link: DeepLink | null) => void

let handler: Handler | null = null
/** Something asked for the window before there was one to show. */
let pending: { link: DeepLink | null } | null = null

function deliver(link: DeepLink | null): void {
  if (handler) handler(link)
  // Every link means the same thing, so one waiting is enough; a link wins
  // over a plain launch.
  else if (!pending || link) pending = { link }
}

/** Set what brings the window forward. Anything that arrived earlier is passed on now. */
export function onBringForward(fn: Handler): void {
  handler = fn
  if (pending) {
    const { link } = pending
    pending = null
    fn(link)
  }
}

/**
 * Register as the handler for goldfelty:// and start listening. Call once,
 * at startup, before the app is ready (macOS sends open-url that early), and
 * only in the instance holding the single-instance lock.
 */
export function registerDeepLinks(): void {
  if (process.defaultApp && process.argv.length >= 2) {
    // In development the executable is Electron itself, so the protocol has to
    // be registered against the script path for the OS to hand links back.
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [process.argv[1]])
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL)
  }

  // macOS delivers links as an event rather than on argv, both at launch and later.
  app.on('open-url', (event, url) => {
    event.preventDefault()
    const link = parseDeepLink(url)
    if (link) deliver(link)
  })

  // A second launch, with or without a link (Windows and Linux put it on argv).
  app.on('second-instance', (_event, argv) => {
    deliver(linkFromArgv(argv))
  })

  // A cold start from a link on Windows and Linux.
  const initial = linkFromArgv(process.argv)
  if (initial) deliver(initial)
}
