import { createHash } from 'node:crypto'
import { spawn, execFile, execFileSync } from 'node:child_process'
import { accessSync, constants, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync, chmodSync, copyFileSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'
import type { InstallKind, UpdateStatus } from '../shared/types.ts'

/**
 * Updates, from this repository's GitHub releases.
 *
 * Each copy of the app updates the way it was installed: the Mac app
 * replaces itself, the Windows installer runs the new installer silently,
 * the portable .exe swaps in the new one, an AppImage replaces its file,
 * .deb and .rpm installs go through the system's package tools, and a
 * tar.gz folder is swapped for the new one. Where none of that is possible
 * (the app is running from a disk image, say), it says so and links the
 * release instead.
 *
 * Order matters. SHA256SUMS.txt is fetched first, and a file it doesn’t
 * list is never downloaded. The file goes to a .part name, is hashed as it
 * arrives, and is renamed only once its hash matches both SHA256SUMS.txt
 * and the digest GitHub records for it. Nothing is opened or run before
 * that. Requests go only to GitHub, over HTTPS.
 *
 * GitHub is asked politely: network errors are retried a few times with a
 * growing pause, and a rate limit (403 or 429 with x-ratelimit-reset or
 * retry-after) stops all requests until GitHub says to come back. A release
 * that is still uploading counts as “not ready yet”, and is tried again
 * later without showing an error.
 */

export const REPO = 'gceoale/goldfelty-portfolio-manager'
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`
const API = `https://api.github.com/repos/${REPO}`
/** Hosts a release download may come from or redirect through. */
const HOSTS = new Set(['api.github.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'github-releases.githubusercontent.com'])
const SUMS_NAME = 'SHA256SUMS.txt'
/** A tar.gz update is unpacked beside the install, in a folder named this plus the version. */
const UNPACK_PREFIX = '.goldfelty-update-'
const MAX_ASSET_BYTES = 600 * 1024 * 1024
const MAX_SUMS_BYTES = 1024 * 1024
const MAX_API_BYTES = 8 * 1024 * 1024
const CHECK_EVERY_MS = 6 * 3_600_000
const FIRST_CHECK_MS = 30_000
/** A release still uploading is looked at again after this long. */
const NOT_READY_RETRY_MS = 15 * 60_000
/** After a background check fails outright, the next try waits this long, doubling each time. */
const FAILED_CHECK_RETRY_MS = 15 * 60_000
/** GitHub’s rate-limit window is an hour; a reset further out than that is not believed. */
const MAX_RATE_LIMIT_WAIT_MS = 3_600_000

/* ---- Versions ------------------------------------------------------------------------ */

export interface SemVer {
  major: number
  minor: number
  patch: number
  /** Pre-release identifiers ("beta", 2 for -beta.2); empty for a release. */
  pre: Array<string | number>
}

const SEMVER = /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export function parseSemver(v: string): SemVer | null {
  const m = SEMVER.exec(String(v).trim())
  if (!m) return null
  const pre = m[4] ? m[4].split('.').map((p) => (/^(0|[1-9]\d{0,8})$/.test(p) ? Number(p) : p)) : []
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre }
}

/** Semantic-version order: negative, zero or positive, or null if either isn’t a version. Build metadata is ignored. */
export function compareVersions(a: string, b: string): number | null {
  const x = parseSemver(a)
  const y = parseSemver(b)
  if (!x || !y) return null
  for (const k of ['major', 'minor', 'patch'] as const) if (x[k] !== y[k]) return x[k] - y[k]
  // A pre-release comes before its release.
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i]
    const q = y.pre[i]
    if (p === undefined) return -1
    if (q === undefined) return 1
    if (p === q) continue
    if (typeof p === 'number' && typeof q === 'number') return p - q
    // Numeric identifiers sort before alphanumeric ones.
    if (typeof p === 'number') return -1
    if (typeof q === 'number') return 1
    return p < q ? -1 : 1
  }
  return 0
}

/** Only a full release (no pre-release suffix) strictly above the running version counts. */
export function isNewer(candidate: string, current: string): boolean {
  const c = parseSemver(candidate)
  if (!c || c.pre.length) return false
  const order = compareVersions(candidate, current)
  return order !== null && order > 0
}

/* ---- Release files ------------------------------------------------------------------- */

export const KIND_LABEL: Record<InstallKind, string> = {
  mac: 'Mac app',
  nsis: 'Windows installer',
  portable: 'Windows portable app',
  appimage: 'AppImage',
  deb: 'Debian/Ubuntu package (.deb)',
  rpm: 'Fedora/openSUSE package (.rpm)',
  targz: 'Linux folder (.tar.gz)',
  dev: 'Development build'
}

/**
 * The release file that updates this kind of install, as GitHub names it
 * (it turns the spaces in "Goldfelty Portfolio Manager" into dots).
 */
export function assetNameFor(kind: InstallKind, arch: 'x64' | 'arm64', version: string): string | null {
  const product = 'Goldfelty.Portfolio.Manager'
  const pkg = 'goldfelty-portfolio-manager'
  switch (kind) {
    case 'mac':
      // The .dmg and the .zip hold the same app; the .zip can be unpacked without mounting anything.
      return `${product}-${version}-${arch}-mac.zip`
    case 'nsis':
      return `${product}-${version}-${arch}-setup.exe`
    case 'portable':
      return `${product}-${version}-${arch}-portable.exe`
    case 'appimage':
      return `${product}-${version}-${arch === 'x64' ? 'x86_64' : 'arm64'}.AppImage`
    case 'deb':
      return `${pkg}_${version}_${arch === 'x64' ? 'amd64' : 'arm64'}.deb`
    case 'rpm':
      return `${pkg}-${version}.${arch === 'x64' ? 'x86_64' : 'aarch64'}.rpm`
    case 'targz':
      return `${pkg}-${version}-${arch}.tar.gz`
    default:
      return null
  }
}

/** SHA256SUMS.txt lines: "<hex>  <name>". */
export function parseSums(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim())
    if (m) out.set(m[2].trim(), m[1].toLowerCase())
  }
  return out
}

/* ---- How this copy was installed ------------------------------------------------------ */

export interface InstallInfo {
  kind: InstallKind
  /** What gets replaced: the .app, the portable .exe, the AppImage, or the tar.gz folder. */
  target: string | null
  /** Why this install can't update itself, if it can't. */
  blocked: string | null
}

export interface InstallEnv {
  platform: NodeJS.Platform
  execPath: string
  env: Record<string, string | undefined>
  isPackaged: boolean
  /** Which package manager owns a file, if any. */
  owner: (path: string) => 'deb' | 'rpm' | null
  writable: (path: string) => boolean
}

/** Work out how this copy was installed, from where it runs and what launched it. */
export function detectInstall(e: InstallEnv): InstallInfo {
  if (!e.isPackaged) return { kind: 'dev', target: null, blocked: 'Development builds don’t update themselves.' }
  if (e.platform === 'darwin') {
    const app = e.execPath.replace(/\/Contents\/MacOS\/[^/]+$/, '')
    if (!app.endsWith('.app')) return { kind: 'mac', target: null, blocked: 'Couldn’t find the app bundle.' }
    if (app.startsWith('/Volumes/') || app.includes('/AppTranslocation/')) {
      return { kind: 'mac', target: app, blocked: 'Move Goldfelty to your Applications folder to get updates.' }
    }
    if (!e.writable(dirname(app)) || !e.writable(app)) return { kind: 'mac', target: app, blocked: 'Goldfelty’s folder isn’t writable, so it can’t update itself.' }
    return { kind: 'mac', target: app, blocked: null }
  }
  if (e.platform === 'win32') {
    const portable = e.env.PORTABLE_EXECUTABLE_FILE
    if (portable) {
      return e.writable(dirname(portable))
        ? { kind: 'portable', target: portable, blocked: null }
        : { kind: 'portable', target: portable, blocked: 'The folder holding Goldfelty isn’t writable, so it can’t update itself.' }
    }
    return { kind: 'nsis', target: null, blocked: null }
  }
  if (e.platform === 'linux') {
    const image = e.env.APPIMAGE
    if (image) {
      return e.writable(dirname(image))
        ? { kind: 'appimage', target: image, blocked: null }
        : { kind: 'appimage', target: image, blocked: 'The folder holding the AppImage isn’t writable, so it can’t update itself.' }
    }
    const owner = e.owner(e.execPath)
    if (owner) return { kind: owner, target: null, blocked: null }
    const folder = dirname(e.execPath)
    if (!e.writable(folder) || !e.writable(dirname(folder))) {
      return { kind: 'targz', target: folder, blocked: 'Goldfelty’s folder isn’t writable, so it can’t update itself.' }
    }
    return { kind: 'targz', target: folder, blocked: null }
  }
  return { kind: 'dev', target: null, blocked: 'Updates aren’t available on this system.' }
}

/* ---- Network: GitHub only, retried, rate-limit aware ---------------------------------- */

export interface ReleaseAsset {
  name: string
  size: number
  url: string
  /** "sha256:<hex>", when GitHub has recorded it. */
  digest: string | null
}
export interface Release {
  version: string
  tag: string
  /** The release’s page on github.com, built here rather than taken from the API. */
  url: string
  assets: ReleaseAsset[]
}

/** A failure worth trying again: the network dropped, GitHub had a 5xx, a download was cut short. */
export class TransientError extends Error {}

/** GitHub asked us to wait until `until` (ms since the epoch). */
export class RateLimitedError extends Error {
  readonly until: number
  constructor(until: number) {
    super('GitHub is limiting requests for now.')
    this.until = until
  }
}

/** The newest release is still having its files uploaded. */
export class NotReadyError extends Error {
  readonly version: string
  constructor(version: string) {
    super(`Version ${version} is still being published.`)
    this.version = version
  }
}

export interface Net {
  /** For tests: allow http://127.0.0.1. */
  allowLocal: boolean
  sleep: (ms: number) => Promise<void>
  now: () => number
  /** Tries per request, the first included. */
  attempts: number
  /** The first pause between tries; each later one doubles. */
  baseDelayMs: number
  /** A rate limit that lifts within this long is waited out in place; a longer one ends the check. */
  maxInlineWaitMs: number
}

export const DEFAULT_NET: Net = {
  allowLocal: false,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  attempts: 4,
  baseDelayMs: 1_000,
  maxInlineWaitMs: 60_000
}

/**
 * When a 403 or 429 is a rate limit, the time (ms since the epoch) GitHub
 * says to come back; null when it isn’t one.
 */
export function rateLimitUntil(status: number, headers: { get(name: string): string | null }, now: number): number | null {
  if (status !== 403 && status !== 429) return null
  let until: number | null = null
  const after = headers.get('retry-after')
  if (after !== null && after.trim() !== '') {
    const secs = Number(after)
    if (Number.isFinite(secs) && secs >= 0) until = now + secs * 1000
    else {
      const date = Date.parse(after)
      if (Number.isFinite(date)) until = date
    }
  }
  if (until === null && headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(headers.get('x-ratelimit-reset'))
    // A second’s grace, since the reset is rounded down to the second.
    until = Number.isFinite(reset) && reset > 0 ? reset * 1000 + 1000 : now + 60_000
  }
  // GitHub’s advice for a 429 that names no time: wait at least a minute.
  if (until === null && status === 429) until = now + 60_000
  if (until === null) return null
  return Math.min(Math.max(until, now + 1000), now + MAX_RATE_LIMIT_WAIT_MS)
}

/** The pause before try number `attempt + 1`: doubling, with a little jitter so many copies don’t retry in step. */
export function backoffDelay(attempt: number, baseMs: number, random = Math.random): number {
  return Math.round(baseMs * 2 ** attempt + random() * baseMs * 0.5)
}

const TRANSIENT_STATUS = new Set([408, 500, 502, 503, 504])

/** One fetch, following redirects only to GitHub’s own hosts, over HTTPS. */
async function githubFetch(url: string, accept: string, net: Net, timeoutMs: number): Promise<Response> {
  let current = url
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(current)
    const local = net.allowLocal && u.protocol === 'http:' && u.hostname === '127.0.0.1'
    if (!local && (u.protocol !== 'https:' || !HOSTS.has(u.hostname))) throw new Error(`Refused to fetch from ${u.hostname}.`)
    let res: Response
    try {
      res = await fetch(current, {
        redirect: 'manual',
        headers: { accept, 'user-agent': 'Goldfelty-Updater', 'x-github-api-version': '2022-11-28' },
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch (error) {
      throw new TransientError(`Couldn’t reach GitHub (${(error as Error).message}).`)
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined)
      const next = res.headers.get('location')
      if (!next) throw new Error('A redirect without a destination.')
      current = new URL(next, current).toString()
      continue
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      const until = rateLimitUntil(res.status, res.headers, net.now())
      if (until !== null) throw new RateLimitedError(until)
      if (TRANSIENT_STATUS.has(res.status)) throw new TransientError(`GitHub answered ${res.status}.`)
      throw new Error(`GitHub answered ${res.status}.`)
    }
    return res
  }
  throw new Error('Too many redirects.')
}

/** Run `once`, trying again after network trouble and short rate limits. */
export async function withRetry<T>(net: Net, once: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await once()
    } catch (error) {
      const last = attempt >= net.attempts - 1
      if (error instanceof RateLimitedError) {
        const wait = error.until - net.now()
        if (last || wait > net.maxInlineWaitMs) throw error
        await net.sleep(Math.max(0, wait))
        continue
      }
      if (error instanceof TransientError && !last) {
        await net.sleep(backoffDelay(attempt, net.baseDelayMs))
        continue
      }
      throw error
    }
  }
}

/** Read a whole (small) response, refusing anything bigger than `max` bytes. */
async function readLimited(res: Response, max: number): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of (res.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length
      if (size > max) throw new Error('GitHub sent more than expected.')
      chunks.push(chunk)
    }
  } catch (error) {
    if ((error as Error).message === 'GitHub sent more than expected.') throw error
    throw new TransientError('The connection dropped.')
  }
  return Buffer.concat(chunks)
}

interface RawRelease {
  tag_name?: unknown
  draft?: unknown
  prerelease?: unknown
  assets?: Array<{ name?: unknown; size?: unknown; browser_download_url?: unknown; digest?: unknown; state?: unknown }>
}

/**
 * The highest full release in GitHub’s list. Drafts, pre-releases and tags
 * that aren’t plain versions are skipped, and so are assets still uploading.
 */
export function pickRelease(list: unknown): Release | null {
  if (!Array.isArray(list)) throw new Error('GitHub sent an unexpected answer.')
  let best: Release | null = null
  for (const raw of list as RawRelease[]) {
    if (!raw || typeof raw !== 'object' || raw.draft !== false || raw.prerelease !== false) continue
    const tag = typeof raw.tag_name === 'string' ? raw.tag_name : ''
    const v = parseSemver(tag)
    if (!v || v.pre.length) continue
    const version = tag.replace(/^v/, '').replace(/\+.*$/, '')
    if (best && (compareVersions(version, best.version) ?? 0) <= 0) continue
    best = {
      version,
      tag,
      url: `${RELEASES_PAGE}/tag/${encodeURIComponent(tag)}`,
      assets: (Array.isArray(raw.assets) ? raw.assets : [])
        .filter((a) => a && typeof a.name === 'string' && typeof a.browser_download_url === 'string')
        // GitHub lists a file while it uploads, with state "open"; only "uploaded" ones are whole.
        .filter((a) => a.state === undefined || a.state === 'uploaded')
        .map((a) => ({ name: a.name as string, size: Number(a.size) || 0, url: a.browser_download_url as string, digest: typeof a.digest === 'string' ? a.digest : null }))
    }
  }
  return best
}

export async function latestRelease(apiBase = API, net: Net = DEFAULT_NET): Promise<Release | null> {
  return withRetry(net, async () => {
    const res = await githubFetch(`${apiBase}/releases?per_page=30`, 'application/vnd.github+json', net, 60_000)
    const body = await readLimited(res, MAX_API_BYTES)
    let list: unknown
    try {
      list = JSON.parse(body.toString('utf8'))
    } catch {
      throw new TransientError('GitHub sent an unreadable answer.')
    }
    return pickRelease(list)
  })
}

/** The digest GitHub records for an asset, in hex, if it has one. */
function githubDigest(asset: ReleaseAsset): string | null {
  return asset.digest?.startsWith('sha256:') ? asset.digest.slice(7).toLowerCase() : null
}

/** SHA256SUMS.txt from the release, checked against GitHub’s digest for it when there is one. */
export async function fetchSums(asset: ReleaseAsset, net: Net = DEFAULT_NET): Promise<Map<string, string>> {
  if (asset.size > MAX_SUMS_BYTES) throw new Error('SHA256SUMS.txt is unexpectedly large.')
  return withRetry(net, async () => {
    const res = await githubFetch(asset.url, 'application/octet-stream', net, 60_000)
    const body = await readLimited(res, MAX_SUMS_BYTES)
    const expected = githubDigest(asset)
    if (expected && createHash('sha256').update(body).digest('hex') !== expected) {
      throw new Error('SHA256SUMS.txt doesn’t match GitHub’s checksum for it.')
    }
    return parseSums(body.toString('utf8'))
  })
}

/** Download to `dest`, hashing as it goes, without retrying. Returns the SHA-256 in hex. */
async function downloadOnce(asset: ReleaseAsset, dest: string, onProgress: (fraction: number) => void, net: Net): Promise<string> {
  const res = await githubFetch(asset.url, 'application/octet-stream', net, 30 * 60_000)
  if (!res.body) throw new TransientError('Empty download.')
  const limit = asset.size || MAX_ASSET_BYTES
  const hash = createHash('sha256')
  const out = createWriteStream(dest, { mode: 0o600 })
  const failed = new Promise<never>((_, reject) => out.once('error', reject))
  failed.catch(() => undefined)
  let received = 0
  try {
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        received += chunk.length
        if (received > limit) throw new Error('That download is larger than the release says.')
        hash.update(chunk)
        if (!out.write(chunk)) await Promise.race([new Promise<void>((r) => out.once('drain', () => r())), failed])
        if (asset.size) onProgress(Math.min(1, received / asset.size))
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('That download is larger')) throw error
      if ((error as NodeJS.ErrnoException).code && (error as NodeJS.ErrnoException).syscall) throw error
      throw new TransientError('The download was interrupted.')
    }
  } finally {
    await new Promise<void>((resolve) => out.end(() => resolve()))
  }
  if (asset.size && received !== asset.size) throw new TransientError('The download was cut short.')
  return hash.digest('hex')
}

/**
 * Download to `dest + ".part"` and rename it to `dest` only once its hash
 * matches. The .part file is removed on any failure.
 */
export async function downloadVerified(asset: ReleaseAsset, dest: string, expected: string, onProgress: (fraction: number) => void, net: Net = DEFAULT_NET): Promise<void> {
  if (asset.size > MAX_ASSET_BYTES) throw new Error('That download is unexpectedly large.')
  const partial = `${dest}.part`
  try {
    const actual = await withRetry(net, async () => {
      rmSync(partial, { force: true })
      return downloadOnce(asset, partial, onProgress, net)
    })
    verifyChecksums(asset, actual, expected)
    renameSync(partial, dest)
  } catch (error) {
    rmSync(partial, { force: true })
    throw error
  }
}

/** The file must match SHA256SUMS.txt, and GitHub’s own digest too when it has one. */
export function verifyChecksums(asset: ReleaseAsset, actual: string, fromSums: string | null | undefined): void {
  if (!fromSums) throw new Error('SHA256SUMS.txt doesn’t list this file, so it wasn’t installed.')
  if (fromSums.toLowerCase() !== actual) throw new Error('The download doesn’t match SHA256SUMS.txt, so it wasn’t installed.')
  const fromGithub = githubDigest(asset)
  if (fromGithub && fromGithub !== actual) throw new Error('The download doesn’t match GitHub’s checksum, so it wasn’t installed.')
}

/** Delete half-finished downloads (*.part) left by a run that crashed or was killed. */
export function removeStalePartials(dir: string): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    if (!name.endsWith('.part')) continue
    try {
      rmSync(join(dir, name), { force: true })
    } catch {
      // Locked; next launch, then.
    }
  }
}

/* ---- The updater ----------------------------------------------------------------------- */

export interface UpdaterDeps {
  currentVersion: string
  dataDir: string
  install: InstallInfo
  arch: 'x64' | 'arm64'
  autoUpdate: () => boolean
  setAutoUpdate: (on: boolean) => void
  /** Quit the app; the installer helper is already waiting for this process to exit. */
  quit: () => void
  onChange: (status: UpdateStatus) => void
  /** For tests: a local stand-in for the GitHub API. */
  apiBase?: string
  /** For tests: pauses, clock and retry counts. */
  net?: Partial<Net>
  /** Opens a file with the system's default handler (the software installer, for .deb and .rpm). */
  openPath?: (path: string) => Promise<string>
  /** Runs a package install with admin rights; pkexec by default, which shows the system's own password prompt. For tests. */
  runPrivileged?: (args: string[]) => Promise<void>
}

interface Ready {
  version: string
  file: string
  /** The unpacked .app or tar.gz folder, where that applies. */
  unpacked: string | null
}

export class Updater {
  private readonly d: UpdaterDeps
  private readonly net: Net
  private status: UpdateStatus
  private ready: Ready | null = null
  private busy: Promise<void> | null = null
  private timer: NodeJS.Timeout | null = null
  private retryTimer: NodeJS.Timeout | null = null
  private failures = 0
  /** No request goes to GitHub before this time (ms since the epoch): it asked us to wait. */
  rateLimitedUntil = 0
  /** When a follow-up check is due, if one is scheduled. */
  nextRetryAt: number | null = null
  private readonly dir: string

  constructor(deps: UpdaterDeps) {
    this.d = deps
    this.net = { ...DEFAULT_NET, allowLocal: !!deps.apiBase, ...deps.net }
    this.dir = join(deps.dataDir, 'updates')
    this.status = {
      state: deps.install.kind === 'dev' ? 'manual' : 'idle',
      current: deps.currentVersion,
      latest: null,
      progress: null,
      kind: deps.install.kind,
      kindLabel: KIND_LABEL[deps.install.kind],
      message: deps.install.kind === 'dev' ? deps.install.blocked : null,
      releaseUrl: `${RELEASES_PAGE}/latest`,
      autoUpdate: deps.autoUpdate(),
      checkedAt: null
    }
  }

  get snapshot(): UpdateStatus {
    return { ...this.status, autoUpdate: this.d.autoUpdate() }
  }

  private set(patch: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...patch }
    this.d.onChange(this.snapshot)
  }

  /** Check a little after launch, then every few hours. */
  start(): void {
    if (this.d.install.kind === 'dev') return
    this.cleanUp()
    const first = setTimeout(() => void this.check(true), FIRST_CHECK_MS)
    first.unref?.()
    this.timer = setInterval(() => void this.check(true), CHECK_EVERY_MS)
    this.timer.unref?.()
  }

  /**
   * Clear out partial downloads first, then leftovers from an update that
   * already installed, and any tar.gz folder unpacked but never swapped in.
   */
  cleanUp(): void {
    removeStalePartials(this.dir)
    try {
      rmSync(this.dir, { recursive: true, force: true })
    } catch {
      // An installer still finishing up; next launch, then.
    }
    const { kind, target } = this.d.install
    if (kind === 'targz' && target) {
      const parent = dirname(target)
      let names: string[] = []
      try {
        names = readdirSync(parent)
      } catch {
        return
      }
      for (const name of names) {
        if (!name.startsWith(UNPACK_PREFIX)) continue
        try {
          rmSync(join(parent, name), { recursive: true, force: true })
        } catch {
          // Next launch, then.
        }
      }
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.cancelRetry()
  }

  setAuto(on: boolean): UpdateStatus {
    this.d.setAutoUpdate(on)
    this.set({ autoUpdate: on })
    if (on && (this.status.state === 'idle' || this.status.state === 'available')) void this.check(true)
    return this.snapshot
  }

  /** Look for a newer release; download it straight away when allowed. */
  check(automatic = false): Promise<void> {
    if (this.busy) return this.busy
    if (this.d.install.kind === 'dev') return Promise.resolve()
    this.busy = this.run(automatic).finally(() => {
      this.busy = null
    })
    return this.busy
  }

  private retryIn(ms: number): void {
    this.cancelRetry()
    this.nextRetryAt = this.net.now() + ms
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.nextRetryAt = null
      void this.check(true)
    }, ms)
    this.retryTimer.unref?.()
  }

  private cancelRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.nextRetryAt = null
  }

  private async run(automatic: boolean): Promise<void> {
    if (this.ready) return
    const now = this.net.now()
    if (now < this.rateLimitedUntil) {
      // Asking again before GitHub said to would only extend the wait.
      if (!automatic) this.set({ state: 'error', message: rateLimitMessage(this.rateLimitedUntil) })
      return
    }
    this.cancelRetry()
    this.set({ state: 'checking', message: null, progress: null })
    let downloading = false
    try {
      const release = await latestRelease(this.d.apiBase ?? API, this.net)
      this.failures = 0
      if (!release) return this.set({ state: 'up-to-date', checkedAt: this.net.now() })
      this.set({ latest: release.version, releaseUrl: release.url, checkedAt: this.net.now() })
      // Never a downgrade, nor a reinstall of the same version.
      if (!isNewer(release.version, this.d.currentVersion)) return this.set({ state: 'up-to-date' })

      const { kind } = this.d.install
      const name = assetNameFor(kind, this.d.arch, release.version)
      if (!name) return this.set({ state: 'manual', message: this.d.install.blocked })

      // The checksums come first. Without them nothing is downloaded.
      const sumsAsset = release.assets.find((a) => a.name === SUMS_NAME)
      if (!sumsAsset) throw new NotReadyError(release.version)
      const sums = await fetchSums(sumsAsset, this.net)
      const asset = release.assets.find((a) => a.name === name)
      if (!asset) {
        // Listed in the sums but not attached yet: the upload is still going.
        if (sums.has(name)) throw new NotReadyError(release.version)
        return this.set({ state: 'manual', message: `Version ${release.version} has no ${KIND_LABEL[kind]} download for this computer. Get it from the release page.` })
      }
      const expected = sums.get(name)
      if (!expected) throw new Error(`SHA256SUMS.txt doesn’t list ${name}, so it wasn’t downloaded.`)

      if (this.d.install.blocked) return this.set({ state: 'manual', message: this.d.install.blocked })
      // Automatic updates off: say it's there, and wait to be asked.
      if (automatic && !this.d.autoUpdate()) return this.set({ state: 'available', message: null })

      downloading = true
      await this.fetchAndPrepare(release, asset, expected)
    } catch (error) {
      this.failed(error as Error, automatic, downloading)
    }
  }

  private failed(error: Error, automatic: boolean, downloading: boolean): void {
    if (error instanceof NotReadyError) {
      // Not an error: the files will be there shortly.
      this.retryIn(NOT_READY_RETRY_MS)
      return this.set({ state: 'idle', progress: null, message: null, checkedAt: this.net.now() })
    }
    if (error instanceof RateLimitedError) {
      this.rateLimitedUntil = error.until
      this.retryIn(Math.max(1000, error.until - this.net.now()))
      return this.set({
        state: automatic ? 'idle' : 'error',
        progress: null,
        message: automatic ? null : rateLimitMessage(error.until),
        checkedAt: this.net.now()
      })
    }
    if (downloading) {
      return this.set({ state: 'error', progress: null, message: `The update didn’t download: ${error.message}` })
    }
    if (automatic) {
      // A quiet background check that fails shouldn't nag; it tries again, waiting longer each time.
      this.retryIn(Math.min(CHECK_EVERY_MS, FAILED_CHECK_RETRY_MS * 2 ** this.failures))
      this.failures++
      return this.set({ state: 'idle', progress: null, message: null, checkedAt: this.net.now() })
    }
    this.set({ state: 'error', progress: null, message: `Couldn’t check for updates: ${error.message}`, checkedAt: this.net.now() })
  }

  /** Download, verify and unpack, without installing. Throws, after cleaning up, if any step fails. */
  private async fetchAndPrepare(release: Release, asset: ReleaseAsset, expected: string): Promise<void> {
    try {
      rmSync(this.dir, { recursive: true, force: true })
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      this.set({ state: 'downloading', progress: 0, message: null })
      const file = join(this.dir, asset.name)
      // Hash checked before the file gets its real name; nothing opens it before then.
      await downloadVerified(asset, file, expected, (progress) => this.set({ progress }), this.net)
      const unpacked = await this.unpack(file, release.version)
      this.ready = { version: release.version, file, unpacked }
      this.set({ state: 'ready', progress: 1 })
    } catch (error) {
      rmSync(this.dir, { recursive: true, force: true })
      throw error
    }
  }

  private async unpack(file: string, version: string): Promise<string | null> {
    const kind = this.d.install.kind
    if (kind === 'mac') {
      const out = join(this.dir, 'unpacked')
      mkdirSync(out)
      // ditto keeps the bundle's symlinks and permissions, which unzip can lose.
      await run('ditto', ['-x', '-k', file, out])
      const app = readdirSync(out).find((n) => n.endsWith('.app'))
      if (!app) throw new Error('The download has no app inside.')
      const plist = join(out, app, 'Contents', 'Info.plist')
      const id = (await run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist])).trim()
      const v = (await run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', plist])).trim()
      if (id !== 'com.goldfelty.portfolio' || v !== version) throw new Error('The download isn’t the expected Goldfelty version.')
      return join(out, app)
    }
    if (kind === 'targz') {
      // Unpack beside the install so the final swap is a rename on one disk.
      const parent = dirname(this.d.install.target!)
      const out = join(parent, `${UNPACK_PREFIX}${version}`)
      rmSync(out, { recursive: true, force: true })
      mkdirSync(out, { mode: 0o755 })
      try {
        await run('tar', ['-xzf', file, '-C', out])
        const top = readdirSync(out).find((n) => existsSync(join(out, n, basename(process.execPath))))
        if (!top) throw new Error('The download isn’t laid out as expected.')
        return join(out, top)
      } catch (error) {
        rmSync(out, { recursive: true, force: true })
        throw error
      }
    }
    if (kind === 'appimage' || kind === 'portable') chmodSync(file, 0o755)
    return null
  }

  /**
   * Install what was downloaded and restart into it. Unless `relaunch` is
   * false (quitting anyway), the new version opens once this one has closed.
   */
  async install(relaunch = true): Promise<UpdateStatus> {
    const ready = this.ready
    if (!ready) return this.snapshot
    if (!isNewer(ready.version, this.d.currentVersion)) {
      this.ready = null
      return this.snapshot
    }
    const { kind, target } = this.d.install
    const pid = String(process.pid)
    this.set({ state: 'installing', message: null })
    try {
      switch (kind) {
        case 'mac': {
          const script = this.script('swap-app.sh', MAC_SWAP)
          detach('/bin/sh', [script, pid, ready.unpacked!, target!, relaunch ? '1' : '0'])
          break
        }
        case 'nsis':
          // electron-builder's installer: /S is silent, --updated keeps settings, --force-run reopens the app.
          detach(ready.file, ['--updated', '/S', ...(relaunch ? ['--force-run'] : [])])
          break
        case 'portable': {
          const script = this.script('swap-portable.cmd', portableSwap(pid, ready.file, target!, relaunch))
          detach('cmd.exe', ['/d', '/c', script], { windowsHide: true })
          break
        }
        case 'appimage': {
          // Replacing the file of a running AppImage is safe on Linux.
          const next = `${target}.update`
          copyFileSync(ready.file, next)
          chmodSync(next, 0o755)
          renameSync(next, target!)
          if (relaunch) detach('/bin/sh', [this.script('relaunch.sh', RELAUNCH), pid, target!])
          break
        }
        case 'deb':
        case 'rpm': {
          const args = kind === 'deb' ? ['dpkg', '-i', ready.file] : ['rpm', '-U', '--oldpackage', ready.file]
          try {
            await (this.d.runPrivileged ?? ((a: string[]) => run('pkexec', a).then(() => undefined)))(args)
          } catch {
            // No pkexec, or the prompt was cancelled: hand the package to the system's installer.
            await this.d.openPath?.(ready.file)
            this.set({ state: 'ready', message: 'Finish installing in the window that opened, then restart Goldfelty.' })
            return this.snapshot
          }
          if (relaunch) detach('/bin/sh', [this.script('relaunch.sh', RELAUNCH), pid, process.execPath])
          break
        }
        case 'targz': {
          const script = this.script('swap-folder.sh', FOLDER_SWAP)
          detach('/bin/sh', [script, pid, ready.unpacked!, target!, basename(process.execPath), relaunch ? '1' : '0'])
          break
        }
        default:
          return this.snapshot
      }
    } catch (error) {
      this.set({ state: 'error', message: `The update couldn’t be installed: ${(error as Error).message}` })
      return this.snapshot
    }
    this.ready = null
    if (relaunch) this.d.quit()
    return this.snapshot
  }

  /** Called as the app quits: a downloaded update goes in without reopening the app. */
  installOnQuit(): void {
    if (!this.ready || this.status.state !== 'ready') return
    // Package installs need a password prompt; leave those for the next launch.
    if (this.d.install.kind === 'deb' || this.d.install.kind === 'rpm') return
    void this.install(false)
  }

  private script(name: string, body: string): string {
    const path = join(this.dir, name)
    writeFileSync(path, body, { mode: 0o700 })
    return path
  }
}

function rateLimitMessage(until: number): string {
  const at = new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return `GitHub is limiting update checks for now. Goldfelty will try again after ${at}.`
}

/* ---- Helpers that outlive the app ------------------------------------------------------ */

// Each waits for this process to exit, then swaps the new version in. Paths
// arrive as arguments, never pasted into the script text.

export const MAC_SWAP = `#!/bin/sh
# $1 pid, $2 new .app, $3 installed .app, $4 relaunch
while kill -0 "$1" 2>/dev/null; do sleep 0.5; done
old="$3.previous"
rm -rf "$old"
mv "$3" "$old" || exit 1
if mv "$2" "$3"; then rm -rf "$old"; else mv "$old" "$3"; fi
xattr -dr com.apple.quarantine "$3" 2>/dev/null
[ "$4" = 1 ] && open "$3"
exit 0
`

export const FOLDER_SWAP = `#!/bin/sh
# $1 pid, $2 new folder, $3 installed folder, $4 executable name, $5 relaunch
while kill -0 "$1" 2>/dev/null; do sleep 0.5; done
old="$3.previous"
rm -rf "$old"
mv "$3" "$old" || exit 1
if mv "$2" "$3"; then rm -rf "$old"; else mv "$old" "$3"; fi
rm -rf "$(dirname "$2")"
[ "$5" = 1 ] && nohup "$3/$4" >/dev/null 2>&1 &
exit 0
`

const RELAUNCH = `#!/bin/sh
# $1 pid, $2 program
while kill -0 "$1" 2>/dev/null; do sleep 0.5; done
nohup "$2" >/dev/null 2>&1 &
exit 0
`

/** cmd.exe has no argument passing worth trusting, so the paths are quoted in; Windows paths can't contain a double quote. */
export function portableSwap(pid: string, file: string, target: string, relaunch: boolean): string {
  for (const p of [file, target]) if (p.includes('"')) throw new Error('Unexpected path.')
  return [
    '@echo off',
    ':wait',
    `tasklist /FI "PID eq ${pid}" 2>NUL | find "${pid}" >NUL && (timeout /t 1 /nobreak >NUL & goto wait)`,
    'set tries=0',
    ':move',
    `move /Y "${file}" "${target}" >NUL 2>&1 && goto done`,
    'set /a tries+=1',
    'if %tries% GEQ 30 exit /b 1',
    'timeout /t 1 /nobreak >NUL',
    'goto move',
    ':done',
    relaunch ? `start "" "${target}"` : 'rem',
    'exit /b 0',
    ''
  ].join('\r\n')
}

function detach(command: string, args: string[], options: { windowsHide?: boolean } = {}): void {
  const child = spawn(command, args, { detached: true, stdio: 'ignore', ...options })
  child.unref()
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 10 * 60_000, maxBuffer: 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))))
  })
}

/* ---- Wiring for the real app ------------------------------------------------------------ */

function isWritable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** Which package manager installed `path`, asked synchronously once at startup. */
function packageOwner(path: string): 'deb' | 'rpm' | null {
  if (!path.startsWith('/opt/') && !path.startsWith('/usr/')) return null
  const owns = (cmd: string, args: string[]): boolean => {
    try {
      execFileSync(cmd, args, { stdio: 'ignore', timeout: 5_000 })
      return true
    } catch {
      return false
    }
  }
  if (owns('dpkg', ['-S', path])) return 'deb'
  if (owns('rpm', ['-qf', path])) return 'rpm'
  return null
}

export function detectThisInstall(isPackaged: boolean): InstallInfo {
  return detectInstall({
    platform: process.platform,
    execPath: process.execPath,
    env: process.env,
    isPackaged,
    owner: packageOwner,
    writable: isWritable
  })
}

/** For a running x64 build under Rosetta or Windows' emulation, the native build is the better update. */
export function updateArch(runningUnderArm64Translation: boolean): 'x64' | 'arm64' {
  if (runningUnderArm64Translation) return 'arm64'
  return process.arch === 'arm64' ? 'arm64' : 'x64'
}
