# Security review: Goldfelty 1.3, local surfaces

Date: 13 December 2026. This is an internal review, not an independent
audit. It follows [SECURITY-AUDIT.md](SECURITY-AUDIT.md) (1.1.1 and 1.2.0) and
uses the same severity scale: **High** can lose funds or expose secrets with
little user action; **Medium** needs another condition or exposes less;
**Low** is defence in depth.

## Scope

The parts of the desktop app that face the local machine rather than the
network:

- The browser-wallet connector: the loopback HTTP server
  (`src/main/connections/browserBridge.ts`), the page it serves
  (`bridgePage.ts`) and the code that opens that page in the user’s browser
  (`hiddenBrowser.ts`).
- The password vault (`src/main/vault.ts`) and its cryptography
  (`src/main/crypto.ts`).
- The encrypted data store (`src/main/store.ts`) and how it is written to disk.

Out of scope: the renderer, IPC, sends, chain backends, the updater, the
account API and the website. `src/main/prefs.ts` was looked at only where it
shares the store’s write pattern (see N8).

## Method

- Read each file in scope against a checklist: bind address, Host and Origin
  checks, DNS rebinding, session tickets (entropy, single use, expiry,
  comparison), body and connection limits, the page’s CSP and headers,
  argument handling when launching the browser, KDF choice and parameters,
  salt, versioning, AEAD use, IV uniqueness, tag checks, atomic writes, file
  modes, corruption recovery and migrations.
- Probed a running bridge with raw HTTP (forged Host, Origin, cookies and
  bodies) and with plain sockets on both loopback addresses.
- Checked which loopback address Chrome uses for `http://localhost:<port>`
  when both are listening, by loading such a page in headless Chrome on macOS
  through `playwright-core`. It connected over `::1`.
- Wrote a test for each fix. All tests pass: `npm test`, 338 tests.

## Findings

| ID | Severity | Finding | Status |
|---|---|---|---|
| R1 | Medium | Another program could listen on `[::1]` at the bridge’s port and receive the one-time link. | Fixed |
| R2 | Low | A JSON body of `null` left the request unanswered and raised an unhandled rejection. | Fixed |
| R3 | Low | AES-GCM decryption didn’t fix the tag or IV length. | Fixed |
| R4 | Low | Vault and store writes weren’t flushed to disk, and a damaged store blocked unlocking for good. | Fixed |
| R5 | Low | File modes weren’t always 0600: the version 1 vault backup copied the original’s mode, and a leftover temp file kept its own. | Fixed |
| R6 | Info | A vault file that isn’t JSON was reported as a raw parse error. | Fixed |
| R7 | Info | The browser launcher took whatever URL it was given. | Hardened |

### R1. The bridge port was open for the taking on `::1` (Medium)

**What.** The bridge listened on `127.0.0.1` only, but the page is opened as
`http://localhost:<port>` because some wallets only inject into `localhost`
pages. Browsers resolve `localhost` to both `::1` and `127.0.0.1`, and Chrome
on macOS tried `::1` first in our check. Nothing stopped another program on
the computer, including one running as a different user, from listening on
`[::1]:<port>`. The browser would then send it the `/open?t=…` link. With the
link it could redeem the ticket against the real bridge and act as the
connector tab: report accounts the user doesn’t own (for example as a receive
address), see requests meant for the wallet, and return false results. It
can’t sign for the user’s wallet; signing still happens in the extension.

The attacker needs a program already running on the machine that notices the
bridge’s random port and listens on it before the user opens the link.

**Fix.** The bridge now listens on `[::1]` at the same port as well. If
something already holds that address, it picks a new port and tries again, up
to eight times. If the system has no IPv6 loopback, there is nothing to take
over and it carries on with `127.0.0.1` alone. Requests over `::1` go through
the same Host, Origin and cookie checks.

**Test.** `bridge.test.mjs`: “the port is held on ::1 too…” checks that a
second listener on `[::1]:<port>` gets `EADDRINUSE`, and that the bridge
answers there with its usual refusal.

### R2. A non-object JSON body left the request hanging (Low)

**What.** `readJson` returned whatever `JSON.parse` produced. A body of
`null` made `body.pageId` throw inside an async handler started with `void`,
so the rejection went unhandled and the request never got a response. Only a
client holding the session cookie could send it.

**Fix.** A body that isn’t a plain object is treated as empty (so the request
gets a 400 for the missing `pageId`). Any other error thrown while handling a
request now produces a 500, or closes the socket if headers were already sent.

**Test.** `bridge.test.mjs`: “a JSON body that is not an object is answered…”
sends `null`, `[]`, `7` and `"x"`.

### R3. GCM tag and IV lengths weren’t fixed (Low)

**What.** `decryptWithKey` and `unseal` passed the stored tag to
`setAuthTag` without `authTagLength`. Some Node versions accept a tag as short
as 4 bytes in that case, with only a deprecation warning. Node 26 refuses
it. A shorter tag makes a forged file easier to get accepted, though it would
still take a very large number of unlock attempts to exploit. Missing or
non-string fields also surfaced as type errors.

**Fix.** Both functions require a 12-byte IV and a 16-byte tag, pass
`authTagLength: 16`, check the cipher name and field types, and report
anything else as a damaged file (`CorruptVaultError` or `CorruptDataError`).
Every file Goldfelty has ever written uses these lengths, so existing vaults
and stores open unchanged.

**Test.** `crypto.test.mjs`: “refuses a GCM tag cut short…” and “every seal
uses a fresh IV”.

### R4. Writes weren’t durable, and a damaged store locked the user out (Low)

**What.** Vault and store writes used a temp file and a rename, but never
`fsync`. After a power cut, some file systems can keep the rename and lose the
data, leaving an empty or partial file. A store that fails to open makes every
unlock fail (the vault is locked again and the error shown), with no way back
short of deleting the file. Losing the vault would lose the key to the store.

**Fix.** A new `src/main/atomicFile.ts` writes the temp file with mode 0600,
`fsync`s it, renames it over the target, then `fsync`s the directory (skipped
on Windows, which has no directory sync). The vault, the version 1 vault
backup and the store all use it. The store also keeps `state.enc.bak`, a copy
of the last file that opened cleanly, refreshed on every unlock and after
Reset. If `state.enc` can’t be parsed or authenticated but the backup opens
with the same key, the backup is used and the damaged file is kept as
`state.enc.damaged`. A key that opens neither file is refused exactly as
before, and no file is moved.

**Tests.** `store.test.mjs`: “the store is written whole…”, “a damaged store
falls back…”, “a damaged store with no good copy is refused…” and “reset also
clears the last good copy”.

### R5. File modes (Low)

**What.** The version 1 vault backup was made with `copyFileSync`, which keeps
the source file’s mode. If an older build had left `vault.json` readable by
other users, the backup was too. The store’s temp file got mode 0600 only
when it was created, so a leftover temp file with looser modes passed them on.
Both files are encrypted, so the exposure was ciphertext only.

**Fix.** Both go through `writeFileAtomic`, which sets 0600 on the open file
before writing.

**Tests.** `vault.test.mjs`: “the vault and the version 1 copy are readable
only by this user”; `store.test.mjs`: “the store is written whole…”.

### R6. Unreadable vault file (Info)

**What.** A vault file that wasn’t JSON threw a `SyntaxError`, which the app
didn’t present as a damaged vault.

**Fix.** It now throws `CorruptVaultError`. Errors reading the file (such as a
missing file) still pass through as they are.

**Test.** `vault.test.mjs`: “a vault file that is not JSON is reported as
damaged…”.

### R7. Browser launcher input (Info)

**What.** `openConnector` passed its URL to the browser as `--app=<url>`. It
already used `spawn` without a shell, so the URL could only ever be one
argument, and every caller passes the bridge’s own link. Nothing was
exploitable.

**Hardening.** The URL must now be exactly
`http://localhost:<port>/open?t=<token>` (or `127.0.0.1`); anything else is
refused before a browser or the fallback is involved. `shell: false` is now
spelled out.

**Test.** `connector.test.mjs`: “the connector only ever opens the bridge’s
own one-time link”.

## Accepted risks and notes

| ID | Note | Why accepted |
|---|---|---|
| N1 | Cookies aren’t scoped to a port, so the bridge’s session cookie is also sent to any other `localhost` server the browser visits. | That server would have to be run by someone on the computer and visited by the user. A page on another port still can’t use the cookie against the bridge: its `Origin` and `Sec-Fetch-Site` are refused. Only HTTPS on loopback would stop the cookie being sent, and that isn’t practical here. |
| N2 | One-time tickets are looked up in a `Map`, not compared in constant time. | Tickets are 256-bit random values; a hash lookup gives no useful timing signal for guessing one. The session cookie, which is long-lived, is compared with `timingSafeEqual`. |
| N3 | The page’s CSP allows inline styles and `https:`/`wss:` connections, images and frames. | Needed by wallets’ in-page code (see M2 in the earlier audit). Scripts stay pinned by hash, and the page holds no secret a script could read. |
| N4 | Any authenticated tab can report `accountsChanged` for any wallet, not only the ones it announced. | All tabs share one session and are equally trusted; a tab can already answer requests for its own wallets. Tightening it risks dropping events that arrive before the tab’s announcement. |
| N5 | Someone who can write to the data folder can put back an older `state.enc` or `vault.json`. | No AAD or counter ties a file to a point in time. This needs write access to the user’s files, which is covered by accepted risk A1 in the earlier audit. |
| N6 | When the store falls back to `state.enc.bak`, changes since the last unlock are lost, and the app doesn’t say so. `state.enc.bak` can hold data deleted since the last unlock (Reset refreshes it). | Loses labels, history and connections, never funds. It is encrypted under the same key as the store. A notice in the app would need IPC and renderer changes outside this review. |
| N7 | KDF parameters aren’t upgraded on unlock. | They haven’t changed since the first release (scrypt N=2^17). Each vault records its own parameters, so a future increase can re-seal on unlock. |
| N8 | `prefs.json` (theme, greeting name, unlock-throttle counters) uses the old write pattern, without `fsync`. | Outside this review’s files. It holds no holdings data, and the earlier audit already notes that it is plaintext. |

## Checked and found fine

**Connector server**
- Listens on `127.0.0.1` and now `::1` only, on a random port; never on a
  reachable interface.
- `Host` must be exactly `localhost:<port>` or `127.0.0.1:<port>`, which
  defeats DNS rebinding. A missing `Host` is refused.
- Any `Origin` other than those two is refused, including `null`.
  `Sec-Fetch-Site` other than `same-origin` or `none` is refused.
- Tickets: 32 random bytes, used once (deleted on first use, valid or not),
  expire after 10 minutes, at most 32 outstanding. They are swapped for an
  `HttpOnly`, `SameSite=Strict` cookie and a redirect to a clean URL.
- The session secret is 32 random bytes, new on every start, compared in
  constant time, and cleared on stop.
- POSTs must be `application/json`; bodies over 1 MB get 413. Header timeout
  10 s, request timeout 35 s, at most 50 headers, 16 tabs and 50 wallets per
  tab, icons only as `data:image/` under 200 KB.
- Results are accepted only from the tab the request was sent to.

**Connector page**
- `default-src 'none'`; the inline script is pinned by SHA-256 and is the only
  script allowed; `frame-ancestors 'none'`, `base-uri 'none'`,
  `form-action 'none'`.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, COOP and CORP
  `same-origin`.
- The page reads nothing from its URL, builds its DOM with `textContent`, and
  only shows wallet icons whose `data:` type is an image.

**Browser launcher**
- The browser path comes from a fixed table per platform (or `which` on
  Linux) after reading the system’s default browser; it is never taken from
  the renderer or from a page.
- `spawn` and `execFile` run without a shell, with fixed arguments. The
  Windows minimise script is built only from constants.

**Vault and cryptography**
- scrypt with N=2^17, r=8, p=1, a 32-byte key and a 32-byte random salt per
  seal; passwords are NFKC-normalised. Parameters read from a file must be
  within fixed bounds (N 2^15 to 2^20 and a power of two, r=8, p 1 to 4,
  salt at least 16 bytes).
- The vault records its KDF parameters and payload version; version 1 vaults
  are kept aside and migrated to version 2, and still open.
- AES-256-GCM with a fresh random 96-bit IV for every write. Each key
  encrypts far fewer messages than the limit for random IVs.
- Derived keys and the data key are held in buffers and zeroed after use or
  on lock.
- The unkeyed SHA-256 checksum in the vault only tells damage apart from a
  wrong password; integrity comes from the GCM tag.

**Store**
- Only ever written encrypted. The old plaintext `state.json` is converted and
  deleted on first unlock.
- Settings are re-validated on every open, and data from before 1.2 gets its
  chain family filled in. The file format is unchanged by this review.
