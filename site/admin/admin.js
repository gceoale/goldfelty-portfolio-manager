// Owner dashboard. Everything is rendered with textContent: account data is
// user-supplied, and this page holds an admin token.
(function () {
  'use strict'
  var API = 'https://api.goldfelty.com/v1/admin'
  var lib = window.GoldfeltyAdmin
  var REPO = 'gceoale/goldfelty-portfolio-manager'
  var KEY = 'goldfelty-admin-token'
  var $ = function (id) { return document.getElementById(id) }

  function stored() {
    try { return sessionStorage.getItem(KEY) || '' } catch (e) { return '' }
  }
  function store(token) {
    try { token ? sessionStorage.setItem(KEY, token) : sessionStorage.removeItem(KEY) } catch (e) {}
  }

  function money(value, currency) {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency, maximumFractionDigits: 0 }).format(value)
    } catch (e) {
      return Math.round(value) + ' ' + currency
    }
  }
  function date(iso) {
    return iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''
  }
  function row(cells) {
    var tr = document.createElement('tr')
    cells.forEach(function (c) {
      var td = document.createElement('td')
      td.textContent = c.text == null ? '' : String(c.text)
      if (c.num) td.className = 'num'
      if (c.className) td.className = c.className
      if (c.title) td.title = c.title
      tr.appendChild(td)
    })
    return tr
  }
  function fill(tableId, rows) {
    var body = $(tableId).querySelector('tbody')
    body.textContent = ''
    rows.forEach(function (r) { body.appendChild(r) })
  }

  // The token that last worked, kept in memory for searches and exports.
  var token = ''
  // The accounts the stats call returned, shown when no search is active.
  var allAccounts = []
  var demoAccounts = null

  function request(path, withToken) {
    return fetch(API + path, { headers: { authorization: 'Bearer ' + withToken }, cache: 'no-store', referrerPolicy: 'no-referrer' })
      .then(function (r) {
        if (r.status === 401) throw new Error('That token isn’t right.')
        if (r.status === 503) throw new Error('Admin access isn’t set up on the API yet (no ADMIN_TOKEN).')
        if (r.status === 429) throw new Error('Too many tries. Wait a minute.')
        if (!r.ok) {
          return r.json().catch(function () { return {} }).then(function (j) {
            throw new Error((j && typeof j.message === 'string' && j.message) || 'The API answered ' + r.status + '.')
          })
        }
        return r.json()
      })
  }

  function load(candidate) {
    $('status').textContent = 'Loading…'
    request('/stats', candidate)
      .then(function (s) {
        token = candidate
        store(candidate)
        $('status').textContent = 'Updated ' + new Date().toLocaleTimeString()
        render(s)
      })
      .catch(function (e) {
        $('status').textContent = e.message || 'Couldn’t reach api.goldfelty.com.'
      })
  }

  function render(s) {
    $('stats').hidden = false
    $('totals-section').hidden = false
    $('people-section').hidden = false
    $('users').textContent = Number(s.users || 0).toLocaleString()
    $('week').textContent = Number(s.newThisWeek || 0).toLocaleString()
    $('sharing').textContent = Number(s.sharing || 0).toLocaleString()
    fill('totals', (s.totals || []).map(function (t) {
      var users = Number(t.users) || 0
      var total = Number(t.total) || 0
      return row([{ text: t.currency }, { text: users.toLocaleString(), num: true }, { text: money(total, t.currency), num: true }, { text: users ? money(total / users, t.currency) : '', num: true }])
    }))
    allAccounts = s.accounts || []
    $('query').value = ''
    $('search-status').textContent = ''
    showPeople(allAccounts)
  }

  function showPeople(accounts) {
    fill('people', accounts.map(function (a) {
      var shared = a.value !== null && a.value !== undefined
      return row([
        { text: a.username },
        { text: a.email },
        { text: lib.shortAddress(a.address), title: a.address || '', className: 'address' },
        { text: date(a.createdAt) },
        { text: shared ? a.wallets : '', num: true },
        { text: shared ? money(Number(a.value), a.currency) : 'Not shared', num: true },
        { text: shared ? date(a.reportedAt) : '' }
      ])
    }))
  }

  // ---- search and export ----

  var SEARCH_PAGE = 500
  var EXPORT_PAGE = 1000
  // 100,000 rows. Past that, search to narrow it down first.
  var EXPORT_PAGES = 100

  function search(q) {
    if (!q) {
      $('search-status').textContent = ''
      showPeople(demoAccounts || allAccounts)
      return
    }
    if (demoAccounts) {
      var found = demoAccounts.filter(function (a) { return lib.matches(a, q) })
      showPeople(found)
      $('search-status').textContent = matchesText(found.length, found.length)
      return
    }
    $('search-status').textContent = 'Searching…'
    request('/accounts?q=' + encodeURIComponent(q) + '&limit=' + SEARCH_PAGE, token)
      .then(function (r) {
        showPeople(r.accounts || [])
        $('search-status').textContent = matchesText(Number(r.total) || 0, (r.accounts || []).length)
      })
      .catch(function (e) { $('search-status').textContent = e.message || 'Couldn’t reach api.goldfelty.com.' })
  }

  function matchesText(total, shown) {
    if (!total) return 'No accounts match.'
    var text = total.toLocaleString() + (total === 1 ? ' account matches.' : ' accounts match.')
    return shown < total ? text + ' Showing the first ' + shown.toLocaleString() + '.' : text
  }

  /** Every matching account, a page at a time, up to the export cap. */
  function fetchAll(q, pages, done) {
    var out = []
    function next(offset) {
      request('/accounts?q=' + encodeURIComponent(q) + '&limit=' + EXPORT_PAGE + '&offset=' + offset, token)
        .then(function (r) {
          var got = r.accounts || []
          out = out.concat(got)
          var total = Number(r.total) || 0
          $('search-status').textContent = 'Exporting… ' + out.length.toLocaleString() + ' of ' + total.toLocaleString()
          if (got.length && out.length < total && pages > 1) {
            pages--
            next(offset + got.length)
          } else {
            done(null, out, total)
          }
        })
        .catch(function (e) { done(e) })
    }
    next(0)
  }

  function download(accounts, q) {
    var blob = new Blob([lib.accountsCsv(accounts)], { type: 'text/csv;charset=utf-8' })
    var url = URL.createObjectURL(blob)
    var a = document.createElement('a')
    a.href = url
    a.download = lib.csvName(q, Date.now())
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(function () { URL.revokeObjectURL(url) }, 10000)
  }

  function exportCsv() {
    var q = $('query').value.trim()
    if (demoAccounts) {
      var list = demoAccounts.filter(function (a) { return lib.matches(a, q) })
      download(list, q)
      $('search-status').textContent = 'Exported ' + list.length.toLocaleString() + ' accounts.'
      return
    }
    if (!token) return
    $('export').disabled = true
    fetchAll(q, EXPORT_PAGES, function (err, accounts, total) {
      $('export').disabled = false
      if (err) {
        $('search-status').textContent = err.message || 'Couldn’t reach api.goldfelty.com.'
        return
      }
      download(accounts, q)
      $('search-status').textContent = accounts.length < total
        ? 'Exported the first ' + accounts.length.toLocaleString() + ' of ' + total.toLocaleString() + ' accounts. Search to narrow it down.'
        : 'Exported ' + accounts.length.toLocaleString() + (accounts.length === 1 ? ' account.' : ' accounts.')
    })
  }

  $('search').addEventListener('submit', function (e) {
    e.preventDefault()
    search($('query').value.trim())
  })
  $('clear-search').addEventListener('click', function () {
    $('query').value = ''
    search('')
  })
  $('export').addEventListener('click', exportCsv)

  function downloads() {
    fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=100')
      .then(function (r) { return r.json() })
      .then(function (releases) {
        if (!Array.isArray(releases)) return
        var n = 0
        releases.forEach(function (rel) {
          (rel.assets || []).forEach(function (a) {
            if (!/\.(txt|yml|blockmap)$/.test(a.name)) n += Number(a.download_count) || 0
          })
        })
        $('downloads').textContent = n.toLocaleString()
      })
      .catch(function () {})
  }

  // Demo mode (/admin/?demo): made-up numbers for screenshots and for checking
  // how the page looks at scale. Nothing is fetched and no token is needed.
  // The same data comes out every time (seeded random numbers).
  var DEMO = { users: 3246523, downloads: 5048723, newThisWeek: 41870, sharing: 1298609, shown: 500, max: 57000000, min: 3 }

  function demoStats() {
    var seed = 20261027
    function rand() {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 4294967296
    }
    function pick(list) { return list[Math.floor(rand() * list.length)] }
    var first = ['James', 'Emma', 'Michael', 'Olivia', 'Daniel', 'Sophia', 'David', 'Ava', 'Chris', 'Mia', 'Ryan', 'Isabella', 'Matthew', 'Chloe', 'Andrew', 'Grace', 'Josh', 'Hannah', 'Kevin', 'Lily',
      'Brandon', 'Natalie', 'Tyler', 'Zoe', 'Jason', 'Megan', 'Eric', 'Rachel', 'Aaron', 'Lauren', 'Marcus', 'Jasmine', 'Luis', 'Sofia', 'Carlos', 'Elena', 'Wei', 'Mei', 'Arjun', 'Priya',
      'Omar', 'Layla', 'Kenji', 'Yuki', 'Liam', 'Aisha', 'Noah', 'Fatima', 'Ethan', 'Nadia', 'Lucas', 'Amara', 'Mateo', 'Hana', 'Jin', 'Ana', 'Sean', 'Erin', 'Dmitri', 'Katya']
    var last = ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee',
      'Thompson', 'White', 'Harris', 'Clark', 'Lewis', 'Robinson', 'Walker', 'Young', 'Allen', 'King', 'Wright', 'Scott', 'Nguyen', 'Hill', 'Flores', 'Green', 'Adams', 'Nelson', 'Baker', 'Hall',
      'Rivera', 'Campbell', 'Mitchell', 'Carter', 'Roberts', 'Patel', 'Kim', 'Chen', 'Wong', 'Singh', 'Khan', 'Ali', 'Tanaka', 'Sato', 'Park', 'Murphy', 'Kelly', 'Novak', 'Petrov', 'Rossi']
    var domains = ['gmail.com', 'gmail.com', 'gmail.com', 'gmail.com', 'gmail.com', 'outlook.com', 'outlook.com', 'hotmail.com', 'hotmail.com']
    var taken = {}
    function person() {
      var f = pick(first), l = pick(last)
      var fl = f.toLowerCase(), ll = l.toLowerCase()
      var year = String(1965 + Math.floor(rand() * 40))
      var num = String(10 + Math.floor(rand() * 9990))
      // Same rules as real usernames: lowercase letters, numbers, - and _.
      var username = pick([fl + '_' + ll, fl + '-' + ll, fl + ll, fl + ll.charAt(0), fl.charAt(0) + ll + year.slice(2), fl + '_' + ll + year.slice(2), fl + ll.charAt(0) + num.slice(-2)])
      var local = pick([fl + '.' + ll + num, fl + ll + year, fl.charAt(0) + ll + num, fl + '.' + ll + year.slice(2), ll + '.' + fl + num, fl + '_' + ll + num])
      var email = local + '@' + pick(domains)
      if (taken[email]) return person()
      taken[email] = true
      return { username: username, email: email }
    }
    var day = 86400000
    var now = Date.now()
    var accounts = []
    var sum = 0
    for (var i = 0; i < DEMO.shown; i++) {
      // Spread from $57M at the top down to $3 at the bottom, denser near the
      // small end, the way real balances tend to be.
      var t = i / (DEMO.shown - 1)
      var value = i === 0 ? DEMO.max : i === DEMO.shown - 1 ? DEMO.min
        : DEMO.min * Math.pow(DEMO.max / DEMO.min, Math.pow(1 - t, 2) * (0.97 + rand() * 0.06))
      if (i > 0 && i < DEMO.shown - 1) value = Math.min(DEMO.max - 1, Math.max(DEMO.min + 1, Math.round(value)))
      sum += value
      var who = person()
      var hex = ''
      for (var h = 0; h < 40; h++) hex += '0123456789abcdef'.charAt(Math.floor(rand() * 16))
      accounts.push({
        username: who.username,
        email: who.email,
        address: '0x' + hex,
        createdAt: new Date(now - Math.floor(rand() * 730) * day).toISOString(),
        wallets: 1 + Math.floor(rand() * 9),
        value: value,
        currency: 'USD',
        reportedAt: new Date(now - Math.floor(rand() * 5) * day).toISOString()
      })
    }
    accounts.sort(function (a, b) { return b.value - a.value })
    return {
      users: DEMO.users,
      newThisWeek: DEMO.newThisWeek,
      sharing: DEMO.sharing,
      totals: [{ currency: 'USD', users: DEMO.sharing, total: (sum / DEMO.shown) * DEMO.sharing }],
      accounts: accounts
    }
  }

  var demo = /[?&]demo(=|&|$)/.test(location.search)
  if (demo) {
    $('status').textContent = ''
    $('downloads').textContent = DEMO.downloads.toLocaleString()
    var demoData = demoStats()
    render(demoData)
    demoAccounts = demoData.accounts
    return
  }

  // Over plain HTTP anyone on the network path could read the token or change
  // this page, so it is only ever typed in over HTTPS.
  var secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1'
  if (!secure) {
    $('token').disabled = true
    $('status').textContent = 'This page isn’t on HTTPS, so it won’t take your token. Open https://' + location.host + '/admin/ instead. If that doesn’t load, turn on “Enforce HTTPS” in the repository’s Pages settings.'
  }

  $('signin').addEventListener('submit', function (e) {
    e.preventDefault()
    var token = $('token').value.trim()
    $('token').value = ''
    if (token && secure) load(token)
  })
  $('forget').addEventListener('click', function () {
    store('')
    token = ''
    allAccounts = []
    fill('people', [])
    $('status').textContent = 'Token forgotten.'
    $('stats').hidden = true
    $('totals-section').hidden = true
    $('people-section').hidden = true
  })

  downloads()
  var existing = secure ? stored() : ''
  if (existing) load(existing)
})()
