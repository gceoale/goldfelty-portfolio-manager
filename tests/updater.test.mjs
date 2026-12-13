import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import {
  Updater,
  MAC_SWAP,
  FOLDER_SWAP,
  REPO,
  assetNameFor,
  portableSwap,
  backoffDelay,
  compareVersions,
  detectInstall,
  isNewer,
  parseSums,
  pickRelease,
  rateLimitUntil,
  removeStalePartials,
  verifyChecksums
} from '../src/main/updater.ts'

/* ---- Pure parts ------------------------------------------------------------------------ */

test('versions compare as semver, and only full releases count as newer', () => {
  assert.equal(isNewer('1.2.0', '1.1.9'), true)
  assert.equal(isNewer('v1.10.0', '1.9.0'), true, 'numeric, not alphabetical')
  assert.equal(isNewer('1.2.0', '1.2.0'), false)
  assert.equal(isNewer('1.1.9', '1.2.0'), false, 'never a downgrade')
  assert.equal(isNewer('1.3.0-beta', '1.2.0'), false, 'pre-releases are skipped')
  assert.equal(isNewer('1.3.0', '1.3.0-beta.2'), true, 'a release beats its own beta')
  assert.equal(isNewer('1.3.0+build.5', '1.3.0'), false, 'build metadata doesn’t make it newer')
  assert.equal(isNewer('nonsense', '1.2.0'), false)
  assert.equal(isNewer('01.2.0', '1.1.0'), false, 'leading zeros aren’t semver')

  // The ordering example from semver.org.
  const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0']
  for (let i = 0; i < order.length - 1; i++) {
    assert.ok(compareVersions(order[i], order[i + 1]) < 0, `${order[i]} < ${order[i + 1]}`)
    assert.ok(compareVersions(order[i + 1], order[i]) > 0, `${order[i + 1]} > ${order[i]}`)
  }
  assert.equal(compareVersions('2.0.0', 'v2.0.0'), 0)
  assert.equal(compareVersions('x', '1.0.0'), null)
})

test('each kind of install maps to the file the release actually has', () => {
  // The asset names electron-builder.yml produces, as GitHub serves them.
  const released = new Set([
    'goldfelty-portfolio-manager-1.3.0-arm64.tar.gz',
    'goldfelty-portfolio-manager-1.3.0-x64.tar.gz',
    'goldfelty-portfolio-manager-1.3.0.aarch64.rpm',
    'goldfelty-portfolio-manager-1.3.0.x86_64.rpm',
    'goldfelty-portfolio-manager_1.3.0_amd64.deb',
    'goldfelty-portfolio-manager_1.3.0_arm64.deb',
    'Goldfelty.Portfolio.Manager-1.3.0-arm64-mac.zip',
    'Goldfelty.Portfolio.Manager-1.3.0-x64-mac.zip',
    'Goldfelty.Portfolio.Manager-1.3.0-arm64-portable.exe',
    'Goldfelty.Portfolio.Manager-1.3.0-arm64-setup.exe',
    'Goldfelty.Portfolio.Manager-1.3.0-x64-portable.exe',
    'Goldfelty.Portfolio.Manager-1.3.0-x64-setup.exe',
    'Goldfelty.Portfolio.Manager-1.3.0-arm64.AppImage',
    'Goldfelty.Portfolio.Manager-1.3.0-x86_64.AppImage'
  ])
  const used = new Set()
  for (const kind of ['mac', 'nsis', 'portable', 'appimage', 'deb', 'rpm', 'targz']) {
    for (const arch of ['x64', 'arm64']) {
      const name = assetNameFor(kind, arch, '1.3.0')
      assert.ok(released.has(name), `${kind} ${arch}: ${name}`)
      used.add(name)
    }
  }
  assert.equal(used.size, released.size, 'every install has its own file')
  assert.equal(assetNameFor('dev', 'x64', '1.3.0'), null)
})

test('SHA256SUMS.txt is read line by line', () => {
  const sums = parseSums(`${'a'.repeat(64)}  one.zip\n${'B'.repeat(64)}  two.exe\nnot a line\n`)
  assert.equal(sums.get('one.zip'), 'a'.repeat(64))
  assert.equal(sums.get('two.exe'), 'b'.repeat(64))
  assert.equal(sums.size, 2)
})

test('SHA256SUMS.txt must list the file and match it, and GitHub’s digest must too', () => {
  const asset = { name: 'x.zip', size: 1, url: '', digest: `sha256:${'c'.repeat(64)}` }
  verifyChecksums(asset, 'c'.repeat(64), 'c'.repeat(64))
  verifyChecksums({ ...asset, digest: null }, 'c'.repeat(64), 'C'.repeat(64))
  assert.throws(() => verifyChecksums(asset, 'c'.repeat(64), null), /doesn’t list/)
  assert.throws(() => verifyChecksums(asset, 'c'.repeat(64), 'e'.repeat(64)), /SHA256SUMS/)
  assert.throws(() => verifyChecksums(asset, 'd'.repeat(64), 'd'.repeat(64)), /GitHub’s checksum/)
})

test('the install kind follows how the app was launched', () => {
  const base = { isPackaged: true, env: {}, owner: () => null, writable: () => true }
  const mac = detectInstall({ ...base, platform: 'darwin', execPath: '/Applications/Goldfelty Portfolio Manager.app/Contents/MacOS/Goldfelty Portfolio Manager' })
  assert.deepEqual(mac, { kind: 'mac', target: '/Applications/Goldfelty Portfolio Manager.app', blocked: null })
  const dmg = detectInstall({ ...base, platform: 'darwin', execPath: '/Volumes/Goldfelty/Goldfelty Portfolio Manager.app/Contents/MacOS/Goldfelty Portfolio Manager' })
  assert.match(dmg.blocked, /Applications folder/)

  assert.equal(detectInstall({ ...base, platform: 'win32', execPath: 'C:\\Users\\a\\AppData\\Local\\Programs\\goldfelty\\Goldfelty.exe' }).kind, 'nsis')
  const portable = detectInstall({ ...base, platform: 'win32', execPath: 'C:\\Temp\\x\\Goldfelty.exe', env: { PORTABLE_EXECUTABLE_FILE: 'D:\\Apps\\Goldfelty.exe' } })
  assert.deepEqual(portable, { kind: 'portable', target: 'D:\\Apps\\Goldfelty.exe', blocked: null })
  assert.match(detectInstall({ ...base, writable: () => false, platform: 'win32', execPath: 'C:\\x.exe', env: { PORTABLE_EXECUTABLE_FILE: 'C:\\ro\\G.exe' } }).blocked, /writable/)

  const image = detectInstall({ ...base, platform: 'linux', execPath: '/tmp/.mount_x/goldfelty', env: { APPIMAGE: '/home/a/Apps/Goldfelty.AppImage' } })
  assert.deepEqual(image, { kind: 'appimage', target: '/home/a/Apps/Goldfelty.AppImage', blocked: null })
  assert.match(detectInstall({ ...base, writable: () => false, platform: 'linux', execPath: '/x', env: { APPIMAGE: '/ro/G.AppImage' } }).blocked, /writable/)
  assert.equal(detectInstall({ ...base, platform: 'linux', execPath: '/opt/Goldfelty Portfolio Manager/goldfelty-portfolio-manager', owner: () => 'deb' }).kind, 'deb')
  assert.equal(detectInstall({ ...base, platform: 'linux', execPath: '/opt/Goldfelty Portfolio Manager/goldfelty-portfolio-manager', owner: () => 'rpm' }).kind, 'rpm')
  const folder = detectInstall({ ...base, platform: 'linux', execPath: '/home/a/goldfelty/goldfelty-portfolio-manager' })
  assert.deepEqual(folder, { kind: 'targz', target: '/home/a/goldfelty', blocked: null })
  assert.match(detectInstall({ ...base, platform: 'linux', execPath: '/home/a/goldfelty/x', writable: () => false }).blocked, /writable/)
  assert.equal(detectInstall({ ...base, isPackaged: false, platform: 'linux', execPath: '/x' }).kind, 'dev')
})

test('rate limits are read from retry-after and x-ratelimit-reset', () => {
  const now = 1_700_000_000_000
  const h = (o) => new Headers(o)
  assert.equal(rateLimitUntil(429, h({ 'retry-after': '30' }), now), now + 30_000)
  assert.equal(rateLimitUntil(403, h({ 'retry-after': new Date(now + 120_000).toUTCString() }), now), now + 120_000)
  const reset = Math.floor(now / 1000) + 600
  assert.equal(rateLimitUntil(403, h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }), now), reset * 1000 + 1000)
  assert.equal(rateLimitUntil(429, h({}), now), now + 60_000, 'a bare 429 waits a minute')
  assert.equal(rateLimitUntil(403, h({}), now), null, 'a plain 403 is not a rate limit')
  assert.equal(rateLimitUntil(403, h({ 'x-ratelimit-remaining': '12' }), now), null)
  assert.equal(rateLimitUntil(500, h({ 'retry-after': '5' }), now), null)
  assert.equal(rateLimitUntil(429, h({ 'retry-after': '999999' }), now), now + 3_600_000, 'capped at an hour')
  assert.equal(rateLimitUntil(429, h({ 'retry-after': '0' }), now), now + 1000)
})

test('the pause between tries doubles', () => {
  assert.equal(backoffDelay(0, 1000, () => 0), 1000)
  assert.equal(backoffDelay(1, 1000, () => 0), 2000)
  assert.equal(backoffDelay(3, 1000, () => 0), 8000)
  assert.ok(backoffDelay(0, 1000, () => 0.999) <= 1500, 'jitter stays small')
})

test('the highest full release wins; drafts, pre-releases and uploading files are skipped', () => {
  const r = (tag, extra = {}) => ({ tag_name: tag, draft: false, prerelease: false, assets: [], ...extra })
  const picked = pickRelease([
    r('v1.2.9'), // published after 1.3.0, as a patch to an older line
    r('v1.3.0', {
      assets: [
        { name: 'a', size: 1, browser_download_url: 'https://github.com/a', state: 'uploaded' },
        { name: 'b', size: 1, browser_download_url: 'https://github.com/b', state: 'open' },
        { name: 'c', size: 1, browser_download_url: 'https://github.com/c' }
      ]
    }),
    r('v9.0.0', { draft: true }),
    r('v8.0.0', { prerelease: true }),
    r('v7.0.0-rc.1'),
    r('latest'),
    r('v1.1.0')
  ])
  assert.equal(picked.version, '1.3.0')
  assert.equal(picked.url, `https://github.com/${REPO}/releases/tag/v1.3.0`)
  assert.deepEqual(picked.assets.map((a) => a.name), ['a', 'c'])
  assert.equal(pickRelease([]), null)
  assert.equal(pickRelease([r('v9.0.0', { draft: true })]), null)
  assert.throws(() => pickRelease({ message: 'Not Found' }), /unexpected/)
})

test('stale .part files are removed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-partials-'))
  try {
    writeFileSync(join(dir, 'a.AppImage.part'), 'half')
    writeFileSync(join(dir, 'keep.txt'), 'x')
    removeStalePartials(dir)
    assert.deepEqual(readdirSync(dir), ['keep.txt'])
    removeStalePartials(join(dir, 'missing')) // no throw
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('every link points at the right repository', () => {
  const src = readFileSync(new URL('../src/main/updater.ts', import.meta.url), 'utf8')
  assert.equal(REPO, 'gceoale/goldfelty-portfolio-manager')
  assert.ok(!src.includes(['gceoalexyt', 'ops'].join('-')), 'the old repository name is gone')
  const links = [...src.matchAll(/github\.com\/(?:repos\/)?([^`'"\s]+)/g)]
  assert.ok(links.length >= 2)
  for (const m of links) assert.ok(m[1].startsWith('${REPO}'), `hard-coded link: ${m[0]}`)
})

/* ---- Against a stand-in for GitHub --------------------------------------------------- */

const files = new Map() // path -> Buffer
let releases = []
/** Every request, in order, by path. */
let hits = []
/** One-off behaviours, consumed in order per path: 'drop', 'half', or { status, headers }. */
const faults = new Map()

const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  hits.push(path)
  const fault = faults.get(path)?.shift()
  if (fault === 'drop') return req.socket.destroy()
  if (fault && typeof fault === 'object') {
    res.writeHead(fault.status, fault.headers ?? {})
    return res.end()
  }
  if (path === '/api/releases') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify(releases))
  }
  if (path === '/redirect-away') {
    res.writeHead(302, { location: 'https://example.com/evil.AppImage' })
    return res.end()
  }
  const file = files.get(path)
  if (!file) {
    res.writeHead(404)
    return res.end()
  }
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': file.length })
  if (fault === 'half') {
    res.write(file.subarray(0, Math.floor(file.length / 2)))
    return setTimeout(() => req.socket.destroy(), 10)
  }
  res.end(file)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`
test.after(() => server.close())

const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const APPIMAGE = (v) => `Goldfelty.Portfolio.Manager-${v}-x86_64.AppImage`

/**
 * Put up a release. `entries` maps file names to contents. Options:
 * sums: false for no SHA256SUMS.txt; sumsFor: names it lists (default all);
 * wrongSum: a name whose listed sum is wrong; withhold: names listed but not
 * attached yet; open: names still uploading; digest: false to leave GitHub’s out.
 */
function release(version, entries, opts = {}) {
  const { sums = true, sumsFor, wrongSum, withhold = [], open = [], digest = true, draft = false, prerelease = false } = opts
  const assets = []
  const lines = []
  for (const [name, content] of Object.entries(entries)) {
    files.set(`/dl/${version}/${name}`, content)
    if (!sumsFor || sumsFor.includes(name)) lines.push(`${name === wrongSum ? 'f'.repeat(64) : sha(content)}  ${name}`)
    if (withhold.includes(name)) continue
    assets.push({
      name,
      size: content.length,
      browser_download_url: `${origin}/dl/${version}/${name}`,
      digest: digest ? `sha256:${sha(content)}` : null,
      state: open.includes(name) ? 'open' : 'uploaded'
    })
  }
  if (sums) {
    const text = Buffer.from(lines.join('\n') + '\n')
    files.set(`/dl/${version}/SHA256SUMS.txt`, text)
    assets.push({ name: 'SHA256SUMS.txt', size: text.length, browser_download_url: `${origin}/dl/${version}/SHA256SUMS.txt`, digest: `sha256:${sha(text)}`, state: 'uploaded' })
  }
  return { tag_name: `v${version}`, html_url: `${origin}/release`, draft, prerelease, assets }
}

function serve(...list) {
  releases = list
  hits = []
  faults.clear()
}

function updater(t, install, { auto = true, current = '1.2.0', arch = 'x64', net = {}, deps = {} } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'goldfelty-update-'))
  const sleeps = []
  const seen = []
  let quit = 0
  let autoOn = auto
  const u = new Updater({
    currentVersion: current,
    dataDir,
    install,
    arch,
    autoUpdate: () => autoOn,
    setAutoUpdate: (on) => (autoOn = on),
    quit: () => quit++,
    onChange: (s) => seen.push(s.state),
    apiBase: `${origin}/api`,
    net: { sleep: async (ms) => void sleeps.push(ms), baseDelayMs: 1, ...net },
    ...deps
  })
  t.after(() => {
    u.stop()
    rmSync(dataDir, { recursive: true, force: true })
  })
  return { u, seen, sleeps, quits: () => quit, dataDir, updates: join(dataDir, 'updates') }
}

const downloads = () => hits.filter((p) => p.startsWith('/dl/'))

test('an AppImage fetches the sums first, then the new AppImage, checks it, and replaces itself', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-appimage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const target = join(dir, 'Goldfelty.AppImage')
  writeFileSync(target, 'old version')
  const content = Buffer.from('new version '.repeat(1000))
  serve(release('1.3.0', { [APPIMAGE('1.3.0')]: content, 'other.deb': Buffer.from('x') }))

  const { u, seen, quits, updates } = updater(t, { kind: 'appimage', target, blocked: null })
  await u.check(true)
  assert.equal(u.snapshot.state, 'ready', u.snapshot.message)
  assert.equal(u.snapshot.latest, '1.3.0')
  assert.equal(u.snapshot.releaseUrl, `https://github.com/${REPO}/releases/tag/v1.3.0`)
  assert.ok(seen.includes('downloading'))
  assert.deepEqual(downloads(), ['/dl/1.3.0/SHA256SUMS.txt', `/dl/1.3.0/${APPIMAGE('1.3.0')}`], 'checksums before the file')
  assert.deepEqual(readdirSync(updates), [APPIMAGE('1.3.0')], 'renamed from .part, nothing else left')
  assert.equal(readFileSync(target, 'utf8'), 'old version', 'nothing changes until it installs')

  await u.install(false)
  assert.deepEqual(readFileSync(target), content)
  assert.ok(statSync(target).mode & 0o100, 'still executable')
  assert.equal(quits(), 0, 'installing on quit doesn’t quit again')
})

test('a download that doesn’t match SHA256SUMS.txt is thrown away, .part and all', async (t) => {
  serve(release('1.3.0', { [APPIMAGE('1.3.0')]: Buffer.from('tampered') }, { wrongSum: APPIMAGE('1.3.0') }))
  const { u, updates } = updater(t, { kind: 'appimage', target: '/nowhere/Goldfelty.AppImage', blocked: null })
  await u.check(true)
  assert.equal(u.snapshot.state, 'error')
  assert.match(u.snapshot.message, /SHA256SUMS/)
  assert.equal(existsSync(updates), false)
  assert.equal(downloads().length, 2, 'a bad hash isn’t retried')
})

test('a download that doesn’t match GitHub’s digest is thrown away', async (t) => {
  const r = release('1.3.0', { [APPIMAGE('1.3.0')]: Buffer.from('tampered') })
  r.assets[0].digest = `sha256:${'f'.repeat(64)}`
  serve(r)
  const { u, updates } = updater(t, { kind: 'appimage', target: '/nowhere/Goldfelty.AppImage', blocked: null })
  await u.check(false)
  assert.equal(u.snapshot.state, 'error')
  assert.match(u.snapshot.message, /GitHub’s checksum/)
  assert.equal(existsSync(updates), false)
})

test('a file SHA256SUMS.txt doesn’t list is never downloaded', async (t) => {
  serve(release('1.3.0', { [APPIMAGE('1.3.0')]: Buffer.from('x'), 'a.deb': Buffer.from('y') }, { sumsFor: ['a.deb'] }))
  const { u, updates } = updater(t, { kind: 'appimage', target: '/nowhere/Goldfelty.AppImage', blocked: null })
  await u.check(false)
  assert.equal(u.snapshot.state, 'error')
  assert.match(u.snapshot.message, /doesn’t list/)
  assert.deepEqual(downloads(), ['/dl/1.3.0/SHA256SUMS.txt'])
  assert.equal(existsSync(updates), false)
})

test('a redirect anywhere but GitHub is refused', async (t) => {
  const r = release('1.3.0', { [APPIMAGE('1.3.0')]: Buffer.from('x') })
  r.assets[0].browser_download_url = `${origin}/redirect-away`
  serve(r)
  const { u } = updater(t, { kind: 'appimage', target: '/nowhere/Goldfelty.AppImage', blocked: null })
  await u.check(false)
  assert.equal(u.snapshot.state, 'error')
  assert.match(u.snapshot.message, /Refused to fetch from example\.com/)
})

test('network errors are retried with a growing pause', async (t) => {
  const content = Buffer.from('fresh '.repeat(5000))
  serve(release('1.3.0', { [APPIMAGE('1.3.0')]: content }))
  faults.set('/api/releases', ['drop', { status: 502 }])
  faults.set(`/dl/1.3.0/${APPIMAGE('1.3.0')}`, ['half'])
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-retry-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { u, sleeps, updates } = updater(t, { kind: 'appimage', target: join(dir, 'G.AppImage'), blocked: null }, { net: { baseDelayMs: 100 } })
  await u.check(false)
  assert.equal(u.snapshot.state, 'ready', u.snapshot.message)
  assert.equal(hits.filter((p) => p === '/api/releases').length, 3)
  assert.equal(hits.filter((p) => p.endsWith('.AppImage')).length, 2, 'the cut-short download is tried again')
  assert.equal(sleeps.length, 3)
  assert.ok(sleeps[0] >= 100 && sleeps[0] < 200 && sleeps[1] >= 200 && sleeps[1] < 300, `doubling: ${sleeps}`)
  assert.deepEqual(readdirSync(updates), [APPIMAGE('1.3.0')], 'no .part left behind')
})

test('a check that keeps failing gives up after a few tries; in the background it stays quiet and tries later', async (t) => {
  serve(release('1.3.0', { [APPIMAGE('1.3.0')]: Buffer.from('x') }))
  faults.set('/api/releases', Array(10).fill({ status: 503 }))
  const asked = updater(t, { kind: 'appimage', target: '/x', blocked: null })
  await asked.u.check(false)
  assert.equal(asked.u.snapshot.state, 'error')
  assert.match(asked.u.snapshot.message, /503/)
  assert.equal(hits.length, 4, 'four tries, no more')

  hits = []
  const quiet = updater(t, { kind: 'appimage', target: '/x', blocked: null })
  await quiet.u.check(true)
  assert.equal(quiet.u.snapshot.state, 'idle')
  assert.equal(quiet.u.snapshot.message, null)
  assert.ok(quiet.u.nextRetryAt > Date.now() + 10 * 60_000, 'tries again later')

  hits = []
  faults.set('/api/releases', [{ status: 404 }])
  const missing = updater(t, { kind: 'appimage', target: '/x', blocked: null })
  await missing.u.check(false)
  assert.equal(hits.length, 1, 'a 404 isn’t retried')
})

test('a rate limit stops all requests until GitHub’s reset time', async (t) => {
  serve(release('1.3.0', { [APPIMAGE('1.3.0')]: Buffer.from('x') }))
  const reset = Math.floor(Date.now() / 1000) + 1800
  faults.set('/api/releases', [{ status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } }])
  const { u, sleeps } = updater(t, { kind: 'appimage', target: '/x', blocked: null })
  await u.check(true)
  assert.equal(hits.length, 1, 'no retry into a rate limit')
  assert.equal(sleeps.length, 0)
  assert.equal(u.snapshot.state, 'idle', 'quiet in the background')
  assert.equal(u.rateLimitedUntil, reset * 1000 + 1000)
  assert.ok(Math.abs(u.nextRetryAt - u.rateLimitedUntil) < 2000, 'the next check waits for the reset')

  await u.check(true)
  await u.check(false)
  assert.equal(hits.length, 1, 'nothing is sent before the reset')
  assert.equal(u.snapshot.state, 'error')
  assert.match(u.snapshot.message, /limiting update checks/)
})

test('a short retry-after is waited out, then the check carries on', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'goldfelty-retry-after-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  serve(release('1.3.0', { [APPIMAGE('1.3.0')]: Buffer.from('fine') }))
  faults.set('/api/releases', [{ status: 429, headers: { 'retry-after': '20' } }])
  faults.set(`/dl/1.3.0/${APPIMAGE('1.3.0')}`, [{ status: 403, headers: { 'retry-after': '5' } }])
  const { u, sleeps } = updater(t, { kind: 'appimage', target: join(dir, 'G.AppImage'), blocked: null })
  await u.check(false)
  assert.equal(u.snapshot.state, 'ready', u.snapshot.message)
  assert.equal(sleeps.length, 2)
  assert.ok(sleeps[0] > 18_000 && sleeps[0] <= 20_000, `waited ${sleeps[0]}`)
  assert.ok(sleeps[1] > 3_000 && sleeps[1] <= 5_000, `waited ${sleeps[1]}`)
})

test('a release still uploading is “not ready yet”: no error, nothing downloaded, tried again later', async (t) => {
  const name = APPIMAGE('1.3.0')
  const cases = [
    ['no SHA256SUMS.txt yet', release('1.3.0', { [name]: Buffer.from('x') }, { sums: false })],
    ['the file isn’t attached yet', release('1.3.0', { [name]: Buffer.from('x') }, { withhold: [name] })],
    ['the file is still uploading', release('1.3.0', { [name]: Buffer.from('x') }, { open: [name] })],
    ['SHA256SUMS.txt is still uploading', (() => {
      const r = release('1.3.0', { [name]: Buffer.from('x') })
      r.assets.find((a) => a.name === 'SHA256SUMS.txt').state = 'open'
      return r
    })()]
  ]
  for (const [label, r] of cases) {
    serve(r)
    for (const automatic of [true, false]) {
      const { u, updates } = updater(t, { kind: 'appimage', target: '/x', blocked: null })
      await u.check(automatic)
      assert.equal(u.snapshot.state, 'idle', label)
      assert.equal(u.snapshot.message, null, label)
      assert.ok(u.nextRetryAt > Date.now(), `${label}: tried again later`)
      assert.ok(!hits.some((p) => p.endsWith('.AppImage')), `${label}: nothing downloaded`)
      assert.equal(existsSync(updates), false)
    }
  }
})

test('never a downgrade; drafts and pre-releases are ignored', async (t) => {
  const name = (v) => APPIMAGE(v)
  serve(
    release('1.1.0', { [name('1.1.0')]: Buffer.from('old') }),
    release('9.0.0', { [name('9.0.0')]: Buffer.from('draft') }, { draft: true }),
    release('8.0.0', { [name('8.0.0')]: Buffer.from('pre') }, { prerelease: true })
  )
  const { u } = updater(t, { kind: 'appimage', target: '/x', blocked: null }, { current: '1.2.0' })
  await u.check(true)
  assert.equal(u.snapshot.state, 'up-to-date')
  assert.equal(downloads().length, 0)

  serve(release('1.3.0', { [name('1.3.0')]: Buffer.from('new') }))
  const same = updater(t, { kind: 'appimage', target: '/x', blocked: null }, { current: '1.3.0' })
  await same.u.check(true)
  assert.equal(same.u.snapshot.state, 'up-to-date')

  const beta = updater(t, { kind: 'appimage', target: '/x', blocked: null }, { current: '1.3.0-beta.1', auto: false })
  await beta.u.check(true)
  assert.equal(beta.u.snapshot.state, 'available', 'a beta moves on to the release')
})

test('automatic updates off: it says so, and waits to be asked', async (t) => {
  serve(release('1.3.0', { [APPIMAGE('1.3.0')]: Buffer.from('newer') }))
  const off = updater(t, { kind: 'appimage', target: '/x', blocked: null }, { auto: false })
  await off.u.check(true)
  assert.equal(off.u.snapshot.state, 'available')
  assert.ok(!hits.some((p) => p.endsWith('.AppImage')))
})

test('portable, .deb and .rpm installs download their own file for their architecture, checksums first', async (t) => {
  const v = '1.3.0'
  const entries = {}
  for (const kind of ['portable', 'deb', 'rpm', 'nsis']) for (const arch of ['x64', 'arm64']) entries[assetNameFor(kind, arch, v)] = Buffer.from(`${kind}-${arch}`)
  serve(release(v, entries))
  for (const kind of ['portable', 'deb', 'rpm']) {
    for (const arch of ['x64', 'arm64']) {
      hits = []
      const { u, updates } = updater(t, { kind, target: kind === 'portable' ? '/x/G.exe' : null, blocked: null }, { arch })
      await u.check(true)
      assert.equal(u.snapshot.state, 'ready', `${kind} ${arch}: ${u.snapshot.message}`)
      const name = assetNameFor(kind, arch, v)
      assert.deepEqual(downloads(), ['/dl/1.3.0/SHA256SUMS.txt', `/dl/1.3.0/${name}`])
      assert.deepEqual(readdirSync(updates), [name], 'renamed from .part')
      assert.equal(readFileSync(join(updates, name), 'utf8'), `${kind}-${arch}`)
      if (kind === 'portable') assert.ok(statSync(join(updates, name)).mode & 0o100, 'the new .exe is executable')
    }
  }

  serve(release(v, { [APPIMAGE(v)]: Buffer.from('x') }))
  const none = updater(t, { kind: 'deb', target: null, blocked: null })
  await none.u.check(true)
  assert.equal(none.u.snapshot.state, 'manual', 'no .deb in this release')
  assert.match(none.u.snapshot.message, /no Debian/)

  serve(release(v, entries))
  const ro = updater(t, { kind: 'portable', target: 'C:\\ro\\G.exe', blocked: 'The folder holding Goldfelty isn’t writable, so it can’t update itself.' })
  await ro.u.check(true)
  assert.equal(ro.u.snapshot.state, 'manual')
  assert.match(ro.u.snapshot.message, /writable/)
  assert.ok(!hits.some((p) => p.endsWith('.exe')), 'nothing downloaded for a copy that can’t replace itself')
})

test('.deb and .rpm install with admin rights, or hand the checked package to the system installer', async (t) => {
  for (const kind of ['deb', 'rpm']) {
    const name = assetNameFor(kind, 'x64', '1.3.0')
    serve(release('1.3.0', { [name]: Buffer.from(`${kind} package`) }))

    // pkexec works.
    const ran = []
    const ok = updater(t, { kind, target: null, blocked: null }, { deps: { runPrivileged: async (args) => void ran.push(args), openPath: async () => assert.fail('not needed') } })
    await ok.u.check(true)
    assert.equal(ok.u.snapshot.state, 'ready')
    ok.u.installOnQuit()
    assert.equal(ran.length, 0, 'a password prompt never appears while quitting')
    await ok.u.install(false)
    const file = join(ok.updates, name)
    assert.deepEqual(ran, [kind === 'deb' ? ['dpkg', '-i', file] : ['rpm', '-U', '--oldpackage', file]])

    // pkexec missing or cancelled.
    const opened = []
    const fallback = updater(t, { kind, target: null, blocked: null }, {
      deps: {
        runPrivileged: async () => {
          throw new Error('pkexec: not found')
        },
        openPath: async (p) => (opened.push(p), '')
      }
    })
    await fallback.u.check(true)
    await fallback.u.install(false)
    assert.deepEqual(opened, [join(fallback.updates, name)])
    assert.equal(readFileSync(opened[0], 'utf8'), `${kind} package`, 'only the checked file is opened')
    assert.equal(fallback.u.snapshot.state, 'ready')
    assert.match(fallback.u.snapshot.message, /Finish installing/)
  }
})

test('a tar.gz folder gets the new folder unpacked beside it, ready to swap', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'goldfelty-targz-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const installed = join(root, 'goldfelty')
  mkdirSync(installed)
  const tarball = (arch, withBinary = true) => {
    // Laid out like electron-builder's.
    const stage = mkdtempSync(join(root, 'stage-'))
    const top = join(stage, `goldfelty-portfolio-manager-1.3.0-${arch}`)
    mkdirSync(top, { recursive: true })
    writeFileSync(join(top, withBinary ? basename(process.execPath) : 'other'), `new binary ${arch}`)
    const out = join(stage, 'release.tar.gz')
    execFileSync('tar', ['-czf', out, '-C', stage, `goldfelty-portfolio-manager-1.3.0-${arch}`])
    return readFileSync(out)
  }
  const unpackDir = join(root, '.goldfelty-update-1.3.0')
  for (const arch of ['x64', 'arm64']) {
    serve(release('1.3.0', { [assetNameFor('targz', 'x64', '1.3.0')]: tarball('x64'), [assetNameFor('targz', 'arm64', '1.3.0')]: tarball('arm64') }))
    const { u } = updater(t, { kind: 'targz', target: installed, blocked: null }, { arch })
    await u.check(true)
    assert.equal(u.snapshot.state, 'ready', u.snapshot.message)
    assert.deepEqual(downloads(), ['/dl/1.3.0/SHA256SUMS.txt', `/dl/1.3.0/goldfelty-portfolio-manager-1.3.0-${arch}.tar.gz`])
    const unpacked = join(unpackDir, `goldfelty-portfolio-manager-1.3.0-${arch}`, basename(process.execPath))
    assert.equal(readFileSync(unpacked, 'utf8'), `new binary ${arch}`)

    // Unpacked but never swapped in: cleared at the next start.
    u.cleanUp()
    assert.equal(existsSync(unpackDir), false)
    assert.ok(existsSync(installed), 'the install itself is untouched')
  }

  // A checked tarball that isn't laid out right leaves nothing behind.
  serve(release('1.3.0', { [assetNameFor('targz', 'x64', '1.3.0')]: tarball('x64', false) }))
  const odd = updater(t, { kind: 'targz', target: installed, blocked: null })
  await odd.u.check(true)
  assert.equal(odd.u.snapshot.state, 'error')
  assert.match(odd.u.snapshot.message, /laid out/)
  assert.equal(existsSync(unpackDir), false)
  assert.equal(existsSync(odd.updates), false)

  // A tarball that fails its checksum is never unpacked.
  serve(release('1.3.0', { [assetNameFor('targz', 'x64', '1.3.0')]: tarball('x64') }, { wrongSum: assetNameFor('targz', 'x64', '1.3.0') }))
  const bad = updater(t, { kind: 'targz', target: installed, blocked: null })
  await bad.u.check(true)
  assert.equal(bad.u.snapshot.state, 'error')
  assert.match(bad.u.snapshot.message, /SHA256SUMS/)
  assert.equal(existsSync(unpackDir), false)
})

test('the portable swap script waits, moves the checked .exe over the old one, and refuses odd paths', () => {
  const script = portableSwap('4321', 'C:\\Users\\a\\AppData\\updates\\G-portable.exe', 'D:\\Apps\\Goldfelty.exe', true)
  assert.match(script, /PID eq 4321/)
  assert.ok(script.includes('move /Y "C:\\Users\\a\\AppData\\updates\\G-portable.exe" "D:\\Apps\\Goldfelty.exe"'))
  assert.ok(script.includes('start "" "D:\\Apps\\Goldfelty.exe"'))
  assert.ok(!portableSwap('1', 'a.exe', 'b.exe', false).includes('start '), 'no relaunch when quitting')
  assert.throws(() => portableSwap('1', 'a".exe', 'b.exe', true), /Unexpected path/)
})

test('a Mac copy running from the disk image is told to move it', async (t) => {
  serve(release('1.3.0', { 'Goldfelty.Portfolio.Manager-1.3.0-arm64-mac.zip': Buffer.from('zip'), 'Goldfelty.Portfolio.Manager-1.3.0-arm64.dmg': Buffer.from('dmg') }))
  const dmg = updater(t, { kind: 'mac', target: '/Volumes/G/Goldfelty.app', blocked: 'Move Goldfelty to your Applications folder to get updates.' }, { arch: 'arm64' })
  await dmg.u.check(true)
  assert.equal(dmg.u.snapshot.state, 'manual')
  assert.match(dmg.u.snapshot.message, /Applications/)
  assert.ok(!hits.some((p) => p.endsWith('.zip')))
})

test('the Windows installer downloads the setup.exe for its architecture, and doesn’t run it until asked', async (t) => {
  for (const arch of ['x64', 'arm64']) {
    const entries = {}
    for (const a of ['x64', 'arm64']) {
      entries[assetNameFor('nsis', a, '1.3.0')] = Buffer.from(`setup-${a}`)
      entries[assetNameFor('portable', a, '1.3.0')] = Buffer.from(`portable-${a}`)
    }
    serve(release('1.3.0', entries))
    const { u, updates } = updater(t, { kind: 'nsis', target: null, blocked: null }, { arch })
    await u.check(true)
    assert.equal(u.snapshot.state, 'ready', u.snapshot.message)
    const name = `Goldfelty.Portfolio.Manager-1.3.0-${arch}-setup.exe`
    assert.deepEqual(readdirSync(updates), [name])
    assert.equal(readFileSync(join(updates, name), 'utf8'), `setup-${arch}`)
  }
})

test('the Mac zip for each architecture is unpacked and its bundle checked', { skip: process.platform !== 'darwin' }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'goldfelty-mac-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const zipFor = (version, id) => {
    const stage = mkdtempSync(join(root, 'stage-'))
    const app = join(stage, 'Goldfelty Portfolio Manager.app')
    mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(
      join(app, 'Contents', 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`
    )
    const zip = join(stage, 'app.zip')
    execFileSync('ditto', ['-c', '-k', '--keepParent', app, zip])
    return readFileSync(zip)
  }
  for (const arch of ['x64', 'arm64']) {
    serve(release('1.3.0', { [`Goldfelty.Portfolio.Manager-1.3.0-${arch}-mac.zip`]: zipFor('1.3.0', 'com.goldfelty.portfolio'), [`Goldfelty.Portfolio.Manager-1.3.0-${arch}.dmg`]: Buffer.from('dmg') }))
    const { u, updates } = updater(t, { kind: 'mac', target: join(root, 'Installed.app'), blocked: null }, { arch })
    await u.check(true)
    assert.equal(u.snapshot.state, 'ready', u.snapshot.message)
    assert.ok(existsSync(join(updates, 'unpacked', 'Goldfelty Portfolio Manager.app', 'Contents', 'Info.plist')))
    assert.ok(hits.includes(`/dl/1.3.0/Goldfelty.Portfolio.Manager-1.3.0-${arch}-mac.zip`))
    assert.ok(!hits.some((p) => p.endsWith('.dmg')))
  }

  serve(release('1.3.0', { 'Goldfelty.Portfolio.Manager-1.3.0-x64-mac.zip': zipFor('1.3.0', 'com.example.other') }))
  const wrong = updater(t, { kind: 'mac', target: join(root, 'Installed.app'), blocked: null })
  await wrong.u.check(true)
  assert.equal(wrong.u.snapshot.state, 'error')
  assert.match(wrong.u.snapshot.message, /expected Goldfelty version/)
  assert.equal(existsSync(wrong.updates), false)
})

test('starting up clears half-finished downloads', (t) => {
  const { u, updates } = updater(t, { kind: 'appimage', target: '/x', blocked: null })
  mkdirSync(updates, { recursive: true })
  writeFileSync(join(updates, `${APPIMAGE('1.3.0')}.part`), 'half')
  u.cleanUp()
  assert.equal(existsSync(join(updates, `${APPIMAGE('1.3.0')}.part`)), false)
})

test('the swap scripts replace the app and the folder, and keep the old one if the move fails', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'goldfelty-swap-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  // A process that has already exited, so the script doesn't wait.
  const gone = String(execFileSync('sh', ['-c', 'echo $$']).toString().trim())

  const app = join(root, 'Goldfelty.app')
  const fresh = join(root, 'updates', 'Goldfelty.app')
  mkdirSync(app)
  writeFileSync(join(app, 'v'), 'old')
  mkdirSync(fresh, { recursive: true })
  writeFileSync(join(fresh, 'v'), 'new')
  writeFileSync(join(root, 'mac.sh'), MAC_SWAP)
  execFileSync('sh', [join(root, 'mac.sh'), gone, fresh, app, '0'])
  assert.equal(readFileSync(join(app, 'v'), 'utf8'), 'new')
  assert.equal(existsSync(`${app}.previous`), false)

  // A failed move puts the old app back.
  execFileSync('sh', [join(root, 'mac.sh'), gone, join(root, 'missing.app'), app, '0'])
  assert.equal(readFileSync(join(app, 'v'), 'utf8'), 'new', 'still there after a failed swap')

  // The tar.gz folder script.
  const folder = join(root, 'goldfelty')
  const unpackDir = join(root, '.goldfelty-update-1.3.0')
  const next = join(unpackDir, 'goldfelty-portfolio-manager-1.3.0-x64')
  mkdirSync(folder)
  writeFileSync(join(folder, 'bin'), 'old')
  mkdirSync(next, { recursive: true })
  writeFileSync(join(next, 'bin'), 'new')
  writeFileSync(join(root, 'folder.sh'), FOLDER_SWAP)
  execFileSync('sh', [join(root, 'folder.sh'), gone, next, folder, 'bin', '0'])
  assert.equal(readFileSync(join(folder, 'bin'), 'utf8'), 'new')
  assert.equal(existsSync(unpackDir), false, 'the unpack folder is cleaned up')
  assert.equal(existsSync(`${folder}.previous`), false)
})
