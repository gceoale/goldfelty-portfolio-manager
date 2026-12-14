# Goldfelty Portfolio Manager

A desktop app for macOS, Windows and Linux, on ARM and Intel, that shows the
crypto wallets you already use in one place: what you hold across all of them,
what it’s worth, and how that changes. Send and receive from one screen.

Goldfelty doesn’t create wallets and never holds keys. Your wallets approve
every transfer and signature, in their own app or on their own device.

> Not independently audited, and builds aren’t signed by Apple or Microsoft
> yet ([how to set that up](docs/CODE-SIGNING.md)). Every release can be
> checked against the build that produced it; see
> [Checking a download](#checking-a-download).

## Download

From [goldfelty.com/download](https://goldfelty.com/download/), or straight
from [GitHub Releases](https://github.com/gceoale/goldfelty-portfolio-manager/releases).

| System | Files |
|---|---|
| macOS (Apple silicon and Intel) | `.dmg`, `-mac.zip` |
| Windows (x64 and ARM64) | `-setup.exe` installer, `-portable.exe` |
| Linux (x64 and ARM64) | `.AppImage`, `.deb`, `.rpm`, `.tar.gz` |

## Connecting wallets

**Browser extensions.** Goldfelty serves a small connector page on your own
computer (loopback only) and opens it in your browser with a one-time link. In
a Chromium browser (Chrome, Brave, Edge, Vivaldi, Opera) it opens as a small
app window in a corner, with no tabs or address bar; other browsers get a tab.
The page finds every wallet installed there through EIP-6963 and passes
requests between the app and the wallet you picked. It talks to nothing but
the app and the wallets in that browser. The app reopens it when a wallet is
needed, so there’s nothing to keep open.

Known extensions include MetaMask, Rabby, Coinbase Wallet, Phantom, Brave
Wallet, Trust Wallet, OKX Wallet, Rainbow, Zerion, Frame Companion, Taho,
Enkrypt, Exodus Web3 Wallet, Backpack, Bitget Wallet, Uniswap Extension, Core,
Talisman, SubWallet, Ronin Wallet, TokenPocket, Coin98, SafePal, Ctrl, OneKey,
Magic Eden, Wigwam, Fordefi, Ambire, Gate Wallet, Opera Wallet and Crypto.com
Onchain. Any other extension that announces itself through EIP-6963 shows up
too. [docs/WALLETS.md](docs/WALLETS.md) has the latest compatibility results.

The same page connects Bitcoin wallets (UniSat, Xverse, Leather, OKX, Bitget,
OneKey), Solana wallets that support the Wallet Standard (Phantom, Solflare,
Backpack, MetaMask and more) and Tron wallets (TronLink, OKX, Bitget). A
wallet that covers several chains is connected for all of them at once.

**Phone wallets**, over WalletConnect. It’s the only connection that uses an
outside relay, because a phone can’t reach your computer directly.

**Frame**, the desktop wallet, over its local socket. GridPlus works through it.

**Ledger and Trezor**, plugged in over USB and used directly by the app, on EVM
networks. Goldfelty reads addresses from the device and builds each
transaction; the device shows it and signs it; the app checks the signature
recovers to the chosen account before broadcasting. On Linux the vendors’ udev
rules are needed.

**Tracked addresses.** Paste an address, or an ENS name such as `name.eth`, to
follow a wallet read-only. Its balances count; you send from the wallet itself.
This is how wallets with no way to connect, such as the Exodus desktop and
phone apps, are included.

## Networks

125 networks: Ethereum and 117 other EVM mainnets, the Sepolia test network,
and 6 networks that aren’t EVM. The EVM list is in
[`src/shared/chains.ts`](src/shared/chains.ts) and
[`src/shared/evmChains.ts`](src/shared/evmChains.ts).

| | Balances | Send |
|---|---|---|
| Ethereum and 117 other EVM mainnets (Base, Arbitrum, Optimism, Polygon, BNB Chain, Avalanche, Linea, zkSync, Scroll, Mantle, Sonic, HyperEVM, Monad and more) | Yes | Yes |
| Sepolia (test network) | Yes | Yes, no fee |
| Bitcoin, Solana, Tron | Yes | Yes |
| Litecoin, Dogecoin, XRP Ledger | Yes | No: send from the wallet itself |

A refresh only reads the networks that are on. Goldfelty finds which EVM
networks each wallet uses by asking every network once for its balance,
transaction count and known tokens: when a wallet is added, daily, and from
Settings > Networks.

On Bitcoin, Solana and Tron, Goldfelty builds the transaction itself, the
wallet signs it, and Goldfelty checks that what came back is exactly what was
asked for before broadcasting it.

## The fee

Goldfelty takes a fee on tokens sent through it, paid on top of the amount
sent: **0.5% of the first $10,000 of a send, 0.3% of anything above that, and
never more than $150 per send.** The size of a send is worked out in US
dollars from the price feed the app shows. A token with no price pays no fee,
so the cap always holds.

- The review screen shows the fee before anything is sent, and the app never
  charges more than that.
- Your wallet asks you to approve the fee. On Bitcoin and Solana, and with EVM
  wallets that support EIP-5792 batched calls, it’s in the same approval as
  the transfer; otherwise it’s a second transaction.
- Viewing, tracking and receiving are free. Test networks are free.
- The schedule is constants in [`src/shared/fees.ts`](src/shared/fees.ts).
  Nothing is fetched to decide it, so no server can raise it. The
  [Terms](https://goldfelty.com/terms/) describe it in full.
- Fee addresses are compiled into each build and never read at runtime. A
  chain with no fee address in the build charges no fee.

[`site/fees.json`](site/fees.json) stays at 0.5% only for version 1.1, which
read its rate from there.

## Other features

- **Overview**: total value, change over a day, week, month, year or all time,
  holdings by wallet and network, recent activity.
- **Send**: pick the asset, and the wallet if several hold it. Goldfelty
  switches the wallet to the right network, warns about lookalike addresses,
  and afterwards checks the chain recorded what you approved. **Receive** shows an address only after you pick
  the wallet and network.
- **Price alerts**, above or below a price, shown as system notifications.
- **CSV export** of holdings and activity, for spreadsheets and tax tools.
- **Hide small balances**: leave holdings worth under 1 of your display
  currency out of the overview.
- **22 display currencies**, from US dollars and euros to the South African
  rand.
- **Lock**: after idle time (10 minutes unless you change it), on sleep, when
  your screen locks, or with `Cmd/Ctrl+L`.
- **Keyboard**: `Cmd/Ctrl+K` opens the command palette, `Cmd/Ctrl+1` to `4`
  switch pages, `Cmd/Ctrl+,` opens Settings.

## Privacy and security

Goldfelty keeps what it knows about your wallets on your computer, encrypted
(AES-256-GCM) under a random key that your password unwraps through scrypt.
There are no analytics, ads or crash reporting. Nothing is sent to
goldfelty.com unless you create an account or turn on **Share my portfolio
total** (off by default).

- [Privacy](https://goldfelty.com/privacy/): every service the app talks to,
  and what each receives.
- [Security](https://goldfelty.com/security/): the protections, in plain
  words. [SECURITY.md](SECURITY.md): how to report a problem.
- [docs/SECURITY-REVIEW-1.3.md](docs/SECURITY-REVIEW-1.3.md) and
  [docs/SECURITY-AUDIT.md](docs/SECURITY-AUDIT.md): internal reviews, their
  findings and fixes.

## Updates

From 1.2.0, Goldfelty updates itself the way it was installed. It checks
GitHub about 30 seconds after launch and then every six hours, downloads the
newest release’s file for this kind of install, and installs it on restart or
quit:

| Installed from | Updates by |
|---|---|
| `.dmg` or `-mac.zip` | Downloading the new `-mac.zip` and swapping the app in Applications |
| `-setup.exe` | Running the new installer silently |
| `-portable.exe` | Replacing the portable `.exe` |
| `.AppImage` | Replacing the AppImage file |
| `.deb` / `.rpm` | Installing the new package through the system’s password prompt |
| `.tar.gz` | Swapping in the new folder |

`SHA256SUMS.txt` is fetched first, and each file is checked against it and
against GitHub’s recorded SHA-256 before anything is opened or run. Downloads
only come from GitHub. Settings > Updates can switch automatic downloads off.

## Checking a download

Each release lists SHA-256 checksums in `SHA256SUMS.txt`:

```sh
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

Each file also carries a build provenance attestation, a signed public record
that it was built by this repository’s release workflow from a specific
commit. With the [GitHub CLI](https://cli.github.com):

```sh
gh attestation verify <downloaded file> --repo gceoale/goldfelty-portfolio-manager
```

## Installing on macOS

Unsigned builds get quarantined, which macOS reports as *“damaged and can’t be
opened”*. After moving the app to Applications:

```sh
xattr -dr com.apple.quarantine "/Applications/Goldfelty Portfolio Manager.app"
```

## Building from source

Node 22 or later.

```sh
npm ci
npm run dev          # the app with hot reload
npm run typecheck
npm test
npm run dist:mac     # dmg + zip, arm64 and x64
npm run dist:win     # installer + portable, x64 and arm64
npm run dist:linux   # AppImage, deb, rpm, tar.gz, x64 and arm64
```

Installers land in `release/<version>/`. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
explains how the app fits together, and
[docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) covers tests, end-to-end runs,
style and releases.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
