## Goldfelty 1.4.0

**Find anything fast.** Press Cmd+K (Ctrl+K on Windows and Linux) to jump to
any screen, wallet or token. There's a full app menu, Settings is split into
sections, every screen has been polished, and hidden wallets stay one click
away in the sidebar. The window reopens where you left it, without a white
flash.

**More tokens, priced right.** About 150 more widely held tokens are found by
themselves, including stETH, rETH, weETH, AAVE, PEPE, ENA and ONDO on Ethereum,
cbBTC and AERO on Base, and GMX and PENDLE on Arbitrum. Polygon's POL was shown
at about twice its value; it's now priced correctly. When CoinGecko has no
price, Goldfelty asks DefiLlama. 16 more display currencies.

**Steadier balances.** EVM balances are read in batches with fewer requests at
once. Bitcoin, Solana, Tron and XRP switch to a backup endpoint when one is
slow or busy, and wait politely when asked to. Solana Token-2022 tokens now
show up.

**Hardware wallets that explain themselves.** Plain messages when a Ledger or
Trezor is locked, has the wrong app open, has blind signing off, or is busy in
Ledger Live or Trezor Suite. A prompt nobody answers times out instead of
hanging. Ledger finds both Ledger Live and legacy (MEW, MyCrypto) accounts, and
says which is which. On Linux, the .deb and .rpm packages set up USB access for
Ledger and Trezor.

**WalletConnect and Frame.** WalletConnect sessions resume when the app starts
and end cleanly when they expire; requests that get no answer time out with a
note to check your phone. Frame reconnects by itself when it restarts.

**Safer sends.** Bitcoin sends respect dust limits and sane fee rates, and never
cost more than the review screen showed. Amounts no wallet could hold are
refused. The lookalike-address warning now also catches Solana and other
addresses that differ only in letter case.

**Safer updates and storage.** Updates are checked against their checksums
before anything is opened, interrupted downloads are cleaned up, and a release
still uploading is simply tried again later. Your encrypted data is written
safely in one step with a backup copy. The browser connector also guards its
port on IPv6. On Windows, Goldfelty installs for your user without an admin
prompt.

If you have 1.2.0 or later, the app updates itself to this version.

## Goldfelty 1.3.0

**125 networks.** Ethereum and 118 other EVM networks, from Base, Arbitrum and
Optimism to Linea, zkSync, Scroll, Mantle, Sonic, HyperEVM and Monad, plus
Bitcoin, Solana and Tron. Goldfelty finds the networks your wallets use by
itself when you add a wallet, once a day, and from Settings > Networks, where
you can also search them all. USDC and USDT count on many more of them.

**A new fee schedule.** 0.5% of the first $10,000 of a send, 0.3% of anything
above that, and never more than $150 on one send. On the networks that already
had a fee, no send costs more than before and big ones cost much less. The fee
now also applies on the other main networks Goldfelty can send on, which had
none until now; test networks stay free. If the app can't price a
token, there's no fee on it. The review screen shows the exact fee, and the app
never charges more than that. Wallets that can approve several payments at
once (EIP-5792) now ask you once for the transfer and the fee together. See the
updated [Terms](https://goldfelty.com/terms/).

**Ledger and Trezor over USB.** Plug one in, pick your accounts, and send on
any EVM network. You confirm on the device's screen; your keys never leave it.

**No browser tab to look after.** Browser wallets now connect through a small
window Goldfelty opens and manages itself, tucked in a corner. If it's closed,
the app opens it again when it needs it.

**Faster and steadier.** Your last balances show the moment you unlock, slow
network endpoints are skipped for a backup after a couple of seconds, and a
refresh you ask for mid-refresh is no longer dropped.

**A new look.** Serif figures and titles from goldfelty.com, a gold chart, an
allocation bar, network dots on each holding, and loading placeholders instead
of $0.

**Also new:** price alerts with desktop notifications, CSV export of holdings
and activity for taxes, sending to and tracking ENS names such as `name.eth`,
and hiding small balances.

If you have 1.2.0 or later, the app updates itself to this version.

## Goldfelty 1.2.3

**Sharing your total works reliably.** If you turned on "Share my portfolio
total", the app used to skip sending it whenever one network or price failed to
load, which could mean it never went out. Now an incomplete total is still
shared if nothing has gone out for a day, and a complete one replaces it as soon
as it loads.

If you have 1.2.0 or later, the app updates itself to this version.

## Goldfelty 1.2.2

**More wallets connect.** Every supported wallet was tested against its real
browser extension, and this fixes what that turned up:

- Zerion, Taho and Gate Wallet now connect. They only work on `localhost`
  pages, so Goldfelty's browser tab now opens there.
- Coinbase Wallet connects properly; the tab no longer blocks its own code.
- Wallets that also act as a Tron or Bitcoin wallet connect those under their
  own name: Trust Wallet, SafePal, Gate and Fordefi on Tron; Backpack and OneKey
  on Bitcoin and Tron; TokenPocket on Bitcoin.
- Bitget Wallet and Ctrl, which can be slow to start right after the browser
  opens, are picked up when they're ready, and the tab has a Reload button.

Accounts on goldfelty.com also link again; that was fixed on the server, for
every version.

If you have 1.2.0 or 1.2.1, the app updates itself to this version.

## Goldfelty 1.2.1

**A new logo.** Goldfelty has a proper icon now: a serif G with a gold dot, on
a dark tile. You’ll see it in your Dock, taskbar or app menu, on the lock
screen, on the wallet bridge page and on goldfelty.com.

If you installed 1.2.0, the app updates itself to this version.

## What arrived in 1.2

**Bitcoin, Solana and Tron.** Connect Bitcoin, Solana and Tron wallets from the
same browser tab as your Ethereum ones, see their balances, and send and
receive BTC, SOL, TRX and the USDC and USDT that live there.

- Bitcoin: UniSat, Xverse, Leather, OKX, Bitget and OneKey, with native and
  nested SegWit, Taproot and legacy addresses.
- Solana: any wallet that supports the Solana Wallet Standard, such as Phantom,
  Solflare, Backpack and MetaMask.
- Tron: TronLink, OKX and Bitget.
- A wallet that does several chains, like Phantom or OKX, is connected for all
  of them at once.
- **Litecoin, Dogecoin and XRP**: track an address and its balance counts in
  your portfolio. No wallet for these lets other apps ask it to sign, so you
  send from the wallet itself.

On these chains Goldfelty builds the transaction, your wallet signs it, and
Goldfelty checks that what came back is exactly what you reviewed before
broadcasting it.

**The fee is now a fixed 0.5%.** It’s built into the app, so no server,
goldfelty.com included, can raise it, and the app no longer fetches anything to
decide it. On Bitcoin and Solana it’s part of the same transaction as your
transfer; elsewhere it’s still a second transaction. Viewing, tracking and
receiving stay free. See the updated [Terms](https://goldfelty.com/terms/).

**Checking a download.** Every file now carries a build provenance attestation:
a signed, public record that it was built by this repository’s release
workflow from this exact commit.

```bash
gh attestation verify <file> --repo gceoale/goldfelty-portfolio-manager
```

**Automatic updates.** From this version on, Goldfelty updates itself the way
you installed it: the Mac app, the Windows installer or portable app, the
AppImage, the .deb or .rpm package, or the tar.gz folder. It downloads in the
background, checks the file against the release’s checksums, and installs when
you restart or quit. You can switch this off in Settings > Updates. Earlier
versions don’t have the updater, so this one is a manual download.

**Exodus.** The Exodus desktop and phone apps don’t let other apps connect to
them, so Goldfelty tracks an Exodus address instead: Connect a wallet > Can’t
connect > Exodus. “Another wallet” does the same for any address, on any of the
chains above.

Also: `SHA256SUMS.txt` lists files under the names GitHub serves them as, so
`shasum -c` checks the macOS and Windows downloads too.

See the [security review](https://github.com/gceoale/goldfelty-portfolio-manager/blob/main/docs/SECURITY-AUDIT.md).

## Which file do I download?

| Your machine | File |
| --- | --- |
| Mac, Apple silicon | `…-arm64.dmg` |
| Mac, Intel | `…-x64.dmg` |
| Windows, Intel or AMD | `…-x64-setup.exe` |
| Windows on ARM | `…-arm64-setup.exe` |
| Linux, x64 | `…-x86_64.AppImage`, `…_amd64.deb` or `…x86_64.rpm` |
| Linux, ARM64 | `…-arm64.AppImage`, `…_arm64.deb` or `…aarch64.rpm` |

`-portable.exe`, `-mac.zip` and `.tar.gz` are the same app without an installer.
Check a download against `SHA256SUMS.txt`, or with `gh attestation verify` as above:

```bash
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

## Unsigned builds

These builds aren't signed by Apple or Microsoft yet. On a Mac, after moving
the app to Applications:

```bash
xattr -dr com.apple.quarantine "/Applications/Goldfelty Portfolio Manager.app"
```

On Windows, choose **More info > Run anyway**. AppImages need
`chmod +x` first.
