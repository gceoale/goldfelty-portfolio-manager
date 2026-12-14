# How Goldfelty fits together

Goldfelty is an Electron app written in TypeScript, with a React renderer. It
holds no keys: it reads balances from public endpoints, builds transactions,
and hands them to the user’s own wallets to sign. This page maps the code. For
the security reasoning behind it, see
[SECURITY-REVIEW-1.3.md](SECURITY-REVIEW-1.3.md) and
[SECURITY-AUDIT.md](SECURITY-AUDIT.md).

```
 ┌──────────────────────── Goldfelty (Electron) ─────────────────────────┐
 │                                                                        │
 │  renderer (React, sandboxed, CSP: no network)                          │
 │        │  window.goldfelty.*  (named verbs only)                       │
 │  preload  src/preload/index.ts                                         │
 │        │  ipcRenderer.invoke / allow-listed events                     │
 │  main     src/main/ipc.ts  ── checks sender + every argument           │
 │        │                                                               │
 │        ├─ vault.ts / store.ts / prefs.ts     encrypted data on disk    │
 │        ├─ portfolio.ts ─ multicall.ts ─ rpc.ts       EVM reads         │
 │        │              └ backends/*                   other chains      │
 │        ├─ prices.ts                          CoinGecko, DefiLlama      │
 │        ├─ transfers.ts ─ fees.ts ─ send/*            building sends    │
 │        ├─ connections/*  ─ hardware/*                reaching wallets  │
 │        └─ updater.ts, deepLinks.ts, goldfelty.ts, sharing.ts           │
 └────────┬───────────────┬────────────────┬──────────────┬───────────────┘
          │               │                │              │
   connector page    Frame socket     WalletConnect    Ledger / Trezor
   on localhost      127.0.0.1:1248   relay (phones)   over USB
   (user's browser,
    EIP-6963 wallets)
```

## Processes

**Main** (`src/main/`) does everything that touches the network, the disk or
a wallet. `index.ts` creates the one window, turns on the sandbox for every
renderer, denies every permission request, keeps navigation to the app’s own
page (`navigation.ts`), restores window placement (`windowState.ts`), builds
the menu (`menu.ts`) and locks the app on sleep, screen lock and idle time.

**Preload** (`src/preload/index.ts`) is the renderer’s entire API, exposed as
`window.goldfelty`. Every call is a named verb grouped by area (`app`,
`updates`, `setup`, `account`, `vault`, `wallets`, `alerts`, `hardware`,
`connections`, `portfolio`, `send`, `receive`, `settings`, `events`). There is
no generic invoke, and the renderer can only subscribe to events on an
allow-list. It is bundled as CommonJS because sandboxed preloads can’t be ES
modules.

**Renderer** (`src/renderer/`) is the UI. `state/app.tsx` holds app state and
calls the preload API; `views/` has one file per page; `lib/` holds the logic
behind the pages, kept free of the DOM so tests can import it. Its Content
Security Policy is written into `index.html` at build time
(`electron.vite.config.ts`): in production, nothing but the bundle itself and
no network at all.

**Shared** (`src/shared/`) is imported by both sides: types, chains and
tokens, the wallet registry, display currencies, deep-link parsing and the fee
schedule.

## The IPC surface

`src/main/ipc.ts` registers every channel through one `handle()` wrapper. A
request is answered only if it comes from the app’s own window, its main frame,
at the renderer’s own URL; anything else gets `FORBIDDEN`. Each handler
type-checks and bounds its arguments, and most call `requireUnlocked()` first.
Results come back as `{ ok, data }` or `{ ok: false, error, code }`, and error
messages never carry a stack or a path. Main pushes changes to the renderer
with `broadcast()` (`portfolio:invalidate`, `connections:changed` and so on),
which the preload passes on only if the event is on its list.

Nothing the renderer sends can name a file, a URL to fetch or a wallet method
to call. CSV export, for example, asks main to open a save dialog; the user
picks the path.

## Data on disk

All in Electron’s `userData` folder:

| File | What | Encrypted |
|---|---|---|
| `vault.json` | The random data key, wrapped under a key derived from the password with scrypt (N = 2^17, r = 8, p = 1) | Yes |
| `state.enc` | Wallets, connections, settings, balances, history, transfers, alerts, account (`store.ts`) | AES-256-GCM under the data key |
| `prefs.json` | Only what the lock screen needs: theme, greeting name, whether setup finished, wrong-password count (`prefs.ts`) | No |
| `window.json` | Window placement | No |

`crypto.ts` holds the primitives. `atomicFile.ts` writes every file through a
temporary file with mode 0600, fsync and rename, so a crash leaves the old file
or the new one. The store is closed and its decrypted copy dropped on lock.
Settings that decide where requests go (RPC endpoints, the price source) live
in the encrypted store and are validated in `settings.ts`, never trusted from
the renderer. Wrong passwords past a few free tries make the next one wait,
doubling each time.

## Wallet connections

`src/main/connections/index.ts` is one manager over every way of reaching a
wallet. Callers ask for a connection by id, and the request goes to the right
place.

- **Browser extensions** (`browserBridge.ts`, `bridgePage.ts`,
  `hiddenBrowser.ts`). The app serves a page on loopback (held on both
  127.0.0.1 and ::1) and opens it in the user’s browser with a one-time link.
  The link’s ticket is swapped for an `HttpOnly`, `SameSite=Strict` session
  cookie, and every later request needs that cookie. The `Host` header must be
  localhost or 127.0.0.1 on the bridge’s port, which defeats DNS rebinding;
  POSTs must be JSON; the page’s script and style are pinned by hash in its
  CSP. The page discovers wallets through EIP-6963 (and the Solana Wallet
  Standard, Bitcoin and Tron providers), reports them, then long-polls for
  requests. `hiddenBrowser.ts` opens it as a small app window in Chromium
  browsers and as a tab elsewhere.
- **Frame** (`frame.ts`), over its JSON-RPC WebSocket at
  `ws://127.0.0.1:1248`. Reconnects with backoff and renews subscriptions.
- **WalletConnect** (`walletconnect.ts`), for phone wallets only. The one
  connection that uses a third-party relay. Sessions survive restarts.
- **Ledger and Trezor** (`src/main/hardware/`). `ledger.ts` uses
  `node-hid`, one request at a time on a fresh connection; `trezor.ts` uses
  Trezor Connect inside the app. Both load only when used. `send.ts` builds the
  transaction, has the device sign it, checks the signature recovers to the
  sender, and broadcasts it over Goldfelty’s own RPC endpoints. `errors.ts`
  turns device answers into sentences a person can act on.

`wallets.ts` turns what a connection shares into tracked wallets, and
`addresses.ts` validates addresses on every chain (every format except
Solana’s carries a checksum). Tracked, read-only addresses have kind
`readonly`; ENS names are resolved once on Ethereum (`ens.ts`).

## Reading balances

`portfolio.ts` reads every wallet on every network it has turned on, and
folds the results into one portfolio.

- **EVM.** `multicall.ts` folds native balance and `balanceOf` reads into
  Multicall3 `aggregate3` calls at `0xcA11bde05977b3631167028862bE2a173976CA11`,
  up to 200 reads per call. Where the contract is missing or the call fails,
  the reads go out as a plain JSON-RPC batch and that network skips Multicall3
  for a while. `rpc.ts` tries a custom endpoint from Settings first, then the
  built-in ones, and hedges: if the first endpoint hasn’t answered in 2.5
  seconds, the next is asked too.
- **Other chains** (`src/main/backends/`). `balances.ts` has one reader per
  family, and a failed read throws rather than returning zero: Esplora for
  Bitcoin and Litecoin, Blockchair for Dogecoin, Solana
  JSON-RPC (SPL Token and Token-2022), TronGrid (TRX and TRC-20) and XRPL
  JSON-RPC (`xrpl.ts`, which also reads reserves). `http.ts` rotates through
  each chain’s endpoints, rests one that answers 429 or 503 for as long as its
  `Retry-After` asks, and backs off with jitter when all are busy.
- **Bounded concurrency.** `limit.ts` (`mapLimit`) runs work with a fixed
  number in flight: 12 EVM networks at once, and 4 reads at once against each
  non-EVM API.
- **Degraded, not wrong.** A network that fails falls back to cached figures,
  and the portfolio is marked `degraded`, rather than showing zero. A degraded
  refresh isn’t written to the history chart. `loadCachedPortfolio()` shows the
  last known figures the moment the app unlocks, before any network call.

**Discovery** (`discovery.ts`) finds which EVM networks each wallet uses. It
asks every network, 10 at a time, for the native balance, the transaction
count and the known tokens of each address, and turns on any network that
shows use. It runs when a wallet is added, once a day (`DISCOVERY_EVERY_MS`),
and from Settings > Networks.

## Prices

`prices.ts` asks CoinGecko (`/simple/price`, 100 ids per request) in the
user’s display currency, with a short in-memory cache, shared in-flight
requests and per-host backoff on 429. When the built-in CoinGecko source can’t
be reached, USD prices come from DefiLlama (`coins.llama.fi`), and other
currencies are converted from those with a known exchange rate. If all of
that fails, the last known price is returned marked stale, and the UI says
so. No price is ever invented. A custom price source from Settings replaces CoinGecko and
turns the DefiLlama fallback off. `alerts.ts` checks price alerts after each
refresh; each fires once, as a system notification.

## Sending

`transfers.ts` handles what every chain shares: validating the recipient
(including ENS names and lookalike warnings), pricing, the quote the review
screen shows, and the record in Activity.

- **EVM.** The transaction goes to the wallet through the connection manager
  (`eth_sendTransaction`, or one `wallet_sendCalls` batch for the transfer and
  the fee when the wallet supports EIP-5792). Afterwards the app polls for the
  receipt and checks the chain recorded what was asked for.
- **Bitcoin** (`send/bitcoin.ts`): Goldfelty picks coins and builds a PSBT;
  the fee is an extra output in the same transaction. The signed result is
  checked against the request before Goldfelty broadcasts it.
- **Solana** (`send/solana.ts`): the transaction is built byte by byte so the
  signed message can be compared exactly; the fee is a second instruction in
  the same transaction.
- **Tron** (`send/tron.ts`): TronGrid builds the transaction, Goldfelty decodes
  the raw bytes and checks sender, recipient, amount and fee limit before any
  wallet sees it. The fee is a separate transaction.

`send/other.ts` dispatches the non-EVM chains. `send/utxoChains.ts` holds
Litecoin and Dogecoin limits and `send/xrp.ts` plans XRP payments around the
reserve, but those chains have `canSend: false` in `src/shared/chains.ts`, so
the app doesn’t offer sending on them.

## Fees

`src/shared/fees.ts` is the schedule: 0.5% of the first $10,000 of a send,
0.3% above, capped at $150, worked out in USD. `src/main/fees.ts` plans the
fee for one send. It returns none on a test network, for a token with no
price, when the build has no fee address for that chain family, or when
sending from the fee address itself. Fee addresses come from build-time
variables (`MAIN_VITE_GOLDFELTY_FEE_ADDRESS`, `_BTC`, `_SOL`, `_TRX`) and are
never fetched. `limitToShown()` caps the charged fee at what the review screen
showed.

## Updates

`updater.ts` checks this repository’s GitHub releases about 30 seconds after
launch and then every six hours. It fetches `SHA256SUMS.txt` first and never
downloads a file that isn’t listed. The file is hashed as it arrives into a
`.part` name and is only renamed once the hash matches both `SHA256SUMS.txt`
and GitHub’s recorded digest. Nothing is opened or run before that, and
requests go only to GitHub over HTTPS. Each kind of install (Mac app, Windows
installer, portable `.exe`, AppImage, `.deb`, `.rpm`, `.tar.gz`) updates
itself in its own way.

## Deep links

`goldfelty://`, `goldfelty://open` and `https://goldfelty.com/open` only bring
the window forward. `src/shared/deepLink.ts` matches the exact text against
those forms and refuses anything else; `src/main/deepLinks.ts` registers the
protocol and handles `open-url` and second launches. Nothing in a link reaches
the wallet layer.

## goldfelty.com and the account API

- **`site/`** is goldfelty.com: static HTML, CSS and a little JavaScript,
  deployed to GitHub Pages by `.github/workflows/site.yml`. It holds the
  Terms, Privacy and Security pages and the owner dashboard at `/admin`.
- **`api/`** is a Cloudflare Worker with a D1 database, served at
  `api.goldfelty.com` (see [api/README.md](../api/README.md)). It registers
  usernames proved by a wallet signature and stores shared portfolio totals.
  The app’s side is `goldfelty.ts` and `sharing.ts`. Both are optional: the app
  works without an account.

## Tests

| Where | What | Run with |
|---|---|---|
| `tests/*.test.mjs` | Unit tests for main, shared and renderer logic | `npm test` |
| `api/test/*.test.mjs` | The Worker’s accounts, signatures and storage | `npm test` in `api/` |
| `scripts/e2e.cjs` | The built app end to end, with fake wallets and mock chains | `npm run e2e` |
| `scripts/wallet-probe.mjs` | Every registry wallet against its real extension, weekly in CI | see the script |
| `scripts/verify-tokens.mjs` | Every seeded token’s symbol and decimals on chain | `node scripts/verify-tokens.mjs` |

[CONTRIBUTING.md](CONTRIBUTING.md) explains the conventions.
