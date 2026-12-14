import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import yaml from 'js-yaml'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(root, p), 'utf8')
const config = yaml.load(read('electron-builder.yml'))

test('native modules are not rebuilt', () => {
  assert.equal(config.npmRebuild, false)
})

test('targets, architectures and file names stay what the updater expects', () => {
  // src/main/updater.ts derives asset names from these; changing them breaks updates.
  const targets = (platform) => Object.fromEntries(config[platform].target.map((t) => [t.target, t.arch]))
  assert.deepEqual(targets('mac'), { dmg: ['arm64', 'x64'], zip: ['arm64', 'x64'] })
  assert.deepEqual(targets('win'), { nsis: ['x64', 'arm64'], portable: ['x64', 'arm64'] })
  assert.deepEqual(targets('linux'), {
    AppImage: ['x64', 'arm64'],
    deb: ['x64', 'arm64'],
    rpm: ['x64', 'arm64'],
    'tar.gz': ['x64', 'arm64']
  })
  assert.equal(config.mac.artifactName, '${productName}-${version}-${arch}-mac.${ext}')
  assert.equal(config.dmg.artifactName, '${productName}-${version}-${arch}.${ext}')
  assert.equal(config.nsis.artifactName, '${productName}-${version}-${arch}-setup.${ext}')
  assert.equal(config.portable.artifactName, '${productName}-${version}-${arch}-portable.${ext}')
  assert.equal(config.linux.artifactName, '${name}-${version}-${arch}.${ext}')
  assert.equal(config.appImage.artifactName, '${productName}-${version}-${arch}.${ext}')
  assert.equal(config.deb.artifactName, '${name}_${version}_${arch}.${ext}')
  assert.equal(config.rpm.artifactName, '${name}-${version}.${arch}.${ext}')
})

test('the goldfelty:// protocol is declared', () => {
  assert.ok(config.protocols.some((p) => p.schemes.includes('goldfelty')))
})

test('the DMG window shows the app and an Applications link side by side', () => {
  const { window, iconSize, contents } = config.dmg
  assert.ok(window.width > 0 && window.height > 0)
  assert.equal(contents.length, 2)
  const [app, link] = contents
  // The app entry must not name a type or path: electron-builder fills in the .app.
  assert.equal(app.type, undefined)
  assert.equal(app.path, undefined)
  assert.equal(link.type, 'link')
  assert.equal(link.path, '/Applications')
  assert.equal(app.y, link.y, 'on one row')
  assert.ok(app.x < link.x, 'app on the left')
  for (const { x, y } of contents) {
    // Coordinates are icon centres; the whole icon has to fit in the window.
    assert.ok(x - iconSize / 2 >= 0 && x + iconSize / 2 <= window.width, `x ${x} fits`)
    assert.ok(y - iconSize / 2 >= 0 && y + iconSize / 2 <= window.height, `y ${y} fits`)
  }
  assert.ok(link.x - app.x >= iconSize, 'icons do not overlap')
  // A background, if one is ever added, has to exist.
  if (config.dmg.background) assert.ok(existsSync(join(root, config.dmg.background)))
})

test('the Windows installer is per-user, with no elevation, and keeps user data', () => {
  const nsis = config.nsis
  assert.equal(nsis.oneClick, false)
  assert.equal(nsis.perMachine, false)
  assert.equal(nsis.allowElevation, false)
  assert.equal(nsis.allowToChangeInstallationDirectory, true)
  assert.equal(nsis.deleteAppDataOnUninstall, false)
  assert.equal(nsis.createDesktopShortcut, true)
  assert.equal(nsis.createStartMenuShortcut, true)
  assert.ok(existsSync(join(root, nsis.include)), 'installer include exists')
})

test('the Windows installer include registers goldfelty:// and forces a per-user install', () => {
  const nsh = read(config.nsis.include)
  const macro = (name) => {
    const m = new RegExp(`!macro ${name}\\n([\\s\\S]*?)!macroend`).exec(nsh)
    assert.ok(m, `${name} defined`)
    return m[1]
  }
  const mode = macro('customInstallMode')
  assert.match(mode, /StrCpy \$isForceCurrentInstall "1"/)
  assert.doesNotMatch(mode, /isForceMachineInstall/)

  const install = macro('customInstall')
  assert.match(install, /WriteRegStr SHCTX "Software\\Classes\\goldfelty" "URL Protocol" ""/)
  assert.match(install, /shell\\open\\command" "" '"\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}" "%1"'/)
  // Never HKLM: a per-user install has no right to write there.
  assert.doesNotMatch(nsh, /HKLM/)

  const uninstall = macro('customUnInstall')
  assert.match(uninstall, /\$\{ifNot\} \$\{isUpdated\}[\s\S]*DeleteRegKey SHCTX "Software\\Classes\\goldfelty"/)
  // Nothing in the include deletes user data.
  assert.doesNotMatch(nsh, /\bRMDir\b|\$APPDATA|\bDelete "/)
})

const RULES = 'resources/linux/51-goldfelty-hw.rules'
const rules = read(RULES)
  .split('\n')
  .filter((l) => l.trim() && !l.startsWith('#'))

test('udev rules cover Ledger and both Trezor IDs over USB and hidraw', () => {
  const covers = (vendor, product, kind) =>
    rules.some(
      (r) =>
        (kind === 'hidraw' ? r.includes('KERNEL=="hidraw*"') : /SUBSYSTEMS?=="usb"/.test(r)) &&
        new RegExp(`ATTRS?\\{idVendor\\}=="${vendor}"`).test(r) &&
        (product == null || new RegExp(`ATTRS?\\{idProduct\\}=="${product}"`).test(r))
    )
  for (const kind of ['usb', 'hidraw']) {
    assert.ok(covers('2c97', null, kind), `Ledger ${kind}`)
    assert.ok(covers('1209', '53c1', kind), `Trezor T/Safe ${kind}`)
    assert.ok(covers('534c', '0001', kind), `Trezor One ${kind}`)
  }
  assert.equal(rules.length, 6)
  for (const r of rules) {
    assert.match(r, /MODE="0660"/)
    assert.match(r, /TAG\+="uaccess"/)
    // Nothing broader than the owner and group, and no RUN or PROGRAM hooks.
    assert.doesNotMatch(r, /MODE="0?6[0-7][1-7]"|RUN|PROGRAM/)
  }
  // uaccess is applied by 73-seat-late.rules, so the file has to sort before it.
  assert.ok(Number(/\/(\d+)-[^/]+$/.exec(RULES)[1]) < 73)
})

test('every Linux build ships the rules where the install script looks for them', () => {
  const extra = config.linux.extraResources.find((e) => e.from === RULES)
  assert.ok(extra, 'rules shipped as an extra resource')
  assert.equal(extra.to, 'udev/51-goldfelty-hw.rules')
  const install = read(config.deb.afterInstall)
  assert.ok(install.includes(`'/opt/\${sanitizedProductName}/resources/${extra.to}'`))
})

test('the .deb and .rpm use the same install and remove scripts', () => {
  for (const key of ['afterInstall', 'afterRemove']) {
    assert.equal(config.deb[key], config.rpm[key])
    assert.ok(existsSync(join(root, config.deb[key])), `${config.deb[key]} exists`)
  }
})

// electron-builder substitutes ${name} macros in these scripts and refuses
// unknown ones, so only the names it provides may appear.
const KNOWN_MACROS = new Set(['executable', 'sanitizedProductName', 'productFilename'])
const expand = (script) =>
  script.replace(/\$\{([a-zA-Z]+)\}/g, (_, name) => {
    assert.ok(KNOWN_MACROS.has(name), `unknown macro \${${name}}`)
    return name === 'executable' ? 'goldfelty-portfolio-manager' : 'Goldfelty Portfolio Manager'
  })

test('the package scripts only use macros electron-builder knows, and parse', () => {
  for (const key of ['afterInstall', 'afterRemove']) {
    const script = expand(read(config.deb[key]))
    assert.ok(script.startsWith('#!/bin/bash\n'))
    execFileSync('bash', ['-n'], { input: script })
    assert.match(script, /\nexit 0\n$/, 'never fails the package transaction at the end')
  }
})

test('the install script keeps electron-builder’s steps and adds the udev rules best effort', () => {
  const script = read(config.deb.afterInstall)
  const stock = read('node_modules/app-builder-lib/templates/linux/after-install.tpl')
  assert.ok(script.includes(stock.replace(/^#!\/bin\/bash\n/, '').trim()), 'default steps kept verbatim')
  assert.match(script, /cp -f "\$UDEV_RULES_SOURCE" "\$UDEV_RULES_TARGET"/)
  assert.match(script, /UDEV_RULES_TARGET='\/etc\/udev\/rules\.d\/51-goldfelty-hw\.rules'/)
  assert.match(script, /udevadm control --reload-rules && udevadm trigger[^\n]*\|\| true/)
})

test('the remove script keeps electron-builder’s steps, removes the rules, and leaves upgrades alone', () => {
  const script = read(config.deb.afterRemove)
  const stock = read('node_modules/app-builder-lib/templates/linux/after-remove.tpl')
  assert.ok(script.includes(stock.replace(/^#!\/bin\/bash\n/, '').trim()), 'default steps kept verbatim')
  assert.match(script, /rm -f "\$UDEV_RULES_TARGET"/)
  assert.match(script, /udevadm control --reload-rules[^\n]*\|\| true/)

  // Run only the upgrade guard: these arguments must exit before anything is removed.
  const guard = /\ncase "\$1" in\n[\s\S]*?\nesac\n/.exec(script)[0]
  const runs = (arg) =>
    execFileSync('bash', ['-c', `${guard}\necho removing`, 'after-remove', arg], { encoding: 'utf8' }).trim()
  for (const arg of ['upgrade', 'failed-upgrade', 'abort-upgrade', '1', '2']) assert.equal(runs(arg), '', `skips on ${arg}`)
  for (const arg of ['remove', 'purge', '0', 'abort-install']) assert.equal(runs(arg), 'removing', `removes on ${arg}`)
  assert.ok(script.indexOf(guard) < script.indexOf('update-alternatives'), 'guard comes first')
})
