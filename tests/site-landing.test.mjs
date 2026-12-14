import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { FEE_TIERS, FEE_CAP_USD, FEE_BPS, describeSchedule, feeUsd } from '../src/shared/fees.ts'
import { CHAINS } from '../src/shared/chains.ts'
import { WALLET_REGISTRY } from '../src/shared/walletRegistry.ts'
import { CURRENCIES } from '../src/shared/currencies.ts'

/*
 * goldfelty.com's homepage: the claims it makes have to match the app, and the
 * download buttons have to point at this repository's releases.
 */

const site = (p) => fileURLToPath(new URL(`../site/${p}`, import.meta.url))
const html = readFileSync(site('index.html'), 'utf8')
const css = readFileSync(site('style.css'), 'utf8')
const js = readFileSync(site('main.js'), 'utf8')
const REPO_URL = 'https://github.com/gceoale/goldfelty-portfolio-manager'

const text = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
const all = (re) => [...html.matchAll(re)]

function loadMain() {
  const module = { exports: {} }
  vm.runInNewContext(js, { module, console })
  return module.exports
}

/* ---- repository and links --------------------------------------------------- */

test('nothing points at the old repository name', () => {
  for (const [name, body] of [['index.html', html], ['style.css', css], ['main.js', js]]) {
    assert.ok(!/gceoalexyt/i.test(body), `${name} mentions the old repository owner`)
  }
})

test('every GitHub link is this repository', () => {
  const links = all(/https:\/\/(?:api\.)?github\.com\/[^"'\s<)]*/g).map((m) => m[0])
  assert.ok(links.length > 0)
  for (const link of links) assert.ok(link.startsWith(`${REPO_URL}`) || link === REPO_URL, link)
  for (const link of js.match(/'https:\/\/[^']+'/g) ?? []) {
    assert.match(link, /^'https:\/\/(api\.)?github\.com\/'?/, link)
  }
  const main = loadMain()
  assert.equal(main.RELEASES_URL, `${REPO_URL}/releases/latest`)
  assert.equal(main.DOWNLOAD_PREFIX, `${REPO_URL}/releases/download/`)
  assert.equal(main.API_URL, 'https://api.github.com/repos/gceoale/goldfelty-portfolio-manager/releases/latest')
})

test('download buttons fall back to the releases page without JavaScript', () => {
  const buttons = all(/<a [^>]*data-dl="(primary|second)"[^>]*href="([^"]+)"/g)
  assert.ok(buttons.length >= 2)
  for (const m of buttons) assert.equal(m[2], `${REPO_URL}/releases/latest`)
  assert.match(html, /href="\/download\/"[^>]*>All downloads</)
})

test('no outside scripts, styles or fonts', () => {
  for (const m of all(/<script[^>]*\bsrc="([^"]+)"/g)) assert.ok(m[1].startsWith('/'), m[1])
  for (const m of all(/<link[^>]*rel="(?:stylesheet|preload)"[^>]*href="([^"]+)"/g)) assert.ok(m[1].startsWith('/'), m[1])
  assert.ok(!/@import|url\(\s*['"]?https?:/.test(css), 'style.css loads something from elsewhere')
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]
  assert.match(csp, /script-src 'self';/)
  assert.match(csp, /connect-src 'self' https:\/\/api\.github\.com;/)
})

/* ---- structured data -------------------------------------------------------- */

test('JSON-LD parses and describes the app honestly', () => {
  const blocks = all(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)
  assert.equal(blocks.length, 1)
  const data = JSON.parse(blocks[0][1])
  const app = data['@graph'].find((n) => n['@type'] === 'SoftwareApplication')
  assert.ok(app)
  assert.equal(app.name, 'Goldfelty Portfolio Manager')
  assert.equal(app.applicationCategory, 'FinanceApplication')
  for (const os of ['macOS', 'Windows', 'Linux']) assert.ok(app.operatingSystem.includes(os), os)
  assert.equal(app.url, 'https://goldfelty.com/')
  assert.ok(app.downloadUrl.startsWith(`${REPO_URL}/releases`))
  assert.equal(app.offers.price, '0')
  assert.equal(app.offers.priceCurrency, 'USD')
  const raw = blocks[0][1]
  assert.ok(!/aggregateRating|"review"|ratingValue/i.test(raw), 'no ratings or reviews')
  assert.ok(!/gceoalexyt/.test(raw))
  assert.ok(app.featureList.includes(`${CHAINS.length} networks`))
})

/* ---- the fee ---------------------------------------------------------------- */

test('the fee is stated exactly as the app states it', () => {
  const stated = all(/<span data-fee-schedule>([\s\S]*?)<\/span>/g).map((m) => text(m[1]))
  assert.ok(stated.length >= 2)
  for (const s of stated) assert.equal(s, describeSchedule())
  // And the numbers behind it.
  const [first, rest] = FEE_TIERS
  assert.ok(describeSchedule().includes(`${first.bps / 100}% of the first $${first.upToUsd.toLocaleString('en-US')}`))
  assert.ok(describeSchedule().includes(`${rest.bps / 100}% above that`))
  assert.ok(describeSchedule().includes(`$${FEE_CAP_USD} per send`))
  assert.equal(text(html.match(/<span data-fee-max>([^<]+)<\/span>/)[1]), `${FEE_BPS / 100}%`)
  assert.match(html, new RegExp(`<p class="price">${first.bps / 100}% <span class="price-to">→ ${rest.bps / 100}%</span>`))
})

test('the worked examples match the fee function', () => {
  const rows = all(/<tr data-fee-example="(\d+)"><td>([^<]+)<\/td><td class="num">([^<]+)<\/td><td class="num">([^<]+)<\/td><\/tr>/g)
  assert.ok(rows.length >= 4)
  for (const [, value, shownValue, shownFee, shownRate] of rows) {
    const v = Number(value)
    assert.equal(shownValue, `$${v.toLocaleString('en-US')}`)
    const fee = feeUsd(v)
    const money = Number.isInteger(fee) ? `$${fee.toLocaleString('en-US')}` : `$${fee.toFixed(2)}`
    assert.equal(shownFee, money, `fee on $${v}`)
    assert.equal(shownRate, `${Number(((fee / v) * 100).toFixed(2))}%`, `rate on $${v}`)
  }
  // The cap shows up in the table.
  assert.ok(rows.some((r) => feeUsd(Number(r[1])) === FEE_CAP_USD))
})

test('the no-price and shown-first rules are on the page', () => {
  const body = text(html)
  assert.match(body, /can’t price a token, there’s no fee/)
  assert.match(body, /value in US dollars/)
  assert.match(body, /before you approve/)
  assert.match(html, /href="\/terms\/"/)
})

/* ---- counts ------------------------------------------------------------------ */

test('network, wallet and currency counts match the app', () => {
  const counts = {
    networks: CHAINS.length,
    evm: CHAINS.filter((c) => c.family === 'evm').length,
    sendable: CHAINS.filter((c) => c.canSend !== false).length,
    currencies: CURRENCIES.length,
    'browser-wallets': WALLET_REGISTRY.length
  }
  const seen = new Set()
  for (const [, key, value] of all(/<span data-count="([a-z-]+)">(\d+)<\/span>/g)) {
    assert.ok(key in counts, `unknown count ${key}`)
    assert.equal(Number(value), counts[key], key)
    seen.add(key)
  }
  assert.deepEqual([...seen].sort(), Object.keys(counts).sort())
  // Bare "N networks" in the copy must be one of the real numbers too.
  for (const [, n] of all(/\b(\d+) networks\b/g)) {
    assert.ok([counts.networks, counts.sendable].includes(Number(n)), `${n} networks`)
  }
  assert.ok(html.includes(`${counts.networks} networks`))
  assert.equal(CHAINS.length - counts.evm, 6)
})

test('the browser wallet list is the app’s list', () => {
  const list = html.match(/<ul class="chips" data-list="browser-wallets">([\s\S]*?)<\/ul>/)[1]
  const names = [...list.matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1].trim())
  assert.deepEqual([...names].sort(), WALLET_REGISTRY.map((w) => w.name).sort())
})

/* ---- accessibility basics ---------------------------------------------------- */

test('landmarks, one h1, alt text and a skip link', () => {
  assert.match(html, /<html lang="en">/)
  assert.equal(all(/<h1[\s>]/g).length, 1)
  assert.equal(all(/<main[\s>]/g).length, 1)
  assert.match(html, /<header class="top">/)
  assert.match(html, /<footer>/)
  assert.match(html, /<nav aria-label="Main">/)
  assert.match(html, /<a class="skip" href="#main">/)
  assert.match(html, /<main id="main">/)
  for (const [img] of all(/<img\b[^>]*>/g)) assert.match(img, /\salt="/, img)
  assert.match(html, /<source srcset="\/screenshot-dark\.png" media="\(prefers-color-scheme: dark\)"/)
  assert.match(css, /:focus-visible/)
  assert.match(css, /prefers-color-scheme: dark/)
  // In-page links go somewhere.
  for (const [, id] of all(/href="#([a-z-]+)"/g)) assert.match(html, new RegExp(`id="${id}"`), `#${id}`)
})

test('open source licence and privacy are linked', () => {
  assert.match(html, /Apache-2\.0/)
  assert.match(html, /href="\/privacy\/"/)
  assert.match(html, new RegExp(`href="${REPO_URL}"`))
  const pkg = createRequire(import.meta.url)('../package.json')
  assert.equal(pkg.license, 'Apache-2.0')
})

/* ---- download picking --------------------------------------------------------- */

// The 1.3.0 release, as GitHub serves it.
const NAMES = [
  'goldfelty-portfolio-manager-1.3.0-arm64.tar.gz',
  'goldfelty-portfolio-manager-1.3.0-x64.tar.gz',
  'goldfelty-portfolio-manager-1.3.0.aarch64.rpm',
  'goldfelty-portfolio-manager-1.3.0.x86_64.rpm',
  'goldfelty-portfolio-manager_1.3.0_amd64.deb',
  'goldfelty-portfolio-manager_1.3.0_arm64.deb',
  'Goldfelty.Portfolio.Manager-1.3.0-arm64-mac.zip',
  'Goldfelty.Portfolio.Manager-1.3.0-arm64-portable.exe',
  'Goldfelty.Portfolio.Manager-1.3.0-arm64-setup.exe',
  'Goldfelty.Portfolio.Manager-1.3.0-arm64.AppImage',
  'Goldfelty.Portfolio.Manager-1.3.0-arm64.dmg',
  'Goldfelty.Portfolio.Manager-1.3.0-portable.exe',
  'Goldfelty.Portfolio.Manager-1.3.0-setup.exe',
  'Goldfelty.Portfolio.Manager-1.3.0-x64-mac.zip',
  'Goldfelty.Portfolio.Manager-1.3.0-x64-portable.exe',
  'Goldfelty.Portfolio.Manager-1.3.0-x64-setup.exe',
  'Goldfelty.Portfolio.Manager-1.3.0-x64.dmg',
  'Goldfelty.Portfolio.Manager-1.3.0-x86_64.AppImage',
  'SHA256SUMS.txt'
]
const ASSETS = NAMES.map((name) => ({ name, size: 1, browser_download_url: `${REPO_URL}/releases/download/v1.3.0/${name}` }))

test('each build picks the right file from a real release', () => {
  const { pickAsset } = loadMain()
  const expected = {
    'mac-arm64': 'Goldfelty.Portfolio.Manager-1.3.0-arm64.dmg',
    'mac-x64': 'Goldfelty.Portfolio.Manager-1.3.0-x64.dmg',
    'win-x64': 'Goldfelty.Portfolio.Manager-1.3.0-x64-setup.exe',
    'win-arm64': 'Goldfelty.Portfolio.Manager-1.3.0-arm64-setup.exe',
    'linux-x64': 'Goldfelty.Portfolio.Manager-1.3.0-x86_64.AppImage',
    'linux-arm64': 'Goldfelty.Portfolio.Manager-1.3.0-arm64.AppImage'
  }
  for (const [key, name] of Object.entries(expected)) assert.equal(pickAsset(ASSETS, key)?.name, name, key)
  assert.equal(pickAsset(ASSETS, 'nope'), null)
  assert.equal(pickAsset(null, 'mac-arm64'), null)
})

test('a file from anywhere but this repository is never linked', () => {
  const { pickAsset } = loadMain()
  const elsewhere = [
    { name: 'Goldfelty.Portfolio.Manager-1.3.0-arm64.dmg', browser_download_url: 'https://github.com/someone-else/goldfelty-portfolio-manager/releases/download/v1.3.0/x.dmg' },
    { name: 'Goldfelty.Portfolio.Manager-1.3.0-arm64.dmg', browser_download_url: 'https://evil.example/releases/download/x.dmg' },
    { name: 'Goldfelty.Portfolio.Manager-1.3.0-arm64.dmg', browser_download_url: 'javascript:alert(1)' }
  ]
  assert.equal(pickAsset(elsewhere, 'mac-arm64'), null)
})

test('the visitor’s computer is guessed sensibly', () => {
  const { detect, choices } = loadMain()
  const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
  const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
  const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0'
  const LINUX_ARM = 'Mozilla/5.0 (X11; Linux aarch64; rv:130.0) Gecko/20100101 Firefox/130.0'
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'

  const plain = (v) => JSON.parse(JSON.stringify(v))
  // Safari can't tell Apple silicon from Intel, so both are offered, Apple silicon first.
  assert.deepEqual(plain(detect({ ua: SAFARI_MAC, platform: 'MacIntel' })), { os: 'mac', arch: null })
  assert.deepEqual(plain(choices(detect({ ua: SAFARI_MAC, platform: 'MacIntel' }))), ['mac-arm64', 'mac-x64'])
  // Chromium's architecture hint settles it.
  assert.deepEqual(plain(choices(detect({ ua: SAFARI_MAC, uaPlatform: 'macOS', arch: 'arm' }))), ['mac-arm64'])
  assert.deepEqual(plain(choices(detect({ ua: SAFARI_MAC, uaPlatform: 'macOS', arch: 'x86' }))), ['mac-x64'])
  assert.deepEqual(plain(choices(detect({ ua: CHROME_WIN, platform: 'Win32' }))), ['win-x64'])
  assert.deepEqual(plain(choices(detect({ ua: CHROME_WIN, uaPlatform: 'Windows', arch: 'arm' }))), ['win-arm64'])
  assert.deepEqual(plain(choices(detect({ ua: FIREFOX_LINUX, platform: 'Linux x86_64' }))), ['linux-x64'])
  assert.deepEqual(plain(choices(detect({ ua: LINUX_ARM, platform: 'Linux aarch64' }))), ['linux-arm64'])
  // Phones and tablets get no desktop file.
  assert.deepEqual(plain(choices(detect({ ua: IPHONE, platform: 'iPhone' }))), [])
  assert.deepEqual(plain(choices(detect({ ua: ANDROID, platform: 'Linux armv81' }))), [])
  assert.deepEqual(plain(choices(detect({ ua: SAFARI_MAC, platform: 'MacIntel', touchPoints: 5 }))), [])
  assert.deepEqual(plain(choices(detect({ ua: ANDROID, uaPlatform: 'Android', mobile: true }))), [])
  assert.deepEqual(plain(choices(detect({ ua: '', platform: '' }))), [])
})
