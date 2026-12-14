# Goldfelty API

Accounts for goldfelty.com, on Cloudflare Workers with D1, served at
`https://api.goldfelty.com`.

The desktop app uses it to claim a username, and, only for users who turn it
on, to share a portfolio total. The owner dashboard at goldfelty.com/admin
reads from it.

## Putting it live

The `Deploy account API` workflow does everything: runs the tests, creates the
`goldfelty-accounts` database if it doesn't exist, applies `schema.sql`,
deploys the Worker to `api.goldfelty.com`, sets the admin token, and checks
`/health` answers. It runs on every push to `main` that touches `api/`, and
from the Actions tab at any time.

It needs these repository secrets (Settings > Secrets and variables > Actions):

| Secret | Value |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | On the Cloudflare dashboard, in the right-hand column of any zone's Overview, or under Workers & Pages. |
| `CLOUDFLARE_API_TOKEN` | A token from My Profile > API Tokens. Start from the **Edit Cloudflare Workers** template, then add **Account > D1 > Edit** and **Zone > DNS > Edit**, and limit Zone Resources to goldfelty.com. |
| `GOLDFELTY_ADMIN_TOKEN` | At least 16 characters, for the owner dashboard. Wrong guesses are limited to 10 every 15 minutes. Optional; without it the dashboard stays off. |

The goldfelty.com zone must be on Cloudflare, and there must be **no existing
DNS record named `api`**: Cloudflare creates it when the Worker claims the
custom domain. If a run fails with a permissions error, the log names the
missing one.

Until the secrets exist the workflow passes but deploys nothing, and the app
keeps new accounts on the user's computer, offering to link them later.

## Endpoints

    GET    /health
    GET    /v1/health
    GET    /v1/accounts/username-available?username=alice
    POST   /v1/accounts               register, proved by a wallet signature
    POST   /v1/accounts/delete        delete the account, proved by a wallet signature
    POST   /v1/reports                share a portfolio total (Bearer: account token)
    DELETE /v1/reports                stop sharing and delete it (Bearer: account token)
    GET    /v1/admin/stats            owner dashboard (Bearer: ADMIN_TOKEN)
    GET    /v1/admin/accounts         owner search, ?q=&limit=&offset= (Bearer: ADMIN_TOKEN)
    *      /v1/admin/social/...       social autopilot (Bearer: ADMIN_TOKEN), see src/social.js

An unknown path is a 404; a known path with another method is a 405 with an
`Allow` header.

### Registering

`POST /v1/accounts` takes `username`, `email`, `address`, `issuedAt` and
`signature`. The signature is `personal_sign` over exactly:

    Goldfelty account registration
    username: <username>
    email: <email>
    address: <address>
    issued: <issuedAt>

It returns the account id, the username, and a reporting token. Only the
token's SHA-256 is stored, and registering again from the same address issues
a fresh one. Registrations older than ten minutes are refused, usernames must
arrive lowercase (the signature covers the exact string), and an address that
already has an account gets it back rather than an error.

`<address>` in the statement is always the EIP-55 checksummed form. The
address field may be sent checksummed or all one case; a mixed-case address
with a wrong checksum is refused.

### Deleting an account

`POST /v1/accounts/delete` takes `account`, `username`, `address`,
`issuedAt`, `nonce` and `signature`, where:

- `account` is the id registration returned (`gf_…`), and `username` the
  account's current username;
- `address` is the account's wallet address (checksummed in the statement,
  as above);
- `issuedAt` is an ISO timestamp like `2026-12-13T10:00:00.000Z`, from the
  last ten minutes;
- `nonce` is 16 to 128 characters of `A-Z a-z 0-9 _ -`, random for each
  request (16 random bytes, base64url, is plenty).

The signature is `personal_sign`, by the account's wallet, over exactly
(lines joined with `\n`, one empty line before the last, no trailing newline):

    Goldfelty account deletion
    account: <account>
    username: <username>
    address: <address>
    issued: <issuedAt>
    nonce: <nonce>

    Signing this deletes the account and everything goldfelty.com stores for it.

On success it answers `200 { "deleted": true }`: the account, its reporting
token and any shared total are deleted at once. A signed request can't be
replayed: it expires after ten minutes, its nonce is recorded and refused a
second time (`409 replayed`), and because it names the account id it can
never delete a later account registered at the same address
(`409 account_mismatch`). Other answers: `401 signature_mismatch`,
`404 account_not_found`, `400` for anything malformed.

### Sharing a total

`POST /v1/reports` takes `{ value, currency, wallets }`. Other fields are
ignored and never stored.

### Searching (owner)

`GET /v1/admin/accounts` matches `q` (up to 100 characters, any case) as a
substring of username, email or address, and returns
`{ total, offset, limit, accounts }`, largest shared totals first. `limit` is
1 to 1000 (default 500), `offset` 0 to 1,000,000.

## Requests and responses

- Bodies must be `application/json`, a JSON object, and at most 4 KB (read as
  a stream, so an undeclared length can't get past that). Unknown fields are
  ignored everywhere.
- Every error has the same shape. The top-level `message` is what the 1.3.0
  app reads; `error.code` is stable for code to check:

      { "message": "That username is taken.", "error": { "code": "username_taken", "message": "That username is taken." } }

- Every response is `Cache-Control: no-store`, with `nosniff`,
  `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `no-referrer`, HSTS and
  a `default-src 'none'` CSP.
- CORS: only `/v1/admin/...`, only for `https://goldfelty.com` (the owner
  dashboards). The desktop app makes plain requests and needs none. Any
  other preflight gets a 403.

## Limits

Counted in the D1 `rate_limits` table; IPs, addresses and account ids are
stored only as SHA-256 hashes.

| What | Per IP | Per account |
|---|---|---|
| Registration and sign-in (`POST /v1/accounts`) | 10 an hour | 10 an hour, per address |
| Username checks | 120 a minute | |
| Reports and stopping sharing | 30 an hour | 20 an hour |
| Account deletion | 10 an hour | 5 an hour, per address |
| Wrong admin tokens (stats, search and social) | 10 every 15 minutes, then even the right token waits | |
| Admin requests with the right token | 300 every 15 minutes | |
| Social dashboard and runner | 300 every 15 minutes | |

Per-account limits count only after the caller has proved they hold the
account (a valid signature or token), so nobody can use up someone else's.

Nothing new needs setting up for these or for deletion: the deploy workflow
applies `schema.sql` every time, which creates the `used_nonces` table
alongside the others.

## Manual deploy

```sh
npm install
npm run db:create      # prints a database_id; paste it into wrangler.toml
npm run db:migrate
npm run deploy
printf '%s' "$ADMIN_TOKEN" | npx wrangler secret put ADMIN_TOKEN
```

## Tests

```sh
npm test
```

No Cloudflare needed. `accounts.js` takes storage as an argument, so most tests
run it against a Map; `test/worker.test.mjs` runs the Worker's real SQL against
SQLite through a small D1 stand-in.

## Layout

    src/verify.js     personal_sign recovery and EIP-55 checksums
    src/http.js       responses, error shape, bodies, CORS
    src/limits.js     rate limits and the admin token check
    src/accounts.js   the routes and account logic, storage injected
    src/social.js     the social autopilot's server side
    src/worker.js     Cloudflare entry point and the D1 queries
    schema.sql        accounts, tokens, shared totals, rate limits, nonces
