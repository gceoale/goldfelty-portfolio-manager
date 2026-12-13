import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findChromium, isConnectorUrl, openConnector } from '../src/main/connections/hiddenBrowser.ts'
import { BrowserBridge } from '../src/main/connections/browserBridge.ts'

// Only Linux can be checked end to end here: the macOS and Windows paths look
// for browsers installed on disk, which this machine doesn't have.
test('a Chromium default browser on Linux is opened as an app window', async () => {
  const exec = async (file, args) => {
    if (file === 'xdg-settings') return 'brave-browser.desktop\n'
    if (file === 'which' && args[0] === 'brave-browser') return '/usr/bin/brave-browser\n'
    throw new Error('not here')
  }
  assert.deepEqual(await findChromium('linux', exec), { name: 'Brave', exec: '/usr/bin/brave-browser' })
})

test('Firefox, or no way to tell, falls back to an ordinary tab', async () => {
  assert.equal(await findChromium('linux', async () => 'firefox.desktop\n'), null)
  assert.equal(await findChromium('linux', async () => { throw new Error('no xdg-settings') }), null)
  assert.equal(await findChromium('win32', async () => '    ProgId    REG_SZ    FirefoxURL-308046B0AF4A39CB\n'), null)
})

test('a browser that is the default but not installed where expected falls back', async () => {
  const exec = async (file, args) => {
    if (file === 'xdg-settings') return 'google-chrome.desktop'
    if (file === 'which') throw new Error('not found')
    return ''
  }
  assert.equal(await findChromium('linux', exec), null)
})

test('the connector only ever opens the bridge’s own one-time link', async () => {
  const bridge = new BrowserBridge()
  await bridge.start()
  try {
    assert.equal(isConnectorUrl(bridge.issueLink()), true)
  } finally {
    await bridge.stop()
  }
  for (const bad of [
    '--disable-web-security',
    'http://localhost:1234/open?t=abcdefghijklmnop --user-data-dir=/tmp/x',
    'http://evil.example:1234/open?t=abcdefghijklmnop',
    'https://localhost:1234/open?t=abcdefghijklmnop',
    'javascript:alert(1)',
    'http://localhost:1234/open?t=short'
  ]) {
    assert.equal(isConnectorUrl(bad), false, bad)
  }
  // Nothing is launched, and the fallback isn't handed the link either.
  let fellBack = false
  await assert.rejects(openConnector('--flag', null, async () => { fellBack = true }, 'linux'))
  assert.equal(fellBack, false)
})
