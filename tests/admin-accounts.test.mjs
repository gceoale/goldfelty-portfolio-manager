import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

// The owner dashboard's search and CSV helpers, run as the browser runs them:
// a classic script that defines one global.
const source = readFileSync(new URL('../site/admin/accounts.js', import.meta.url), 'utf8')
const context = {}
vm.runInNewContext(`${source}\nthis.GoldfeltyAdmin = GoldfeltyAdmin`, context)
const lib = context.GoldfeltyAdmin

test('CSV cells that a spreadsheet would run as formulas are neutralised', () => {
  for (const evil of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) {
    const cell = lib.cell(evil)
    assert.ok(cell.startsWith(`"'`), `${JSON.stringify(evil)} -> ${cell}`)
  }
  assert.equal(lib.cell('alice'), '"alice"')
  assert.equal(lib.cell('a=b'), '"a=b"', 'only a leading sign matters')
})

test('CSV cells are quoted with quotes doubled, and numbers stay numbers', () => {
  assert.equal(lib.cell('say "hi", ok'), '"say ""hi"", ok"')
  assert.equal(lib.cell('two\nlines'), '"two\nlines"')
  assert.equal(lib.cell(1234.5), '1234.5')
  assert.equal(lib.cell(0), '0')
  assert.equal(lib.cell(NaN), '')
  assert.equal(lib.cell(null), '')
  assert.equal(lib.cell(undefined), '')
})

test('the accounts CSV has a header, CRLF rows and a BOM', () => {
  const csv = lib.accountsCsv([
    { username: 'ann', email: '=cmd@example.com', address: '0xAbC', createdAt: '2026-12-01T00:00:00.000Z', value: 10.5, currency: 'USD', wallets: 2, reportedAt: '2026-12-02T00:00:00.000Z' },
    { username: 'ben', email: 'ben@example.com', address: '0xdef', createdAt: '2026-12-03T00:00:00.000Z', value: null, currency: null, wallets: null, reportedAt: null }
  ])
  assert.ok(csv.startsWith('﻿'))
  const lines = csv.slice(1).split('\r\n')
  assert.equal(lines.at(-1), '', 'ends with a line break')
  assert.equal(lines[0], '"Username","Email","Address","Joined","Wallets","Portfolio","Currency","Reported"')
  assert.equal(lines[1], `"ann","'=cmd@example.com","0xAbC","2026-12-01T00:00:00.000Z",2,10.5,"USD","2026-12-02T00:00:00.000Z"`)
  assert.equal(lines[2], '"ben","ben@example.com","0xdef","2026-12-03T00:00:00.000Z",,,"",""')
  assert.equal(lib.accountsCsv([]).slice(1), `${lines[0]}\r\n`)
})

test('local search matches username, email or address in any case, as the API does', () => {
  const a = { username: 'quinn', email: 'Quinn@Example.com', address: '0xAbCdEf0000000000000000000000000000000000' }
  assert.equal(lib.matches(a, ''), true)
  assert.equal(lib.matches(a, 'QUI'), true)
  assert.equal(lib.matches(a, 'example.COM'), true)
  assert.equal(lib.matches(a, ' abcdef '), true)
  assert.equal(lib.matches(a, 'nobody'), false)
  assert.equal(lib.matches({ username: 'x' }, 'y'), false)
})

test('addresses are shortened for the table, and export names are safe', () => {
  assert.equal(lib.shortAddress('0x1234567890abcdef1234567890abcdef12345678'), '0x1234…5678')
  assert.equal(lib.shortAddress(''), '')
  const now = Date.parse('2026-12-13T12:00:00Z')
  assert.equal(lib.csvName('', now), 'goldfelty-accounts-2026-12-13.csv')
  assert.equal(lib.csvName(' Gmail.com/../x ', now), 'goldfelty-accounts-2026-12-13-gmail-com-x.csv')
})

test('the dashboard loads the helpers before its own script, under its CSP', () => {
  const html = readFileSync(new URL('../site/admin/index.html', import.meta.url), 'utf8')
  assert.ok(html.indexOf('/admin/accounts.js') < html.indexOf('/admin/admin.js'))
  assert.match(html, /connect-src https:\/\/api\.goldfelty\.com /)
  const admin = readFileSync(new URL('../site/admin/admin.js', import.meta.url), 'utf8')
  // Account data is user-supplied: it goes in with textContent, never as HTML.
  assert.doesNotMatch(admin, /innerHTML|insertAdjacentHTML|document\.write/)
})
