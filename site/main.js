// The homepage's download buttons: guess the visitor's computer and point at
// the matching file in the latest release. Without JavaScript, or if GitHub
// can't be reached, the buttons stay on the releases page.
;(function (factory) {
  'use strict'
  var api = factory()
  if (typeof module === 'object' && module && module.exports) module.exports = api
  else if (typeof window !== 'undefined' && typeof document !== 'undefined') api.start(window, document)
})(function () {
  'use strict'

  var REPO = 'gceoale/goldfelty-portfolio-manager'
  var RELEASES_URL = 'https://github.com/' + REPO + '/releases/latest'
  var API_URL = 'https://api.github.com/repos/' + REPO + '/releases/latest'
  // Only files from this repository's releases are ever linked.
  var DOWNLOAD_PREFIX = 'https://github.com/' + REPO + '/releases/download/'

  // Asset names carry the version (see electron-builder.yml), so they're matched by their ending.
  var ASSETS = {
    'mac-arm64': { pattern: /-arm64\.dmg$/, label: 'Download for Mac with Apple silicon' },
    'mac-x64': { pattern: /-x64\.dmg$/, label: 'Download for Mac with Intel' },
    'win-x64': { pattern: /-x64-setup\.exe$/, label: 'Download for Windows' },
    'win-arm64': { pattern: /-arm64-setup\.exe$/, label: 'Download for Windows on ARM' },
    'linux-x64': { pattern: /-x86_64\.AppImage$/, label: 'Download for Linux' },
    'linux-arm64': { pattern: /-arm64\.AppImage$/, label: 'Download for Linux on ARM' }
  }

  /**
   * Which computer this is, from what the browser says about itself.
   * info: { ua, platform, uaPlatform, mobile, touchPoints, arch }
   *   arch is userAgentData's high-entropy "architecture" ("arm", "x86") when the browser gives it.
   * Returns { os: 'mac' | 'win' | 'linux' | null, arch: 'arm64' | 'x64' | null }; null arch means unknown.
   */
  function detect(info) {
    var ua = String(info.ua || '')
    var plat = String(info.uaPlatform || info.platform || '')
    var touch = Number(info.touchPoints) || 0
    // Phones and tablets first: iPhones say "like Mac OS X", Android says "Linux".
    if (info.mobile || /Android|iPhone|iPad|iPod|Mobile|CrOS/i.test(ua)) return { os: null, arch: null }
    var hinted = info.arch === 'arm' ? 'arm64' : info.arch === 'x86' ? 'x64' : null
    if (/Mac|Darwin/i.test(plat) || /Macintosh|Mac OS X/i.test(ua)) {
      // An iPad asking for the desktop site calls itself a Mac, but has a touch screen.
      if (touch > 1) return { os: null, arch: null }
      // Every Mac browser says "Intel" in its user agent, so only a hint can tell.
      return { os: 'mac', arch: hinted }
    }
    var armUa = /\b(arm64|aarch64|armv8)\b/i.test(ua)
    if (/Win/i.test(plat) || /Windows/i.test(ua)) return { os: 'win', arch: hinted || (armUa ? 'arm64' : 'x64') }
    if (/Linux|X11/i.test(plat) || /Linux|X11/i.test(ua)) return { os: 'linux', arch: hinted || (armUa ? 'arm64' : 'x64') }
    return { os: null, arch: null }
  }

  /** The builds to offer, best first. A Mac of unknown kind gets both. */
  function choices(d) {
    if (!d || !d.os) return []
    if (d.os === 'mac') return d.arch ? ['mac-' + d.arch] : ['mac-arm64', 'mac-x64']
    return [d.os + '-' + (d.arch || 'x64')]
  }

  /** The release asset for a build, if the release has it and it comes from this repository. */
  function pickAsset(assets, key) {
    var spec = ASSETS[key]
    if (!spec || !Array.isArray(assets)) return null
    for (var i = 0; i < assets.length; i++) {
      var a = assets[i]
      if (!a || typeof a.name !== 'string' || typeof a.browser_download_url !== 'string') continue
      if (!spec.pattern.test(a.name)) continue
      if (a.browser_download_url.indexOf(DOWNLOAD_PREFIX) !== 0) continue
      return a
    }
    return null
  }

  function megabytes(bytes) {
    var n = Math.round(Number(bytes) / 1048576)
    return n > 0 ? n + ' MB' : ''
  }

  function start(win, doc) {
    var nav = win.navigator || {}
    var uad = nav.userAgentData
    var primaries = doc.querySelectorAll('[data-dl="primary"]')
    var second = doc.querySelector('[data-dl="second"]')
    var note = doc.querySelector('[data-dl-note]')
    var hint = doc.querySelector('[data-dl-hint]')
    var release = null
    var current = []

    function info(arch) {
      return {
        ua: nav.userAgent,
        platform: nav.platform,
        uaPlatform: uad && uad.platform,
        mobile: uad && uad.mobile,
        touchPoints: nav.maxTouchPoints,
        arch: arch
      }
    }

    function render(d) {
      current = choices(d)
      var first = current[0]
      var other = current[1]
      for (var i = 0; i < primaries.length; i++) {
        var a = primaries[i]
        a.textContent = first ? ASSETS[first].label : 'Download Goldfelty'
        var asset = first && release && pickAsset(release.assets, first)
        a.href = asset ? asset.browser_download_url : RELEASES_URL
        if (first) a.setAttribute('data-build', first)
      }
      if (second) {
        var asset2 = other && release && pickAsset(release.assets, other)
        second.hidden = !other
        if (other) {
          second.textContent = ASSETS[other].label
          second.href = asset2 ? asset2.browser_download_url : RELEASES_URL
          second.setAttribute('data-build', other)
        }
      }
      if (hint) hint.hidden = !other
      if (note) {
        if (!d.os) {
          note.textContent = 'Goldfelty runs on Mac, Windows and Linux computers. Open source.'
        } else if (release && first) {
          var picked = pickAsset(release.assets, first)
          var size = picked ? megabytes(picked.size) : ''
          var tag = typeof release.tag_name === 'string' ? release.tag_name.slice(0, 32) : ''
          note.textContent = [tag, size, 'Open source'].filter(Boolean).join(' · ')
        }
      }
    }

    var guess = detect(info(null))
    render(guess)

    // Chromium browsers can say whether the processor is ARM, which tells Apple silicon from Intel.
    if (uad && typeof uad.getHighEntropyValues === 'function') {
      uad.getHighEntropyValues(['architecture']).then(function (v) {
        var better = detect(info(v && v.architecture))
        if (better.os === guess.os && better.arch !== guess.arch) {
          guess = better
          render(guess)
        }
      }, function () {})
    }

    if (typeof win.fetch === 'function' && guess.os) {
      win.fetch(API_URL, { headers: { Accept: 'application/vnd.github+json' } })
        .then(function (r) { return r.ok ? r.json() : null })
        .then(function (rel) {
          if (!rel || !Array.isArray(rel.assets)) return
          release = rel
          render(guess)
        })
        .catch(function () {})
    }

    setUpMacHelp(win, doc)
  }

  // Mac builds aren't signed by Apple yet, so macOS stops them on first launch.
  // Show how to open one, but only once someone actually downloads it.
  function setUpMacHelp(win, doc) {
    var MAC_CMD = 'xattr -dr com.apple.quarantine "/Applications/Goldfelty Portfolio Manager.app"'
    var dialog = null

    function el(tag, cls, text) {
      var node = doc.createElement(tag)
      if (cls) node.className = cls
      if (text) node.textContent = text
      return node
    }

    function buildDialog() {
      var d = el('dialog', 'mac-help')
      d.setAttribute('aria-labelledby', 'mac-help-title')
      var title = el('h2', null, 'Opening Goldfelty on a Mac')
      title.id = 'mac-help-title'
      d.appendChild(title)
      d.appendChild(el('p', 'muted', 'Your download has started. Goldfelty isn’t signed by Apple yet, so macOS will stop it the first time you open it.'))

      var steps = el('ol')
      steps.appendChild(el('li', null, 'Open the .dmg and drag Goldfelty into Applications.'))
      steps.appendChild(el('li', null, 'Open Goldfelty. If macOS says it can’t check the app, go to System Settings, then Privacy & Security, and click Open Anyway.'))
      var last = el('li', null, 'If macOS says the app “is damaged”, open Terminal and run this. It removes the flag macOS adds to downloaded apps, and doesn’t change the app itself.')
      var row = el('div', 'cmd')
      row.appendChild(el('code', null, MAC_CMD))
      var copy = el('button', 'btn small ghost', 'Copy')
      copy.type = 'button'
      copy.addEventListener('click', function () {
        var clip = win.navigator && win.navigator.clipboard
        if (!clip) return
        clip.writeText(MAC_CMD).then(function () {
          copy.textContent = 'Copied'
          win.setTimeout(function () { copy.textContent = 'Copy' }, 1500)
        }, function () {})
      })
      row.appendChild(copy)
      last.appendChild(row)
      steps.appendChild(last)
      d.appendChild(steps)

      var foot = el('div', 'foot')
      var more = el('a', null, 'How to check a download first')
      more.href = '/security/'
      foot.appendChild(more)
      var done = el('button', 'btn small', 'Done')
      done.type = 'button'
      done.addEventListener('click', function () { d.close() })
      foot.appendChild(done)
      d.appendChild(foot)

      // A click on the backdrop lands on the dialog itself.
      d.addEventListener('click', function (e) { if (e.target === d) d.close() })
      doc.body.appendChild(d)
      return d
    }

    doc.addEventListener('click', function (e) {
      var a = e.target && e.target.closest && e.target.closest('a[data-build^="mac-"]')
      if (!a) return
      // Only when the link starts a download; if it opens the releases page instead, the visitor leaves anyway.
      if (!/\/releases\/download\/.+\.dmg$/.test(a.href)) return
      if (typeof win.HTMLDialogElement !== 'function') return
      if (!dialog) dialog = buildDialog()
      if (!dialog.open) dialog.showModal()
    })
  }

  return {
    REPO: REPO,
    RELEASES_URL: RELEASES_URL,
    API_URL: API_URL,
    DOWNLOAD_PREFIX: DOWNLOAD_PREFIX,
    ASSETS: ASSETS,
    detect: detect,
    choices: choices,
    pickAsset: pickAsset,
    start: start
  }
})
