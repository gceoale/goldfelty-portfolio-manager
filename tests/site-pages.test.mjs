// The generated site pages (Download, Help, Networks, Changelog): the
// generator is deterministic, the committed pages are what it builds today,
// and the pages say what the app and the Terms say.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PAGES,
  buildAll,
  buildChangelog,
  buildNetworks,
  buildSitemap,
  parseReleaseNotes,
  pageDates,
  tagDates,
  markdown,
  releaseFiles,
  assetPattern
} from '../scripts/build-site-pages.mjs'
import { CHAINS } from '../src/shared/chains.ts'
import { describeSchedule, FEE_CAP_USD } from '../src/shared/fees.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const NOTES = read('.github/RELEASE_NOTES.md')
const { version } = JSON.parse(read('package.json'))

test('the generator gives the same bytes every time', async () => {
  const a = await buildAll()
  const b = await buildAll()
  assert.deepEqual(a, b)
  assert.equal(buildNetworks(CHAINS), buildNetworks([...CHAINS].reverse()), 'row order does not depend on input order')
  const dates = { '1.3.0': '2026-12-07' }
  assert.equal(buildChangelog(NOTES, dates), buildChangelog(NOTES, dates))
})

test('the committed pages are up to date with the generator', async () => {
  const files = await buildAll()
  for (const [rel, content] of Object.entries(files)) {
    assert.ok(existsSync(join(ROOT, rel)), `${rel} is missing: run node scripts/build-site-pages.mjs`)
    assert.equal(read(rel), content, `${rel} is stale: run node scripts/build-site-pages.mjs`)
  }
})

test('the sitemap lists every public page, and adding pages twice changes nothing', () => {
  const sitemap = read('site/sitemap.xml')
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  assert.equal(new Set(locs).size, locs.length, 'no page listed twice')
  const pages = ['/']
  for (const dir of readdirSync(join(ROOT, 'site'))) {
    if (dir === 'admin') continue
    if (statSync(join(ROOT, 'site', dir)).isDirectory() && existsSync(join(ROOT, 'site', dir, 'index.html'))) pages.push(`/${dir}/`)
  }
  for (const p of pages) assert.ok(locs.includes(`https://goldfelty.com${p}`), `sitemap is missing ${p}`)
  for (const p of PAGES) assert.ok(locs.includes(`https://goldfelty.com${p.path}`))
  assert.ok(!locs.some((l) => l.includes('/admin/')))
  assert.equal(buildSitemap(sitemap), sitemap)
})

test('nothing new names the old repository', () => {
  const old = ['gceoalexyt', 'ops'].join('-')
  const files = [
    ...PAGES.map((p) => p.file),
    'site/pages.css',
    'site/pages.js',
    'site/sitemap.xml',
    'scripts/build-site-pages.mjs',
    'scripts/site-pages/help.html'
  ]
  for (const f of files) assert.ok(!read(f).includes(old), `${f} names the old repository`)
})

test('the help page states the fee exactly as the app and the Terms do', () => {
  const help = read('site/help/index.html')
  const schedule = describeSchedule()
  assert.match(schedule, /^0\.5% of the first \$10,000, 0\.3% above that, and never more than \$150 per send$/)
  assert.ok(help.includes(schedule), 'help quotes describeSchedule()')
  assert.ok(help.includes('US-dollar value'), 'worked out in USD')
  assert.match(help, /can’t price a token, there’s no fee/)
  // No other rate or cap anywhere on the page.
  const rates = new Set([...help.matchAll(/\d+(?:\.\d+)?%/g)].map((m) => m[0]))
  assert.deepEqual([...rates].sort(), ['0.3%', '0.5%'])
  const caps = new Set([...help.matchAll(/\$\d+(?:,\d{3})*/g)].map((m) => m[0]))
  assert.deepEqual([...caps].sort(), ['$1', `$10,000`, `$${FEE_CAP_USD}`])
  // The Terms say the same schedule.
  const terms = read('site/terms/index.html')
  assert.match(terms, /0\.5% of the first US\$10,000 of each send,\s+0\.3% of any amount above that, and never more than US\$150 on a single send/)
})

test('the networks page lists every network once, with what it can do', () => {
  const html = read('site/networks/index.html')
  const rows = [...html.matchAll(/<tr data-search="[^"]*">([\s\S]*?)<\/tr>/g)].map((m) => m[1])
  assert.equal(rows.length, CHAINS.length)
  assert.equal(CHAINS.length, 125)
  const esc = (s) => s.replace(/&/g, '&amp;')
  for (const c of CHAINS) {
    const row = rows.find((r) => r.includes(`<td>${esc(c.name)}`))
    assert.ok(row, `${c.name} is listed`)
    assert.ok(row.includes(`<td>${esc(c.nativeSymbol)}</td>`), `${c.name} shows ${c.nativeSymbol}`)
    if (c.family === 'evm') assert.ok(row.includes(`<td class="num">${c.id}</td>`), `${c.name} shows chain id ${c.id}`)
    assert.equal(row.includes('Balance only'), !c.canSend, `${c.name} sending`)
  }
  assert.match(html, /It can send on 122 of them/)
})

test('the changelog has every release in the notes, newest first, with dates kept', () => {
  const releases = parseReleaseNotes(NOTES)
  assert.ok(releases.length >= 5)
  assert.equal(releases[0].version, version, 'the newest notes are for the current version')
  assert.ok(releases.some((r) => r.version === '1.2.0'), '“What arrived in 1.2” is 1.2.0')
  const html = read('site/changelog/index.html')
  let last = -1
  for (const r of releases) {
    const at = html.indexOf(`id="v${r.version.replace(/\./g, '-')}"`)
    assert.ok(at > last, `${r.version} is listed in order`)
    last = at
  }
  assert.ok(!html.includes('Which file do I download'), 'download help stays on the download page')
  // A checkout without tags keeps the dates already on the page.
  const kept = pageDates(html)
  // A version is dated once its tag exists; before the release it has none yet.
  if (tagDates(ROOT)[version]) assert.ok(kept[version], 'the current version is dated')
  assert.equal(buildChangelog(NOTES, kept), html)
})

test('the release-notes Markdown is escaped and converted', () => {
  assert.equal(markdown('Use `<file>` and **this** [Terms](https://goldfelty.com/terms/).'), '<p>Use <code>&lt;file&gt;</code> and <strong>this</strong> <a href="/terms/">Terms</a>.</p>')
  assert.equal(markdown('```bash\na < b\n```'), '<pre><code>a &lt; b</code></pre>')
  assert.equal(markdown('- one\n- two'), '<ul>\n  <li>one</li>\n  <li>two</li>\n</ul>')
  assert.equal(markdown('Say "hi", it\'s fine'), '<p>Say “hi”, it’s fine</p>')
})

test('the download page links every file electron-builder makes, for this version', () => {
  const yml = read('electron-builder.yml')
  const product = yml.match(/^productName: (.+)$/m)[1].trim().replace(/ /g, '.')
  const name = JSON.parse(read('package.json')).name
  const templates = [...yml.matchAll(/artifactName: (.+)$/gm)].map((m) => m[1].trim())
  const files = releaseFiles(version).map((f) => f.name)
  for (const t of templates) {
    const re = new RegExp(
      '^' +
        t
          .replace(/[.]/g, '\\.')
          .replace('${productName}', product.replace(/\./g, '\\.'))
          .replace('${name}', name)
          .replace('${version}', version.replace(/\./g, '\\.'))
          .replace('${arch}', '[a-z0-9_]+')
          .replace('${ext}', '[A-Za-z.]+') +
        '$'
    )
    assert.ok(files.some((f) => re.test(f)), `a file for ${t}`)
  }
  const html = read('site/download/index.html')
  for (const f of files) {
    assert.ok(html.includes(`/releases/download/v${version}/${encodeURIComponent(f)}"`), `links ${f}`)
    assert.ok(new RegExp(assetPattern(f, version)).test(f.replace(version, '9.10.11')), `${f} is found in later releases`)
  }
  for (const tool of ['shasum -a 256', 'sha256sum', 'certutil -hashfile', 'SHA256SUMS.txt', 'gh attestation verify']) assert.ok(html.includes(tool), tool)
  assert.match(html, /Electron 44/)
  const electron = JSON.parse(read('package.json')).devDependencies.electron
  assert.match(electron, /^\^?44\./, 'requirements follow the Electron version; update the page when it changes')
})

test('pages keep to the site’s CSP: no inline script or style, scripts only where needed', () => {
  for (const p of PAGES) {
    const html = read(p.file)
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1])
    for (const s of scripts) assert.match(s, /^ src="\/pages\.js"$/, `${p.file} has only /pages.js`)
    assert.ok(!/\sstyle="/.test(html), `${p.file} has no inline style`)
    assert.ok(!/\son[a-z]+="/.test(html), `${p.file} has no inline handlers`)
    assert.match(csp, scripts.length ? /script-src 'self'/ : /script-src 'none'/)
    assert.ok(html.includes('<link rel="stylesheet" href="/style.css" />\n<link rel="stylesheet" href="/pages.css" />'), 'pages.css loads after style.css')
    // Every link to another page of the site goes somewhere that exists.
    for (const m of html.matchAll(/href="(\/[^"#?]*)/g)) {
      const target = m[1].endsWith('/') ? `${m[1]}index.html` : m[1]
      assert.ok(existsSync(join(ROOT, 'site', target)), `${p.file} links to missing ${m[1]}`)
    }
  }
  assert.match(read('site/download/index.html'), /connect-src https:\/\/api\.github\.com/)
})
