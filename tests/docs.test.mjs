import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHAINS } from '../src/shared/chains.ts'
import { FEE_TIERS, FEE_CAP_USD } from '../src/shared/fees.ts'
import { CURRENCIES } from '../src/shared/currencies.ts'
import { MULTICALL3, READS_PER_AGGREGATE } from '../src/main/multicall.ts'
import { DISCOVERY_EVERY_MS } from '../src/main/discovery.ts'
import { KDF_PARAMS } from '../src/main/crypto.ts'
import { DEFAULT_SETTINGS } from '../src/main/settings.ts'
import { REPO } from '../src/main/updater.ts'

// The docs make claims about the code. These tests keep them true.

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(resolve(ROOT, path), 'utf8')

const DOCS = ['README.md', 'docs/ARCHITECTURE.md', 'docs/CONTRIBUTING.md']
const text = Object.fromEntries(DOCS.map((path) => [path, read(path)]))
const readme = text['README.md']
const architecture = text['docs/ARCHITECTURE.md']
const contributing = text['docs/CONTRIBUTING.md']
const pkg = JSON.parse(read('package.json'))

const evm = CHAINS.filter((c) => c.family === 'evm')
const nonEvm = CHAINS.filter((c) => c.family !== 'evm')

test('README network counts match the chain list', () => {
  assert.match(readme, new RegExp(`\\b${CHAINS.length} networks\\b`))
  const mainnets = evm.filter((c) => !c.testnet)
  assert.ok(mainnets.some((c) => c.key === 'ethereum'))
  // "Ethereum and 117 other EVM mainnets"
  assert.match(readme, new RegExp(`Ethereum and ${mainnets.length - 1} other EVM mainnets`))
  assert.ok(!/other EVM networks/.test(readme), 'say mainnets, so Sepolia isn’t counted twice')
  assert.match(readme, new RegExp(`\\b${nonEvm.length} networks\\s+that aren’t EVM`))
  for (const testnet of evm.filter((c) => c.testnet)) assert.ok(readme.includes(testnet.name), testnet.name)
})

test('README says which chains can send, as chain.canSend does', () => {
  const sendRow = readme.split('\n').find((line) => line.startsWith('| Bitcoin, Solana, Tron |'))
  const viewRow = readme.split('\n').find((line) => line.includes('| No: send from the wallet itself |'))
  assert.ok(sendRow && viewRow)
  for (const chain of nonEvm) {
    const row = chain.canSend ? sendRow : viewRow
    assert.ok(row.includes(chain.name), `${chain.name} belongs in the ${chain.canSend ? 'send' : 'balances-only'} row`)
  }
  assert.ok(evm.every((c) => c.canSend), 'every EVM network can send')
})

test('the fee wording matches src/shared/fees.ts', () => {
  assert.equal(FEE_TIERS.length, 2)
  const [first, rest] = FEE_TIERS
  const firstPct = `${first.bps / 100}%`
  const restPct = `${rest.bps / 100}%`
  const limit = `$${first.upToUsd.toLocaleString('en-US')}`
  for (const doc of [readme, architecture]) {
    assert.ok(doc.includes(`${firstPct} of the first ${limit}`), 'first tier')
    assert.ok(doc.includes(restPct), 'second tier')
    assert.ok(doc.includes(`$${FEE_CAP_USD}`), 'cap')
  }
  assert.match(readme, /never more than \$150 per send/)
  assert.match(readme, /no price pays no fee/)
})

test('every npm script the docs mention exists', () => {
  for (const [path, doc] of Object.entries(text)) {
    const named = [...doc.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1])
    // "`dist:win`" in the scripts table, shorthand for npm run dist:win.
    named.push(...[...doc.matchAll(/`(dist:\w+)`/g)].map((m) => m[1]))
    assert.ok(named.length > 0 || path === 'docs/ARCHITECTURE.md')
    for (const name of named) assert.ok(name in pkg.scripts, `${path}: npm run ${name}`)
  }
})

test('the end-to-end variables in CONTRIBUTING are the ones scripts/e2e.cjs reads', () => {
  const e2e = read('scripts/e2e.cjs')
  for (const name of ['SHOT_DIR', 'E2E_SCALE', 'E2E_CLEAN']) {
    assert.ok(contributing.includes(`\`${name}\``), name)
    assert.ok(e2e.includes(`process.env.${name}`), name)
  }
})

test('licence and repository names are current', () => {
  assert.equal(pkg.license, 'Apache-2.0')
  assert.match(read('LICENSE'), /Apache License\s+Version 2\.0/)
  assert.match(readme, /## Licence\s+Apache-2\.0/)
  assert.equal(REPO, 'gceoale/goldfelty-portfolio-manager')
  assert.ok(readme.includes(`https://github.com/${REPO}/releases`))
  assert.ok(readme.includes(`--repo ${REPO}`))
  for (const [path, doc] of Object.entries(text)) {
    assert.ok(!doc.includes('gceoalexyt-ops'), `${path} names the old repository`)
  }
})

test('relative links in the docs point at files that exist', () => {
  for (const [path, doc] of Object.entries(text)) {
    for (const [, target] of doc.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:|#)/.test(target)) continue
      const file = resolve(ROOT, dirname(path), target.split('#')[0])
      assert.ok(existsSync(file), `${path} links to ${target}`)
    }
  }
})

test('figures in the docs match the code', () => {
  assert.match(readme, new RegExp(`\\b${CURRENCIES.length} display currencies`))
  assert.match(readme, new RegExp(`\\(${DEFAULT_SETTINGS.autoLockMinutes} minutes unless you change it\\)`))
  assert.ok(architecture.includes(MULTICALL3))
  assert.ok(architecture.includes(`up to ${READS_PER_AGGREGATE} reads per call`))
  assert.equal(DISCOVERY_EVERY_MS, 24 * 3600_000)
  assert.match(architecture, /once a day/)
  assert.equal(KDF_PARAMS.N, 2 ** 17)
  assert.ok(architecture.includes(`N = 2^17, r = ${KDF_PARAMS.r}, p = ${KDF_PARAMS.p}`))
})

test('source files the docs name in backticks exist', () => {
  for (const [path, doc] of Object.entries(text)) {
    for (const [, name] of doc.matchAll(/`((?:src|scripts|tests|api|site|\.github)\/[\w./-]+\.(?:ts|tsx|mjs|cjs|js|yml|md|json))`/g)) {
      assert.ok(existsSync(resolve(ROOT, name)), `${path} names ${name}`)
    }
  }
})
