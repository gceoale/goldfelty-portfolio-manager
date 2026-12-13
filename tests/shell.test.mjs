import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { placeWindow, parseWindowState, backgroundFor, DEFAULT_SIZE, MIN_SIZE } from '../src/main/windowState.ts'
import { isAppUrl, externalUrl } from '../src/main/navigation.ts'
import { menuTemplate, HELP_LINKS, MENU_PAGES } from '../src/main/menu.ts'
import { Prefs } from '../src/main/prefs.ts'

const laptop = { x: 0, y: 25, width: 1440, height: 875 }
const rightMonitor = { x: 1440, y: 0, width: 2560, height: 1440 }

// ---- window placement ----------------------------------------------------

test('a first launch opens centred at the default size', () => {
  const p = placeWindow(null, [laptop])
  assert.deepEqual(p.bounds, { ...DEFAULT_SIZE })
  assert.equal(p.maximized, false)
  assert.equal(p.minWidth, MIN_SIZE.width)
  assert.equal(p.minHeight, MIN_SIZE.height)
})

test('reopens where it was on the same screen', () => {
  const saved = { bounds: { x: 100, y: 60, width: 1100, height: 700 }, maximized: false }
  assert.deepEqual(placeWindow(saved, [laptop]).bounds, saved.bounds)
})

test('reopens on a second monitor that is still there', () => {
  const saved = { bounds: { x: 2000, y: 200, width: 1600, height: 1000 }, maximized: true }
  const p = placeWindow(saved, [laptop, rightMonitor])
  assert.deepEqual(p.bounds, saved.bounds)
  assert.equal(p.maximized, true)
})

test('a window left on a monitor that has gone comes back to the primary, centred', () => {
  const saved = { bounds: { x: 2000, y: 200, width: 1600, height: 1000 }, maximized: true }
  const p = placeWindow(saved, [laptop])
  assert.equal(p.bounds.x, undefined)
  assert.equal(p.bounds.y, undefined)
  assert.ok(p.bounds.width <= laptop.width && p.bounds.height <= laptop.height)
  // Still maximised, as the user left it.
  assert.equal(p.maximized, true)
})

test('a window hanging off the edge is pulled fully on screen', () => {
  const saved = { bounds: { x: 1300, y: -100, width: 1000, height: 700 }, maximized: false }
  const p = placeWindow(saved, [laptop])
  assert.equal(p.bounds.x, laptop.width - 1000)
  assert.equal(p.bounds.y, laptop.y)
  assert.equal(p.bounds.width, 1000)
})

test('a sliver left on screen does not count as on screen', () => {
  const saved = { bounds: { x: 1430, y: 100, width: 1000, height: 700 }, maximized: false }
  const p = placeWindow(saved, [laptop])
  assert.equal(p.bounds.x, undefined)
})

test('a window bigger than its screen is shrunk to fit; too small is grown to the minimum', () => {
  const big = placeWindow({ bounds: { x: 0, y: 25, width: 3000, height: 2000 }, maximized: false }, [laptop])
  assert.deepEqual(big.bounds, { x: 0, y: 25, width: laptop.width, height: laptop.height })
  const small = placeWindow({ bounds: { x: 10, y: 30, width: 200, height: 100 }, maximized: false }, [laptop])
  assert.equal(small.bounds.width, MIN_SIZE.width)
  assert.equal(small.bounds.height, MIN_SIZE.height)
})

test('the minimum size never exceeds a small screen', () => {
  const netbook = { x: 0, y: 0, width: 1024, height: 568 }
  const p = placeWindow(null, [netbook])
  assert.equal(p.minHeight, 568)
  assert.ok(p.bounds.width <= 1024 && p.bounds.height <= 568)
})

test('picks the screen holding most of the window', () => {
  const saved = { bounds: { x: 1000, y: 100, width: 1200, height: 800 }, maximized: false }
  const p = placeWindow(saved, [laptop, rightMonitor])
  // 760px on the monitor beats 440px on the laptop.
  assert.ok(p.bounds.x >= rightMonitor.x)
})

test('copes with no displays reported', () => {
  const p = placeWindow(null, [])
  assert.ok(p.bounds.width > 0 && p.bounds.height > 0)
})

test('damaged saved state is ignored', () => {
  assert.equal(parseWindowState(null), null)
  assert.equal(parseWindowState('x'), null)
  assert.equal(parseWindowState({ bounds: { x: 0, y: 0, width: 0, height: 10 } }), null)
  assert.equal(parseWindowState({ bounds: { x: 0, y: 0, width: 1e9, height: 10 } }), null)
  assert.equal(parseWindowState({ bounds: { x: 0.5, y: 0, width: 100, height: 100 } }), null)
  assert.equal(parseWindowState({ bounds: { x: '0', y: 0, width: 100, height: 100 } }), null)
  assert.equal(parseWindowState({ bounds: { x: NaN, y: 0, width: 100, height: 100 } }), null)
  assert.deepEqual(parseWindowState({ bounds: { x: -5, y: 0, width: 100, height: 100 }, maximized: 'yes' }), {
    bounds: { x: -5, y: 0, width: 100, height: 100 },
    maximized: false
  })
})

test('the window background matches the page in both themes', () => {
  const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8')
  const bgs = [...css.matchAll(/--bg:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1].toLowerCase())
  assert.ok(bgs.includes(backgroundFor(false)))
  assert.ok(bgs.includes(backgroundFor(true)))
  assert.notEqual(backgroundFor(true), backgroundFor(false))
})

test('prefs remember the window across restarts and survive junk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gf-shell-'))
  try {
    const prefs = new Prefs(dir)
    assert.equal(prefs.windowState, null)
    prefs.setWindowState({ bounds: { x: 10, y: 20, width: 1100, height: 700 }, maximized: true })
    assert.deepEqual(new Prefs(dir).windowState, { bounds: { x: 10, y: 20, width: 1100, height: 700 }, maximized: true })
    // Kept in its own file: prefs.json is untouched.
    assert.equal(existsSync(join(dir, 'prefs.json')), false)
    assert.equal(new Prefs(dir).theme, 'system')

    prefs.setWindowState({ bounds: { x: 'no' }, maximized: false })
    assert.equal(new Prefs(dir).windowState.bounds.width, 1100)

    const file = join(dir, 'window.json')
    writeFileSync(file, JSON.stringify({ bounds: { x: 0, y: 0, width: -1, height: 5 } }))
    assert.equal(new Prefs(dir).windowState, null)
    writeFileSync(file, '{not json')
    const reloaded = new Prefs(dir)
    assert.equal(reloaded.windowState, null)
    assert.equal(reloaded.autoUpdate, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---- navigation ------------------------------------------------------------

test('only the renderer itself may load in the window', () => {
  const file = 'file:///Applications/Goldfelty.app/Contents/Resources/app.asar/out/renderer/index.html'
  assert.equal(isAppUrl(file, file), true)
  assert.equal(isAppUrl(`${file}#/settings`, file), true)
  assert.equal(isAppUrl('file:///etc/passwd', file), false)
  assert.equal(isAppUrl(`${file}.evil.html`, file), false)
  assert.equal(isAppUrl('https://goldfelty.com/', file), false)
  assert.equal(isAppUrl('not a url', file), false)

  const dev = 'http://localhost:5173'
  assert.equal(isAppUrl('http://localhost:5173/src/main.tsx', dev), true)
  assert.equal(isAppUrl('http://localhost:51730/', dev), false)
  assert.equal(isAppUrl('http://localhost:5173.evil.example/', dev), false)
  assert.equal(isAppUrl('http://user@localhost:5173/', dev), false)
})

test('only plain https pages go to the browser', () => {
  assert.equal(externalUrl('https://goldfelty.com/help/'), 'https://goldfelty.com/help/')
  assert.equal(externalUrl('http://goldfelty.com/'), null)
  assert.equal(externalUrl('file:///etc/passwd'), null)
  assert.equal(externalUrl('javascript:alert(1)'), null)
  assert.equal(externalUrl('smb://host/share'), null)
  assert.equal(externalUrl('https://user:pw@goldfelty.com/'), null)
  assert.equal(externalUrl('https://' + 'a'.repeat(3000) + '.com/'), null)
  assert.equal(externalUrl('nope'), null)
})

// ---- menu --------------------------------------------------------------------

function flatten(items) {
  const out = []
  for (const item of items) {
    out.push(item)
    if (Array.isArray(item.submenu)) out.push(...flatten(item.submenu))
  }
  return out
}

function build(opts) {
  const calls = []
  const template = menuTemplate(
    { isMac: false, isDev: false, appName: 'Goldfelty Portfolio Manager', ...opts },
    {
      lock: () => calls.push(['lock']),
      shortcut: (key) => calls.push(['shortcut', key]),
      openUrl: (url) => calls.push(['openUrl', url])
    }
  )
  return { template, items: flatten(template), calls }
}

const roles = (items) => items.map((i) => i.role).filter(Boolean)
const byId = (items, id) => items.find((i) => i.id === id)

test('macOS gets the app menu with About, Settings…, Hide and Quit', () => {
  const { template } = build({ isMac: true })
  assert.equal(template[0].label, 'Goldfelty Portfolio Manager')
  const appItems = template[0].submenu
  for (const role of ['about', 'hide', 'hideOthers', 'unhide', 'quit', 'services']) assert.ok(roles(appItems).includes(role), role)
  const settings = byId(appItems, 'settings')
  assert.equal(settings.label, 'Settings…')
  assert.equal(settings.accelerator, 'CmdOrCtrl+,')
  assert.deepEqual(
    template.map((t) => t.label ?? t.role),
    ['Goldfelty Portfolio Manager', 'File', 'Edit', 'View', 'windowMenu', 'help']
  )
})

test('Windows and Linux get Settings, Lock and Exit under File, About under Help', () => {
  const { template, items } = build({ isMac: false })
  assert.equal(template[0].label, 'File')
  const fileItems = template[0].submenu
  assert.ok(byId(fileItems, 'settings'))
  assert.ok(byId(fileItems, 'lock'))
  assert.ok(roles(fileItems).includes('quit'))
  assert.ok(roles(template.at(-1).submenu).includes('about'))
  assert.equal(roles(items).filter((r) => r === 'about').length, 1)
})

test('Edit has everything text fields need', () => {
  for (const isMac of [true, false]) {
    const { template } = build({ isMac })
    const edit = template.find((t) => t.label === 'Edit')
    for (const role of ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']) assert.ok(roles(edit.submenu).includes(role), role)
  }
})

test('reload and developer tools only in development', () => {
  for (const isMac of [true, false]) {
    const prod = roles(build({ isMac, isDev: false }).items)
    for (const role of ['reload', 'forceReload', 'toggleDevTools']) assert.equal(prod.includes(role), false, role)
    for (const role of ['zoomIn', 'zoomOut', 'resetZoom', 'togglefullscreen']) assert.ok(prod.includes(role), role)
    const dev = roles(build({ isMac, isDev: true }).items)
    for (const role of ['reload', 'toggleDevTools']) assert.ok(dev.includes(role), role)
  }
})

test('page items press the shortcuts the page already handles', () => {
  const { items, calls } = build({ isMac: true })
  const settings = byId(items, 'settings')
  assert.equal(settings.registerAccelerator, false)
  settings.click()
  for (const p of MENU_PAGES) {
    const item = byId(items, p.id)
    assert.equal(item.accelerator, `CmdOrCtrl+${p.key}`)
    assert.equal(item.registerAccelerator, false)
    item.click()
  }
  byId(items, 'lock').click()
  byId(items, 'command-palette').click()
  assert.equal(byId(items, 'command-palette').accelerator, 'CmdOrCtrl+K')
  assert.deepEqual(calls, [['shortcut', ','], ...MENU_PAGES.map((p) => ['shortcut', p.key]), ['lock'], ['shortcut', 'k']])
})

test('the sidebar order the menu mirrors has not changed', () => {
  const sidebar = readFileSync(new URL('../src/renderer/src/components/Sidebar.tsx', import.meta.url), 'utf8')
  const order = [...sidebar.matchAll(/label: '(\w+)'.*?key: '(\d)'/g)].map((m) => [m[1], m[2]])
  assert.deepEqual(
    order,
    MENU_PAGES.map((p) => [p.label, p.key])
  )
})

test('Help links go only to goldfelty.com and the project on GitHub', () => {
  const { items, calls } = build({ isMac: false })
  for (const id of ['help', 'release-notes', 'report-problem', 'security']) byId(items, id).click()
  assert.deepEqual(
    calls.map((c) => c[1]),
    [HELP_LINKS.help, HELP_LINKS.releaseNotes, HELP_LINKS.reportProblem, HELP_LINKS.security]
  )
  assert.equal(HELP_LINKS.help, 'https://goldfelty.com/help/')
  for (const url of Object.values(HELP_LINKS)) {
    assert.ok(
      url.startsWith('https://goldfelty.com/') || url.startsWith('https://github.com/gceoale/goldfelty-portfolio-manager/'),
      url
    )
    assert.equal(externalUrl(url), url)
  }
})
