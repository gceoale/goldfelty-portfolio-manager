import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHAINS } from '../src/shared/chains.ts'
import { KDF_PARAMS } from '../src/main/crypto.ts'
import { DEFAULT_SETTINGS, AUTO_LOCK_LIMITS } from '../src/main/settings.ts'
import { FREE_ATTEMPTS, MAX_WAIT_MS } from '../src/main/prefs.ts'
import { REPORT_EVERY_MS } from '../src/main/sharing.ts'
import { REPO } from '../src/main/updater.ts'

/**
 * The privacy and security pages make claims about the code. These tests
 * hold the pages to it: every service the privacy page names must really be
 * one the app (or a library it uses) talks to, and the numbers on the
 * security page must be the ones in the source.
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const privacy = readFileSync(join(root, 'site/privacy/index.html'), 'utf8')
const security = readFileSync(join(root, 'site/security/index.html'), 'utf8')

/** Hosts reached by a library rather than by Goldfelty's own code, and the package that reaches them. */
const LIBRARY_HOSTS = {
  'relay.walletconnect.org': '@walletconnect/core',
  'cdn.live.ledger.com': '@ledgerhq/hw-app-eth',
  'data.trezor.io': '@trezor/connect-core'
}

function filesUnder(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) filesUnder(path, out)
    else if (/\.(ts|tsx|js|mjs|cjs|json)$/.test(name)) out.push(path)
  }
  return out
}

const sourceText = [...filesUnder(join(root, 'src')), ...filesUnder(join(root, 'api/src'))].map((f) => readFileSync(f, 'utf8')).join('\n')

function packageText(name) {
  const dir = join(root, 'node_modules', name)
  assert.ok(existsSync(dir), `${name} is installed`)
  return filesUnder(dir).map((f) => readFileSync(f, 'utf8')).join('\n')
}

/** Every hostname in the page's text and links. */
function hostnames(html) {
  const text = html.replace(/<meta[^>]*>/g, '').replace(/<link[^>]*>/g, '')
  const found = text.match(/\b(?:[a-z0-9-]+\.)+(?:com|org|io|fi|net|info|space|xyz|dev|app)\b/gi) ?? []
  return [...new Set(found.map((h) => h.toLowerCase()))]
}

const hostOf = (url) => new URL(url).hostname

test('neither page carries the old repository name', () => {
  for (const page of [privacy, security]) {
    assert.doesNotMatch(page, /gceoalexyt-ops/)
    assert.doesNotMatch(page, /SECURITY-AUDIT\.md">security\s+review/)
  }
  assert.equal(REPO, 'gceoale/goldfelty-portfolio-manager')
})

test('both pages carry the current date', () => {
  assert.match(privacy, /Last updated 13 December 2026/)
  assert.match(security, /Last updated 13 December 2026/)
})

test('every service the privacy page names appears in the code', () => {
  const hosts = hostnames(privacy)
  assert.ok(hosts.length > 15, `found ${hosts.length} hostnames`)
  for (const host of hosts) {
    const pkg = LIBRARY_HOSTS[host]
    if (pkg) assert.ok(packageText(pkg).includes(host), `${host} is reached by ${pkg}`)
    else assert.ok(sourceText.includes(host), `${host} appears in src/ or api/`)
  }
})

test('the privacy page names every built-in service outside the EVM networks', () => {
  const hosts = hostnames(privacy)
  const named = (host) => hosts.some((h) => h === host || host.endsWith(`.${h}`))
  for (const chain of CHAINS.filter((c) => c.family !== 'evm')) {
    for (const url of chain.rpcUrls) assert.ok(named(hostOf(url)), `${chain.name}: ${hostOf(url)} is listed`)
  }
  for (const host of [
    hostOf(DEFAULT_SETTINGS.priceProviderUrl),
    'coins.llama.fi',
    'api.goldfelty.com',
    'api.github.com',
    'github.com',
    ...Object.keys(LIBRARY_HOSTS)
  ]) {
    assert.ok(named(host), `${host} is listed`)
  }
  // Ethereum's own defaults, so the RPC paragraph stays honest.
  for (const url of CHAINS.find((c) => c.id === 1).rpcUrls) assert.ok(named(hostOf(url)), `${hostOf(url)} is listed`)
})

test('privacy page states the sharing fields and cadence the code uses', () => {
  assert.equal(REPORT_EVERY_MS, 6 * 3600_000)
  assert.match(privacy, /at most every six hours/)
  const sent = readFileSync(join(root, 'src/main/goldfelty.ts'), 'utf8').match(/JSON\.stringify\(\{ value:[^\n]*\}\)/)?.[0] ?? ''
  for (const field of ['value', 'currency', 'wallets']) assert.match(sent, new RegExp(`\\b${field}\\b`))
  assert.doesNotMatch(sent, /address/)
})

test('privacy page doesn’t promise self-service deletion the API lacks', () => {
  const api = readFileSync(join(root, 'api/src/accounts.js'), 'utf8')
  const hasDelete = /pathname === '\/v1\/accounts[^']*' && request\.method === 'DELETE'/.test(api)
  if (!hasDelete) assert.doesNotMatch(privacy, /delete (?:your|it) (?:account )?(?:from|in) the app/i)
  assert.match(privacy, /support@goldfelty\.com/)
})

test('security page numbers match the source', () => {
  assert.equal(KDF_PARAMS.N, 2 ** 17)
  assert.equal(KDF_PARAMS.r, 8)
  assert.equal(KDF_PARAMS.p, 1)
  assert.match(security, /N = 2<sup>17<\/sup>,\s*r = 8, p = 1/)
  assert.match(security, /AES-256-GCM/)
  assert.equal(DEFAULT_SETTINGS.autoLockMinutes, 10)
  assert.deepEqual({ ...AUTO_LOCK_LIMITS }, { min: 1, max: 120 })
  assert.match(security, /after 10 minutes without input \(you can choose 1 to 120/)
  assert.equal(FREE_ATTEMPTS, 5)
  assert.equal(MAX_WAIT_MS, 15 * 60_000)
  assert.match(security, /After five wrong passwords[^<]*up to 15 minutes/)
})

test('security page links the 1.3 review and keeps the reporting contact', () => {
  assert.ok(existsSync(join(root, 'docs/SECURITY-REVIEW-1.3.md')))
  assert.match(security, /href="https:\/\/github\.com\/gceoale\/goldfelty-portfolio-manager\/blob\/main\/docs\/SECURITY-REVIEW-1\.3\.md"/)
  assert.match(security, /mailto:security@goldfelty\.com/)
  assert.match(security, /SHA256SUMS\.txt/)
})
