import { recoverAddress, checksumAddress, isValidAddress } from './verify.js'
import {
  SECURITY_HEADERS,
  json,
  empty,
  fail,
  notFound,
  methodNotAllowed,
  readJson,
  sha256hex,
  randomToken,
  sameString,
  bearer,
  preflight,
  withCors
} from './http.js'
import { LIMITS, MIN_ADMIN_TOKEN, limit, rateLimit, adminGate } from './limits.js'
import { handleSocial } from './social.js'

export { SECURITY_HEADERS, json, fail, sha256hex, randomToken, sameString, bearer, LIMITS, MIN_ADMIN_TOKEN, rateLimit }

/**
 * Account registration, independent of where it runs.
 *
 * Storage arrives as a `db` object so this can be tested against a plain Map
 * and deployed against D1 without the logic knowing the difference.
 *
 * Nothing secret is posted here: no passwords, no key material. Whoever is
 * claiming a username proves they control an address by signing a statement.
 * If this service were compromised the worst case is a wrong username, not
 * lost funds.
 *
 * Request bodies: fields this API doesn't know are ignored everywhere, and
 * only the checked fields are ever stored.
 */

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
/** The exact ISO form the app sends; Date.parse alone accepts too much. */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
const SIGNATURE_RE = /^0x[0-9a-fA-F]{130}$/
const ACCOUNT_ID_RE = /^gf_[0-9a-f-]{36}$/
const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/

/** How stale a signed registration or deletion may be, limiting replay of a captured body. */
export const MAX_AGE_MS = 10 * 60_000

/** A registration body is a few hundred bytes. Anything far larger is not one. */
export const MAX_BODY_BYTES = 4096

/** Currencies the app reports totals in. */
const CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD'])

/** Names nobody gets to claim, because they read as official. */
const RESERVED = new Set([
  'admin', 'support', 'goldfelty', 'help', 'root', 'system',
  'security', 'billing', 'api', 'www', 'team', 'official'
])

export function statementFor({ username, email, address, issuedAt }) {
  return [
    'Goldfelty account registration',
    `username: ${username}`,
    `email: ${email}`,
    `address: ${address}`,
    `issued: ${issuedAt}`
  ].join('\n')
}

/** What the account holder signs to delete their account. See README.md. */
export function deletionStatementFor({ account, username, address, issuedAt, nonce }) {
  return [
    'Goldfelty account deletion',
    `account: ${account}`,
    `username: ${username}`,
    `address: ${address}`,
    `issued: ${issuedAt}`,
    `nonce: ${nonce}`,
    '',
    'Signing this deletes the account and everything goldfelty.com stores for it.'
  ].join('\n')
}

function usernameFormatProblem(username) {
  if (typeof username !== 'string' || !username) return 'Missing username.'
  if (username.length < 3 || username.length > 24) return 'Usernames are 3 to 24 characters.'
  // Tested as sent, not lowercased first. The signature covers the exact
  // string the client supplied, so normalising it here would mean verifying
  // something the client never signed.
  if (username !== username.toLowerCase()) return 'Usernames must be lowercase.'
  if (!USERNAME_RE.test(username)) return 'Use lowercase letters, numbers, hyphens and underscores.'
  return null
}

export function usernameProblem(username) {
  const problem = usernameFormatProblem(username)
  if (problem) return problem
  if (RESERVED.has(username)) return 'That username is reserved.'
  return null
}

export function emailProblem(email) {
  if (typeof email !== 'string' || email.length > 254 || !EMAIL_RE.test(email)) return 'Enter a valid email address.'
  // Control characters, and a local part longer than mail allows.
  if (/[\x00-\x1f\x7f]/.test(email) || email.lastIndexOf('@') > 64) return 'Enter a valid email address.'
  return null
}

/** Checks an issuedAt string against `now`. Returns an error response or null. */
function timestampProblem(issuedAt, now, what) {
  if (typeof issuedAt !== 'string' || !ISO_RE.test(issuedAt)) return fail(400, 'issuedAt is not a timestamp.', 'invalid_timestamp')
  const issued = Date.parse(issuedAt)
  if (!Number.isFinite(issued)) return fail(400, 'issuedAt is not a timestamp.', 'invalid_timestamp')
  if (now - issued > MAX_AGE_MS) return fail(400, `This ${what} is too old. Try again.`, 'expired')
  // A minute of slack for clock skew, but not an open door to future-dating.
  if (issued - now > 60_000) return fail(400, 'issuedAt is in the future.', 'invalid_timestamp')
  return null
}

/** Recovers the signer, or returns an error response. */
function signerOf(statement, signature) {
  try {
    return [recoverAddress(statement, signature), null]
  } catch {
    return [null, fail(400, 'The signature could not be read.', 'invalid_signature')]
  }
}

/**
 * A fresh token for the app to report with, replacing any earlier one. Only
 * its hash is stored, so a copy of the database can't be used to report.
 */
async function issueToken(db, accountId) {
  const token = randomToken()
  await db.setToken(accountId, await sha256hex(token))
  return token
}

async function accountFromToken(db, request) {
  const token = bearer(request)
  if (!token) return null
  return db.findByTokenHash(await sha256hex(token))
}

export async function checkUsername(db, raw) {
  if (typeof raw !== 'string' || !raw) return fail(400, 'Missing username.', 'invalid_username')
  if (raw.length > 64) return json(200, { available: false, reason: 'Usernames are 3 to 24 characters.' })
  // Typing is not signing, so a lookup may be forgiving about case.
  const username = raw.toLowerCase()
  const problem = usernameProblem(username)
  if (problem) return json(200, { available: false, reason: problem })
  const taken = await db.findByUsername(username)
  return json(200, { available: !taken })
}

export async function register(db, body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'Malformed request body.', 'malformed_body')

  const problem = usernameProblem(body.username)
  if (problem) return fail(400, problem, 'invalid_username')
  const badEmail = emailProblem(body.email)
  if (badEmail) return fail(400, badEmail, 'invalid_email')
  if (!isValidAddress(body.address)) return fail(400, 'That is not a valid address.', 'invalid_address')
  if (typeof body.signature !== 'string' || !SIGNATURE_RE.test(body.signature)) {
    return fail(400, 'Missing or malformed signature.', 'invalid_signature')
  }
  const stale = timestampProblem(body.issuedAt, now, 'registration')
  if (stale) return stale

  // Already known lowercase, so this is the exact string the client signed.
  const username = body.username
  const address = checksumAddress(body.address)

  const [signer, unreadable] = signerOf(statementFor({ username, email: body.email, address, issuedAt: body.issuedAt }), body.signature)
  if (unreadable) return unreadable
  if (signer !== address) return fail(401, 'That signature does not match the address.', 'signature_mismatch')

  // Counted only once the caller has proved they hold the address, so nobody
  // else can use up this address's sign-ins.
  const limited = await limit(db, 'signin', address, now)
  if (limited) return limited

  // The app re-registers whenever it re-links after being offline, so an
  // address that already has an account gets it back rather than an error.
  const existing = await db.findByAddress(address)
  if (existing) return json(200, { id: existing.id, username: existing.username, token: await issueToken(db, existing.id) })

  if (await db.findByUsername(username)) return fail(409, 'That username is taken.', 'username_taken')

  try {
    const account = await db.insert({ username, email: body.email, address })
    return json(201, { id: account.id, username: account.username, token: await issueToken(db, account.id) })
  } catch (error) {
    // Two people claiming the same name at once: the unique index decides,
    // and the loser is told plainly rather than shown a 500.
    if (String(error?.message ?? '').includes('UNIQUE')) {
      return fail(409, 'That username was just taken.', 'username_taken')
    }
    throw error
  }
}

/**
 * Self-service deletion. The holder signs deletionStatementFor(...) with the
 * account's wallet; the account, its token and any shared total are deleted.
 *
 * Replay: the statement names the account id, so it can never delete a later
 * account at the same address; it expires after MAX_AGE_MS; and its nonce is
 * recorded, so the same signed body can't be sent twice.
 */
export async function deleteAccount(db, body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'Malformed request body.', 'malformed_body')
  if (typeof db.deleteAccount !== 'function' || typeof db.useNonce !== 'function') {
    return fail(501, 'Account deletion isn’t available here.', 'not_implemented')
  }

  if (typeof body.account !== 'string' || !ACCOUNT_ID_RE.test(body.account)) return fail(400, 'Missing or malformed account id.', 'invalid_account')
  const problem = usernameFormatProblem(body.username)
  if (problem) return fail(400, problem, 'invalid_username')
  if (!isValidAddress(body.address)) return fail(400, 'That is not a valid address.', 'invalid_address')
  if (typeof body.nonce !== 'string' || !NONCE_RE.test(body.nonce)) return fail(400, 'Missing or malformed nonce.', 'invalid_nonce')
  if (typeof body.signature !== 'string' || !SIGNATURE_RE.test(body.signature)) {
    return fail(400, 'Missing or malformed signature.', 'invalid_signature')
  }
  const stale = timestampProblem(body.issuedAt, now, 'request')
  if (stale) return stale

  const address = checksumAddress(body.address)
  const statement = deletionStatementFor({ account: body.account, username: body.username, address, issuedAt: body.issuedAt, nonce: body.nonce })
  const [signer, unreadable] = signerOf(statement, body.signature)
  if (unreadable) return unreadable
  if (signer !== address) return fail(401, 'That signature does not match the address.', 'signature_mismatch')

  // Only the address holder gets this far, so saying whether it has an
  // account tells nobody anything new.
  const account = await db.findByAddress(address)
  if (!account) return fail(404, 'There’s no account for that address.', 'account_not_found')
  if (account.id !== body.account || account.username !== body.username) {
    return fail(409, 'That account id and username don’t match the account for this address.', 'account_mismatch')
  }

  const limited = await limit(db, 'deletionAccount', address, now)
  if (limited) return limited

  if (!(await db.useNonce(await sha256hex(`${address}\n${body.nonce}`), now))) {
    return fail(409, 'That deletion request was already used. Sign a new one.', 'replayed')
  }

  await db.deleteAccount(account.id)
  return json(200, { deleted: true })
}

/**
 * A user who chose to share it reports their portfolio total: one number, its
 * currency, and how many wallets it spans. No addresses, no holdings.
 */
export async function report(db, request, body, now = Date.now()) {
  const account = await accountFromToken(db, request)
  if (!account) return fail(401, 'Not signed in.', 'unauthorized')
  const limited = await limit(db, 'reportAccount', account.id, now)
  if (limited) return limited
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'Malformed request body.', 'malformed_body')
  const value = body.value
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e12) return fail(400, 'Bad value.', 'invalid_value')
  if (!CURRENCIES.has(body.currency)) return fail(400, 'Bad currency.', 'invalid_currency')
  if (!Number.isInteger(body.wallets) || body.wallets < 0 || body.wallets > 256) return fail(400, 'Bad wallet count.', 'invalid_wallets')
  await db.upsertReport(account.id, { value, currency: body.currency, wallets: body.wallets, reportedAt: new Date(now).toISOString() })
  return empty(204)
}

/** Stop sharing: the stored total is deleted, not just hidden. */
export async function withdraw(db, request, now = Date.now()) {
  const account = await accountFromToken(db, request)
  if (!account) return fail(401, 'Not signed in.', 'unauthorized')
  const limited = await limit(db, 'reportAccount', account.id, now)
  if (limited) return limited
  await db.deleteReport(account.id)
  return empty(204)
}

/** For the owner's dashboard. Needs the ADMIN_TOKEN secret, which only the owner holds. */
export async function adminStats(db, request, adminToken, now = Date.now()) {
  const denied = await adminGate(db, request, adminToken, now, { useKind: 'adminUse' })
  if (denied) return denied
  return json(200, await db.stats())
}

export const SEARCH = { maxQuery: 100, maxLimit: 1000, defaultLimit: 500, maxOffset: 1_000_000 }

/** Parses the admin search's query string. Returns [params, null] or [null, errorResponse]. */
export function searchParams(url) {
  const q = (url.searchParams.get('q') ?? '').trim()
  if (q.length > SEARCH.maxQuery) return [null, fail(400, `Searches are at most ${SEARCH.maxQuery} characters.`, 'invalid_query')]
  if (/[\x00-\x1f\x7f]/.test(q)) return [null, fail(400, 'That search has characters it can’t contain.', 'invalid_query')]
  const int = (name, fallback, min, max) => {
    const raw = url.searchParams.get(name)
    if (raw === null || raw === '') return fallback
    if (!/^\d{1,7}$/.test(raw)) return NaN
    const n = Number(raw)
    return n >= min && n <= max ? n : NaN
  }
  const limitN = int('limit', SEARCH.defaultLimit, 1, SEARCH.maxLimit)
  const offset = int('offset', 0, 0, SEARCH.maxOffset)
  if (Number.isNaN(limitN)) return [null, fail(400, `limit is 1 to ${SEARCH.maxLimit}.`, 'invalid_query')]
  if (Number.isNaN(offset)) return [null, fail(400, `offset is 0 to ${SEARCH.maxOffset}.`, 'invalid_query')]
  return [{ q: q.toLowerCase(), limit: limitN, offset }, null]
}

/** Admin search over username, email and address, a page at a time. */
export async function adminAccounts(db, request, adminToken, now = Date.now()) {
  const denied = await adminGate(db, request, adminToken, now, { useKind: 'adminUse' })
  if (denied) return denied
  if (typeof db.searchAccounts !== 'function') return fail(501, 'Search isn’t available here.', 'not_implemented')
  const [params, bad] = searchParams(new URL(request.url))
  if (bad) return bad
  const { total, accounts } = await db.searchAccounts(params)
  return json(200, { total, offset: params.offset, limit: params.limit, accounts })
}

async function body(request, handler) {
  const [parsed, bad] = await readJson(request, MAX_BODY_BYTES)
  return bad ?? handler(parsed)
}

/**
 * Every route: method -> handler. A known path with another method gets a
 * 405 naming the allowed ones; an unknown path gets a 404.
 */
function routes(db, request, now, options) {
  const health = { GET: async () => json(200, { ok: true }) }
  return {
    // The app calls everything under /v1, health included, so both must answer.
    // Without /v1/health every app decides the service is down and keeps
    // accounts local-only.
    '/health': health,
    '/v1/health': health,
    '/v1/accounts/username-available': {
      GET: async () =>
        (await rateLimit(db, request, 'check', now)) ?? checkUsername(db, new URL(request.url).searchParams.get('username'))
    },
    '/v1/accounts': {
      POST: async () => (await rateLimit(db, request, 'register', now)) ?? body(request, (b) => register(db, b, now))
    },
    '/v1/accounts/delete': {
      POST: async () => (await rateLimit(db, request, 'deletion', now)) ?? body(request, (b) => deleteAccount(db, b, now))
    },
    '/v1/reports': {
      POST: async () => (await rateLimit(db, request, 'report', now)) ?? body(request, (b) => report(db, request, b, now)),
      DELETE: async () => (await rateLimit(db, request, 'report', now)) ?? withdraw(db, request, now)
    },
    '/v1/admin/stats': { GET: () => adminStats(db, request, options.adminToken, now) },
    '/v1/admin/accounts': { GET: () => adminAccounts(db, request, options.adminToken, now) }
  }
}

async function route(db, request, now, options) {
  if (request.method === 'OPTIONS') return preflight(request)

  const social = await handleSocial(db, request, now, options)
  if (social) return social

  const { pathname } = new URL(request.url)
  const table = routes(db, request, now, options)
  const methods = Object.hasOwn(table, pathname) ? table[pathname] : null
  if (!methods) return notFound()
  const handler = Object.hasOwn(methods, request.method) ? methods[request.method] : null
  if (!handler) return methodNotAllowed([...Object.keys(methods), 'OPTIONS'])
  return handler()
}

export async function handleRequest(db, request, now = Date.now(), options = {}) {
  return withCors(request, await route(db, request, now, options))
}
