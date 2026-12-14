# Contributing

Read [ARCHITECTURE.md](ARCHITECTURE.md) first for where things live. To report
a security problem, follow [SECURITY.md](../SECURITY.md) instead of opening an
issue.

## Setup

Node 22 or later (CI uses 22). Tests rely on Node running TypeScript directly.

```sh
npm ci
npm run dev
```

`npm run dev` starts the app with hot reload. On Linux, Ledger and Trezor need
the vendors’ udev rules.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | The app, with hot reload (`electron-vite dev`) |
| `npm start` | The last build, without hot reload (`electron-vite preview`) |
| `npm run typecheck` | `tsc` over the main/preload/shared and renderer projects |
| `npm test` | Every `tests/*.test.mjs` with Node’s test runner |
| `npm run build` | Typecheck, then `electron-vite build` into `out/` |
| `npm run dist:mac`, `dist:win`, `dist:linux` | Build, then package installers into `release/<version>/` |
| `npm run e2e` | Drive the built app end to end (see below) |
| `npm run icons` | Regenerate icons from `resources/` (Python) |

The account API in `api/` has its own `package.json`: `npm ci && npm test`
there.

Before sending a change, run `npm run typecheck` and `npm test`, and
`npx electron-vite build` if you touched app code. CI runs all three on every
push.

## Tests

- Unit tests are `tests/*.test.mjs`, written with `node:test` and
  `node:assert/strict`. They import the TypeScript source directly, with the
  extension: `import { feeUsd } from '../src/shared/fees.ts'`.
- Node strips types rather than compiling them, so code that tests import must
  use only erasable syntax: no `enum`, no `namespace`, no constructor
  parameter properties. Source imports keep their `.ts` extension
  (`allowImportingTsExtensions` is on).
- Keep logic out of Electron and the DOM so it can be tested. That’s why
  `navigation.ts`, `windowState.ts`, `menu.ts` and `src/shared/deepLink.ts`
  take plain data, and why the renderer’s logic sits in
  `src/renderer/src/lib/` apart from the views.
- Tests never reach public networks. Start a local `node:http` server for
  RPC, price or API responses, as `tests/fees.test.mjs` and
  `tests/send-chains.test.mjs` do.
- New logic comes with tests, in a new file or the one for its area.

### End to end

```sh
npx electron-vite build && npm run e2e
```

On Linux without a display, wrap it: `xvfb-run -a npm run e2e`.

`scripts/e2e.cjs` launches the real app against fake wallets in a separate
Chromium page (an EIP-6963 wallet, a Solana Wallet Standard wallet and a
UniSat-style Bitcoin wallet), the real account API code on a local port, and
mock chain and price servers. It walks setup, connecting, sign-up, sending
ETH, SOL and BTC with the fee, every page, locking and unlocking, and fails on
any console error or CSP violation.

| Variable | Effect |
|---|---|
| `SHOT_DIR` | Where screenshots go (default `release/e2e`) |
| `E2E_SCALE` | Pixel density of screenshots, e.g. `2` |
| `E2E_CLEAN` | `1` keeps notification toasts out of screenshots |

## Code style

- TypeScript everywhere in `src/`, strict mode. No semicolons, single quotes,
  two-space indent; match the file you’re in.
- `node:` prefixes for Node built-ins.
- Comments say why, not what. Each module opens with a short block saying what
  it’s for and what it guarantees.
- Errors meant for people are full sentences with a next step. Errors from
  `ipc.ts` never carry stacks or paths.
- Styles: `src/renderer/src/styles/app.css` holds the shared design tokens;
  each area has its own `styles/<area>.css` built on them.
  `tests/styles.test.mjs` checks light and dark tokens and contrast.
- No new dependencies without a strong reason. Prefer what’s already here
  (`ethers`, `@noble/*`, `bitcoinjs-lib`).

### Copy

Words in the app, the site and the docs are plain, short and honest.

- Say what happens, in everyday words. “Goldfelty never holds keys”, not
  “non-custodial architecture”.
- Curly quotes and apostrophes: ’ “ ”.
- No invented numbers, testimonials or claims. If a figure appears, it comes
  from the code or a source you can point to.
- Sentence case for buttons and headings.

## Security expectations

- The renderer is untrusted. Every new IPC channel goes through `handle()` in
  `src/main/ipc.ts`, checks and bounds every argument, calls
  `requireUnlocked()` when it touches wallet data, and gets a named verb in
  `src/preload/index.ts`. Never add a generic invoke.
- Nothing the renderer sends may name a file path, a URL to fetch, or a
  wallet method to call.
- Settings that decide where requests go are validated in `settings.ts` and
  live in the encrypted store.
- Goldfelty never holds keys. Every send is approved in the user’s wallet or
  on their device, and what comes back is checked against what was asked
  before it’s broadcast.
- Don’t change the fee schedule in `src/shared/fees.ts` or the fee addresses
  outside a release that announces it; the [Terms](https://goldfelty.com/terms/)
  promise that.
- Don’t loosen the CSP, the bridge’s Host, Origin and cookie checks, or the
  updater’s checksum order. [SECURITY-REVIEW-1.3.md](SECURITY-REVIEW-1.3.md)
  and [SECURITY-AUDIT.md](SECURITY-AUDIT.md) explain why each exists.
- Never commit secrets. Fee addresses and signing credentials are repository
  variables and secrets, read only at build time.

## Releases

`.github/workflows/release.yml` builds the installers. Run it from the Actions
tab with a version (e.g. `1.3.0`), or push a `v*` tag.

1. A test job runs `npm ci`, `npm run typecheck` and `npm test`.
2. Three build jobs run `npm run dist:mac` on macOS, `dist:win` on Windows and
   `dist:linux` on Ubuntu. Each stamps `package.json` with the version when one is given, signs
   when the signing secrets exist (unsigned otherwise), and bakes in the
   WalletConnect project ID and fee addresses from repository variables.
3. A publish job writes `SHA256SUMS.txt`, records a build provenance
   attestation for every file, and creates the GitHub release with
   `.github/RELEASE_NOTES.md` as its text. A manual run without a version
   builds the installers as workflow artifacts only.

`.github/workflows/release-visibility.yml` turns a release back into a draft,
or publishes it again, without deleting it.

### Repository settings a release uses

| What | Kind | Used for |
|---|---|---|
| `GOLDFELTY_FEE_ADDRESS` | Variable | The send fee on EVM networks |
| `GOLDFELTY_FEE_ADDRESS_BTC`, `_SOL`, `_TRX` | Variables | The send fee on Bitcoin, Solana and Tron |
| `WALLETCONNECT_PROJECT_ID` | Variable, optional | Overrides the project ID in the source |
| `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Secrets, optional | Signing and notarising the Mac builds ([CODE-SIGNING.md](CODE-SIGNING.md)) |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` (secrets); `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_CERTIFICATE_PROFILE`, `AZURE_PUBLISHER_NAME` (variables) | Optional | Signing the Windows builds through Azure Trusted Signing |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GOLDFELTY_ADMIN_TOKEN` | Secrets | Deploying the account API ([api/README.md](../api/README.md)) |

A chain family with no fee address set charges no fee. CI’s release-secrets
job runs `scripts/check-release-config.mjs`, which checks these without
printing them. [DNS.md](DNS.md) covers goldfelty.com itself.

## Commits

- One change per commit, with a short subject in plain words that says what
  changed, often with the area first: “Updater: checksums first, retries and
  rate limits”, “Add a Cmd/Ctrl+K command palette and polish the sidebar”.
- No trailing period, and no prefixes like `feat:`.
- Make sure typecheck and tests pass before committing.
