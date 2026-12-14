/**
 * Responses, request bodies, tokens and CORS, shared by every route.
 *
 * Errors always look like
 *
 *     { "message": "Plain sentence.", "error": { "code": "snake_case", "message": "Plain sentence." } }
 *
 * The top-level `message` is what the 1.3.0 app and the dashboards read, so it
 * stays; `error.code` is for anything that needs to tell errors apart without
 * matching on wording.
 */

/** The only site that calls the API from a browser: the owner dashboards. */
export const SITE_ORIGIN = 'https://goldfelty.com'

export const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-site',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()'
}

export const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extra }
  })

export const empty = (status = 204, extra = {}) => new Response(null, { status, headers: { ...SECURITY_HEADERS, ...extra } })

const DEFAULT_CODES = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  409: 'conflict',
  413: 'too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
  500: 'server_error',
  501: 'not_implemented',
  503: 'unavailable'
}

/** An error response in the one shape every route uses. */
export function fail(status, message, code = DEFAULT_CODES[status] ?? 'error', extra = {}) {
  return json(status, { message, error: { code, message } }, extra)
}

export const notFound = () => fail(404, 'Not found.')

export const methodNotAllowed = (methods) =>
  fail(405, 'That method isn’t allowed here.', 'method_not_allowed', { allow: methods.join(', ') })

/**
 * Reads a JSON object body, refusing non-JSON, anything over `limit` bytes
 * (declared or actual, read as a stream so a chunked upload can't make the
 * Worker buffer more than that), malformed JSON, and anything that isn't a
 * plain object. Returns [body, null] or [null, errorResponse].
 */
export async function readJson(request, limit) {
  const type = String(request.headers.get('content-type') ?? '').toLowerCase()
  if (!/^application\/json\s*(;|$)/.test(type)) return [null, fail(415, 'Send JSON.')]
  const declared = request.headers.get('content-length')
  if (declared !== null && !(Number(declared) <= limit)) return [null, fail(413, 'Request too large.')]

  let bytes = new Uint8Array(0)
  if (request.body) {
    const reader = request.body.getReader()
    const parts = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel().catch(() => {})
        return [null, fail(413, 'Request too large.')]
      }
      parts.push(value)
    }
    bytes = new Uint8Array(size)
    let at = 0
    for (const p of parts) {
      bytes.set(p, at)
      at += p.byteLength
    }
  }

  let body
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return [null, fail(400, 'Malformed request body.', 'malformed_body')]
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [null, fail(400, 'Malformed request body.', 'malformed_body')]
  return [body, null]
}

export async function sha256hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Compare two strings without an early exit, so timing says nothing. */
export function sameString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function bearer(request) {
  const header = request.headers.get('authorization') ?? ''
  // Any printable characters, so an admin token can be a passphrase with symbols.
  const match = /^Bearer ([\x21-\x7e]{16,256})$/.exec(header)
  return match ? match[1] : null
}

export const clientIp = (request) => request.headers.get('cf-connecting-ip') ?? 'unknown'

// ---- CORS --------------------------------------------------------------------

/**
 * Only the owner dashboards on goldfelty.com call the API from a browser, and
 * only the admin routes. The desktop app makes plain requests from Node and
 * needs no CORS at all, so nothing else gets an allow-origin header.
 */
export function corsPath(pathname) {
  return pathname === '/v1/admin' || pathname.startsWith('/v1/admin/')
}

const CORS_METHODS = 'GET, POST, PUT, DELETE'
const CORS_HEADERS = 'authorization, content-type'

/** Answers an OPTIONS request: a preflight from the site, or nothing. */
export function preflight(request) {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  const method = String(request.headers.get('access-control-request-method') ?? '').toUpperCase()
  if (!origin || !method) return empty(204, { allow: 'GET, POST, PUT, DELETE, OPTIONS' })
  if (origin !== SITE_ORIGIN || !corsPath(url.pathname) || !CORS_METHODS.split(', ').includes(method)) {
    return fail(403, 'Cross-origin requests aren’t allowed here.', 'cors_refused', { vary: 'origin' })
  }
  return empty(204, {
    'access-control-allow-origin': SITE_ORIGIN,
    'access-control-allow-methods': CORS_METHODS,
    'access-control-allow-headers': CORS_HEADERS,
    'access-control-max-age': '600',
    vary: 'origin'
  })
}

/** Adds the allow-origin header to an admin response the site asked for. */
export function withCors(request, response) {
  if (!corsPath(new URL(request.url).pathname)) return response
  response.headers.set('vary', 'origin')
  if (request.headers.get('origin') === SITE_ORIGIN) response.headers.set('access-control-allow-origin', SITE_ORIGIN)
  return response
}
