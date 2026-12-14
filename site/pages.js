// goldfelty.com: the small extras on the Download and Networks pages. Both pages
// work without this file; it only adds to them.
(function () {
  'use strict'
  var REPO = 'gceoale/goldfelty-portfolio-manager'

  // ---- networks: filter the table as you type --------------------------------------
  var box = document.querySelector('[data-filter-box]')
  var input = document.querySelector('[data-filter]')
  var table = document.querySelector('[data-filter-table]')
  if (box && input && table) {
    var rows = table.querySelectorAll('tbody tr')
    var count = document.querySelector('[data-filter-count]')
    var empty = document.querySelector('[data-filter-empty]')
    var apply = function () {
      var words = input.value.toLowerCase().split(/\s+/).filter(Boolean)
      var shown = 0
      for (var i = 0; i < rows.length; i++) {
        var text = rows[i].getAttribute('data-search') || ''
        var match = words.every(function (w) { return text.indexOf(w) !== -1 })
        rows[i].hidden = !match
        if (match) shown++
      }
      if (count) count.textContent = words.length ? 'Showing ' + shown + ' of ' + rows.length + ' networks' : rows.length + ' networks'
      if (empty) empty.hidden = shown !== 0
      table.hidden = shown === 0
    }
    input.addEventListener('input', apply)
    box.hidden = false
    apply()
  }

  // ---- download: point the links at the latest release -----------------------------
  var links = document.querySelectorAll('a[data-asset]')
  if (!links.length || !window.fetch) return

  fetch('https://api.github.com/repos/' + REPO + '/releases/latest')
    .then(function (r) { return r.ok ? r.json() : null })
    .then(function (rel) {
      if (!rel || !Array.isArray(rel.assets) || typeof rel.tag_name !== 'string') return
      for (var i = 0; i < links.length; i++) {
        var a = links[i]
        var re
        try { re = new RegExp(a.getAttribute('data-asset')) } catch (e) { continue }
        for (var j = 0; j < rel.assets.length; j++) {
          var asset = rel.assets[j]
          if (!re.test(asset.name) || !/^https:\/\/github\.com\//.test(asset.browser_download_url)) continue
          a.href = asset.browser_download_url
          a.textContent = asset.name
          var size = a.parentNode.querySelector('[data-size]')
          if (size && asset.size) size.textContent = Math.round(asset.size / 1048576) + ' MB'
          break
        }
      }
      var version = rel.tag_name.replace(/^v/, '')
      var shown = document.querySelectorAll('[data-version]')
      for (var k = 0; k < shown.length; k++) shown[k].textContent = version
      var release = document.querySelector('a[data-release]')
      if (release && /^https:\/\/github\.com\//.test(rel.html_url)) release.href = rel.html_url
    })
    .catch(function () {})
})()
