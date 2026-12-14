// Account search and CSV export for the owner dashboard. No DOM here, so the
// tests can run it as it is (tests/admin-accounts.test.mjs).
var GoldfeltyAdmin = (function () {
  'use strict'

  // A spreadsheet treats a cell starting with one of these as a formula, so
  // account data (which users typed) could run one when the file is opened.
  var FORMULA = /^[=+\-@\t\r]/

  /** One CSV cell: formula-safe, quoted, quotes doubled. Numbers stay numbers. */
  function cell(value) {
    if (value === null || value === undefined) return ''
    if (typeof value === 'number') return isFinite(value) ? String(value) : ''
    var text = String(value)
    if (FORMULA.test(text)) text = "'" + text
    return '"' + text.replace(/"/g, '""') + '"'
  }

  /** Rows of cells to CSV text: CRLF line ends, a BOM so Excel reads UTF-8. */
  function toCsv(rows) {
    return '﻿' + rows.map(function (r) { return r.map(cell).join(',') }).join('\r\n') + '\r\n'
  }

  var HEADERS = ['Username', 'Email', 'Address', 'Joined', 'Wallets', 'Portfolio', 'Currency', 'Reported']

  function accountsCsv(accounts) {
    var shared = function (a) { return a.value !== null && a.value !== undefined }
    return toCsv([HEADERS].concat((accounts || []).map(function (a) {
      var s = shared(a)
      return [
        a.username,
        a.email,
        a.address || '',
        a.createdAt || '',
        s ? Number(a.wallets) : null,
        s ? Number(a.value) : null,
        s ? a.currency : '',
        s ? a.reportedAt || '' : ''
      ]
    })))
  }

  /** The server's search, for demo mode: a substring of username, email or address, any case. */
  function matches(account, query) {
    var q = String(query || '').trim().toLowerCase()
    if (!q) return true
    return [account.username, account.email, account.address].some(function (v) {
      return String(v || '').toLowerCase().indexOf(q) !== -1
    })
  }

  /** 0x1234…abcd, for the table; the full address goes in the title and the CSV. */
  function shortAddress(address) {
    var a = String(address || '')
    return a.length > 14 ? a.slice(0, 6) + '…' + a.slice(-4) : a
  }

  function csvName(query, now) {
    var day = new Date(now).toISOString().slice(0, 10)
    var q = String(query || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
    return 'goldfelty-accounts-' + day + (q ? '-' + q : '') + '.csv'
  }

  return { cell: cell, toCsv: toCsv, accountsCsv: accountsCsv, matches: matches, shortAddress: shortAddress, csvName: csvName, HEADERS: HEADERS }
})()
