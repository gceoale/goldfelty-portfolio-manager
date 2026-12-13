import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDeepLink, linkFromArgv } from '../src/shared/deepLink.ts'

const OPEN = { action: 'open' }

test('a link of ours only ever means "open the app"', () => {
  for (const link of [
    'goldfelty://',
    'goldfelty:///',
    'goldfelty://open',
    'goldfelty://open/',
    'GOLDFELTY://OPEN',
    'https://goldfelty.com/open',
    'https://goldfelty.com/open/',
    'https://GOLDFELTY.COM/open'
  ]) {
    assert.deepEqual(parseDeepLink(link), OPEN, link)
  }
})

test('pairing URIs and anything else with a payload are refused outright', () => {
  // Before 1.1.1 these reached the wallet layer. Now they aren't even parsed as "open".
  assert.equal(parseDeepLink(`goldfelty://wc?uri=${encodeURIComponent('wc:abc@2?relay-protocol=irn&symKey=1')}`), null)
  for (const link of [
    'goldfelty://open?x=1',
    'goldfelty://?',
    'goldfelty://#',
    'goldfelty://open#send',
    'goldfelty://send',
    'goldfelty://open/send',
    'goldfelty://wc',
    'goldfelty:open',
    'goldfelty:',
    'goldfelty://user@open',
    'goldfelty://user:pw@open',
    'goldfelty://open:80',
    'goldfelty://open/%2e%2e/',
    'https://goldfelty.com/',
    'https://goldfelty.com/open?ref=x',
    'https://goldfelty.com/open#x',
    'https://goldfelty.com/opens',
    'https://goldfelty.com/open/x',
    'https://goldfelty.com:443/open',
    'https://user@goldfelty.com/open',
    'https://www.goldfelty.com/open'
  ]) {
    assert.equal(parseDeepLink(link), null, link)
  }
})

test('ignores links belonging to somebody else', () => {
  assert.equal(parseDeepLink('https://evil.example/open'), null)
  assert.equal(parseDeepLink('https://goldfelty.com.evil.example/open'), null)
  assert.equal(parseDeepLink('https://evil.example/https://goldfelty.com/open'), null)
  assert.equal(parseDeepLink('http://goldfelty.com/open'), null)
  assert.equal(parseDeepLink('otherapp://open'), null)
  assert.equal(parseDeepLink('file:///open'), null)
  assert.equal(parseDeepLink('javascript:alert(1)'), null)
  assert.equal(parseDeepLink('not a url'), null)
})

test('refuses oversized, padded or non-ASCII input', () => {
  assert.equal(parseDeepLink('goldfelty://' + 'a'.repeat(5000)), null)
  assert.equal(parseDeepLink(' goldfelty://'), null)
  assert.equal(parseDeepLink('goldfelty://\n'), null)
  assert.equal(parseDeepLink('goldfelty://\u0000open'), null)
  assert.equal(parseDeepLink('goldfelty://ореп'), null)
  assert.equal(parseDeepLink('https://goldfelty.com\\open'), null)
  assert.equal(parseDeepLink(''), null)
  assert.equal(parseDeepLink(undefined), null)
  assert.equal(parseDeepLink(42), null)
  assert.equal(parseDeepLink({ toString: () => 'goldfelty://' }), null)
})

test('finds a link among process arguments', () => {
  assert.deepEqual(linkFromArgv(['/usr/bin/goldfelty', '--flag', 'goldfelty://']), OPEN)
  assert.deepEqual(linkFromArgv(['C:\\Goldfelty.exe', '--allow-file-access-from-files', 'goldfelty://open/']), OPEN)
  assert.equal(linkFromArgv(['/usr/bin/goldfelty', '--flag']), null)
  assert.equal(linkFromArgv([]), null)
})

test('only our own scheme counts on argv', () => {
  // https links arrive through the OS's link handling, never as an argument.
  assert.equal(linkFromArgv(['/usr/bin/goldfelty', 'https://goldfelty.com/open']), null)
  assert.equal(linkFromArgv(['/usr/bin/goldfelty', '--url=goldfelty://']), null)
  assert.equal(linkFromArgv(['/usr/bin/goldfelty', 'goldfelty://wc?uri=x']), null)
  assert.equal(linkFromArgv(['/usr/bin/goldfelty', 42, null]), null)
  assert.equal(linkFromArgv('goldfelty://'), null)
})
