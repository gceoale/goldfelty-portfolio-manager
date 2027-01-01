# Goldfelty Shorts: true crypto-theft stories

Every Goldfelty Short is a **true story of a crypto theft** told in about 25
seconds. It ends on what Goldfelty does about that kind of theft, shown in
the real app. The user asked for this on 2027-01-01.

## What the niche taught us (researched 2027-01-01)

- **The same story, told flat, gets no views.** YouTube search shows dozens
  of “$68M lost by copy-paste” Shorts from the last two weeks, mostly with 1
  to 1,000 views. Telling the famous story again doesn’t work.
- **What worked was a puzzle the viewer plays along with.** “One of these
  hamsters stole $50 million… same ears, same feet. So, which one?” had 1.2K
  views in 6 hours, against 9–145 for plain retellings. Our version is the
  **addresses** beat: two real-looking addresses with the same start and end,
  and “Which one would you copy?” Then the fake’s middle lights up.
- **A big number and a three-word punch on frame 0**, for example
  “$68 MILLION / COPY. PASTE. GONE.”
- **Time jumps** (“3 MINUTES LATER”), **bold word-by-word captions** under
  the voice, and **a rebuilt screen** of the exact mistake (our **tx**
  receipt).
- **From the owner’s chess channel:**
  - the hook is on frame 0
  - the payoff comes early
  - no outro
  - no repeated openers
  - the Founding 100 sub-ask goes at the loop point.

## The shape (20–28 seconds, every beat voiced)

**Lesson, 2027-01-01:** a static number card that opens with a statement
got **15% stayed to watch**, and the user wants 60%+. So the opening must be
a puzzle or a question the viewer plays along with, with something moving
on frame 0.

1. **The opening puzzle:** an `addresses` beat as the first beat, with the
   hook above it (for example “ONE OF THESE / STOLE $50,000,000”). The voice
   asks the question (“One of these addresses stole fifty million dollars.
   Can you spot it?”), and the answer lands at about 3.5 s. For a story with
   no lookalike, open on a `card` whose hook and spoken line are a
   **question** (“WOULD YOU TYPE / YOUR 24 WORDS?”), never a plain
   statement.
2. **Setup:** when it happened and what the victim did right. Use a
   `card` with a time, or a `type` beat.
3. **The trick:** an `addresses` puzzle, a `tx` receipt or a `card`. The
   viewer should try to spot it.
4. **The loss:** a `tx` receipt with the real amount and time.
5. **The twist or aftermath:** a bounty, the money coming back, an arrest,
   the app being pulled.
6. **What Goldfelty does:** a `demo` of the real app, one sentence, only
   what the app really does (see the table below).
7. The Founding 100 card is added automatically at the loop point.

Voice lines are at most 16 words: short, spoken, a little dry. Numbers are
said the way people say them (“fifty million”, “three oh six”). The
on-screen text is the short version of the line.

## What Goldfelty can honestly say (the only allowed tie-ins)

| Theft | What Goldfelty really does | Demo scene |
|---|---|---|
| Address poisoning, lookalike addresses, copy-paste mistakes | Checks every address you paste against the ones you’ve used in it, warns about a lookalike, and keeps Send locked until you tick that you’ve checked | `lookalike` |
| Seed-phrase theft (fake apps, fake support, fake “verify your wallet”) | Goldfelty never asks for your seed phrase and never holds your keys. Say the rule: no real app or support team ever asks for it. | `lock` (the lock screen says Goldfelty never holds your keys) or `connect` (you connect the wallet; no phrase is typed) |
| Fake downloads of wallet apps | Every Goldfelty release ships SHA-256 checksums and a build attestation; download only from goldfelty.com | `lock` or `connect`, with the line said |
| Sending on the wrong network | Switches your wallet to the right network before a send | `send` |
| Hardware-wallet users tricked into typing the phrase | With Ledger or Trezor, the keys never leave the device; Goldfelty asks the device to sign | `ledger` |

**Never:**
- say Goldfelty “would have saved” a specific victim, or that it stops every
  scam
- claim an audit or signed builds
- give advice, prices or returns
- claim anything not in `social/src/facts-default.md`

If a theft has no honest tie-in (an exchange hack, a rug pull), don’t use it.

## Story bank (verified; use each at most once every 14 days)

Each story needs at least two reputable sources in the script’s `sources`.
Use only the facts they agree on. Where sources differ, leave the detail out.

### $50M USDT, address poisoning: 20 Dec 2025 (published 2027-01-01: youtube.com/shorts/vmS95fpbmUI)
- At 3:06 UTC a trader sent a 50 USDT test.
- A scammer then planted a lookalike address in his history with a tiny
  transfer.
- About 26 minutes later, at 3:32 UTC, he sent 49,999,950 USDT to the
  lookalike.
- The funds were swapped and sent through Tornado Cash.
- He offered a $1 million bounty for their return.
- Tie-in: `lookalike`.
- Sources:
  - https://www.theblock.co/post/383423/crypto-trader-loses-50-million-address-poisoning-attack-offers-1-million-bounty-for-return
  - https://cointelegraph.com/news/address-poisoning-copy-paste-mistake-50m-usdt-loss
  - https://coinmarketcap.com/academy/article/usdt-holder-loses-dollar50-million-in-one-hour-after-address-poisoning-scam

### $68M WBTC, address poisoning, and the thief gave it back: May 2024
- In early May 2024 a holder lost 1,155 WBTC (about $68–71M) to an
  address-poisoning attack.
- After negotiations that opened around May 10, the attacker sent back
  nearly all of it in ETH (about 22,960 ETH).
- The twist is the ending. Don’t state the exact attack day: sources give
  May 3 or May 5.
- Tie-in: `lookalike`.
- Sources:
  - https://www.coindesk.com/business/2024/05/03/exploiter-steals-68m-worth-of-crypto-through-address-poisoning
  - https://www.theblock.co/post/293908/victim-of-71-million-address-poisoning-attack-recovers-funds-following-negotiations
  - https://cointelegraph.com/news/trader-loses-68-million-address-poisoning-scam

### Fake Ledger Live on the Mac App Store: April 2026
- A fake “Ledger Live” app on Apple’s Mac App Store drained about $9.5M from
  around 50 people, mostly between April 7 and 13, 2026.
- Victims typed their recovery phrase into it.
- The musician G. Love said he lost 5.9 BTC (about $420K).
- Apple removed the app after on-chain work by ZachXBT.
- Tie-in: the seed-phrase rule, with `lock` or `connect`.
- Sources:
  - https://cointelegraph.com/news/fake-ledger-app-apple-app-store-9-5m-crypto-theft-zachxbt
  - https://www.theblock.co/post/397155/g-love-loses-btc-fake-ledger
  - https://appleinsider.com/articles/26/04/14/bogus-crypto-wallet-on-app-store-steals-95m

### 783 BTC ($91M) to fake support: 19 Aug 2025
- Someone posing as support for an exchange and a hardware wallet talked a
  Bitcoin holder into giving up access.
- 783 BTC (about $91M) was taken.
- ZachXBT reported it on August 21. The funds went through Wasabi Wallet.
- Tie-in: the seed-phrase rule (“no real support asks for it; Goldfelty
  never does”), with `lock`.
- Sources:
  - https://cointelegraph.com/news/bitcoiner-loses-91m-social-engineering-attack-zachxbt
  - https://decrypt.co/336279/bitcoin-investor-loses-91-million-to-social-engineering-scam-zachxbt

### “Ledger Live Web3” on the Microsoft Store: 2023
- A fake Ledger app on the Microsoft Store took at least 16.8 BTC (about
  $588K) before it was pulled.
- Tie-in: download only from the maker’s site and check the checksum.
  Goldfelty publishes SHA-256 checksums. Use `lock` or `connect`.
- Sources:
  - https://www.windowscentral.com/microsoft/a-ledger-app-on-the-microsoft-store-may-be-fake-and-stealing-your-cryptocurrency
  - https://www.bleepingcomputer.com/news/security/fake-ledger-live-app-on-apples-app-store-stole-95m-in-crypto/

## Finding new stories

When the bank runs low, research a new one:
- a documented theft from an individual, reported by at least two of: The
  Block, Cointelegraph, CoinDesk, Decrypt, Reuters, Bloomberg,
  BleepingComputer, or a named on-chain investigator quoted by one of them
- one that matches a row of the tie-in table

Add it here with its facts and sources before using it. Name a victim only
if they spoke publicly about it.
