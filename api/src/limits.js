import { fail, sha256hex, bearer, sameString, clientIp } from './http.js'

/**
 * Rate limits, counted in fixed windows in D1 (the rate_limits table). The
 * subject (an IP, an address or an account id) is stored only as a SHA-256
 * hash. The database's unique indexes remain what actually prevents double
 * claims; this just keeps anyone from hammering the endpoints.
 *
 * Per-IP limits apply before anything else. Per-account limits apply only
 * after the caller has proved they hold the account (a valid signature or
 * token), so nobody can use up someone else's allowance and lock them out.
 */
export const LIMITS = {
  // Per IP.
  register: { max: 10, windowMs: 60 * 60_000 },
  check: { max: 120, windowMs: 60_000 },
  report: { max: 30, windowMs: 60 * 60_000 },
  deletion: { max: 10, windowMs: 60 * 60_000 },
  // Wrong admin tokens. The owner loads the dashboard now and then; anything
  // faster is guessing.
  admin: { max: 10, windowMs: 15 * 60_000 },
  // Admin requests with the right token (searches, CSV export pages).
  adminUse: { max: 300, windowMs: 15 * 60_000 },
  // The social dashboard and its runner make a handful of calls each time.
  social: { max: 300, windowMs: 15 * 60_000 },
  callback: { max: 30, windowMs: 15 * 60_000 },
  // Per account.
  signin: { max: 10, windowMs: 60 * 60_000 },
  reportAccount: { max: 20, windowMs: 60 * 60_000 },
  deletionAccount: { max: 5, windowMs: 60 * 60_000 }
}

function tooMany(kind, now) {
  const { windowMs } = LIMITS[kind]
  const window = Math.floor(now / windowMs)
  const retryAfter = Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000))
  return fail(429, 'Too many requests. Try again later.', 'rate_limited', { 'retry-after': String(retryAfter) })
}

const keyFor = async (kind, subject) => `${kind}:${await sha256hex(String(subject))}`

/** Counts one request against `kind` for `subject`; returns a 429 when over, else null. */
export async function limit(db, kind, subject, now) {
  if (typeof db.hit !== 'function') return null
  const { max, windowMs } = LIMITS[kind]
  const count = await db.hit(await keyFor(kind, subject), Math.floor(now / windowMs))
  return count <= max ? null : tooMany(kind, now)
}

/** The per-IP form, as most routes use it. */
export const rateLimit = (db, request, kind, now) => limit(db, kind, clientIp(request), now)

/** The shortest admin token accepted. Guessing is held back by the admin limit. */
export const MIN_ADMIN_TOKEN = 16

/**
 * Checks the admin token. Returns an error response, or null to go on.
 *
 * Only wrong tokens count towards the `admin` limit (10 per IP per 15
 * minutes), and once an IP is over it even the right token waits. Right
 * tokens count towards `useKind`, if given, so searching and exporting don't
 * eat into the guessing allowance. Storage without `peek` (the tests' plain
 * stand-ins) falls back to counting every request as `admin`.
 */
export async function adminGate(db, request, adminToken, now, { useKind } = {}) {
  const ip = clientIp(request)
  const peeking = typeof db.peek === 'function' && typeof db.hit === 'function'
  if (peeking) {
    const { max, windowMs } = LIMITS.admin
    const failures = await db.peek(await keyFor('admin', ip), Math.floor(now / windowMs))
    if (failures >= max) return tooMany('admin', now)
  } else {
    const limited = await limit(db, 'admin', ip, now)
    if (limited) return limited
  }

  if (typeof adminToken !== 'string' || adminToken.length < MIN_ADMIN_TOKEN) {
    return fail(503, 'Admin access is not set up.', 'admin_not_configured')
  }
  const supplied = bearer(request)
  if (!supplied || !sameString(await sha256hex(supplied), await sha256hex(adminToken))) {
    if (peeking) await limit(db, 'admin', ip, now)
    return fail(401, 'Wrong admin token.', 'unauthorized')
  }
  if (peeking && useKind) {
    const limited = await limit(db, useKind, ip, now)
    if (limited) return limited
  }
  return null
}
