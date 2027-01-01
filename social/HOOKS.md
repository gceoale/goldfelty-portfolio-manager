# Goldfelty hook playbook

How Goldfelty’s Shorts and X videos should open, so they get watched instead
of swiped past. It’s built mainly from the owner’s chess Shorts channel
(Mate in Phonk: about 269K views in 28 days, with its own A/B tests in
`~/chess-edits/DAILY.md`), checked against what 2026 creator guides say.
Most outside sources are vendor blogs, so where they disagree with our own
data, our data wins.

## Why videos get 2 views

YouTube shows a new Short to a small test group first. If most of them swipe
away in the first second or two, it stops there. The number that decides it
is **stayed to watch** (Studio, Reach tab). Guides put the line at about 70%.
The chess channel’s own bar is 55% once a Short has 100 views, with 75% as
the goal. So almost everything below is about the first 2 seconds.

## The format (what won on the chess channel)

1. **Frame 0 is the hook.** Two short ALL-CAPS lines at the top, over a clear,
   sharp shot of the real app, held about 2.5 s. The second line is the
   accent colour. At most about 30 characters.
   - Lost in A/B: a blurred “poster” intro (57.8% stayed), a small
     see-through title (54%), and a title card over the hook (47%).
2. **Something moves within 1 s.** A click or a screen change. No logo, no
   intro, no “hey guys”.
3. **The hook promises a concrete outcome, with a count or a dare.**
   - Won: “TAKE THE PAWN. / LOSE THE QUEEN..” and “6 MOVES LATER / BLACK HAS
     NO QUEEN..”
   - Lost: a picture with no stakes (“THE QUEEN FLEW ACROSS THE BOARD..”,
     57.8%) and trivia.
4. **12–14 s long. The payoff lands by about 5 s** and holds about 1 s, then
   the video cuts and loops to frame 0. No outro, no end card, no question on
   screen: retention dropped exactly where those started.
5. **The question goes in the comments, not on screen.** It’s the first line
   of the description and the pinned comment.
6. **Never repeat an opener.** The hook’s first line and the title’s first
   phrase must differ from the last 10 posts. A Short that reused one
   stalled at 1.6K views even though 69.8% stayed.
7. **The title is a stakes line, not the brand.** “This address looks like
   yours..” beats “Goldfelty 1.4.0 features”.
8. **The beat drop lands on the payoff.** Use music the channel is allowed to
   use, from the YouTube Audio Library or Shorts music. The chess channel got
   music claims.

## Goldfelty hooks that follow the format

Each stake is literally true. Each Goldfelty claim is in
`social/src/facts-default.md`.

| Hook (frame 0) | What happens by 5 s | Title |
|---|---|---|
| SEND TO THIS ADDRESS. / I DARE YOU.. | `lookalike`: click Review, the red warning appears and Send stays locked | This address looks like yours.. |
| 5 WALLETS. / 1 NUMBER.. | MetaMask, Phantom, Ledger… connect, and one total appears | Why open 5 wallet apps?.. |
| WRONG NETWORK? / IT SWITCHES FIRST.. | start a send on Base, and the wallet switches before signing | The wallet switched by itself.. |
| EXODUS WON’T CONNECT? / TRACK IT ANYWAY.. | paste the address, and it shows up read-only beside the rest | It can’t connect. I tracked it anyway.. |
| CMD+K. / ANY WALLET, ANY TOKEN.. | `search`: click Search, type “send”, every token to send appears | 1 shortcut. Every screen.. |
| $12,000 SEND? / 0.47% FEE.. | `big-send`: the fee breakdown, 0.5% then 0.3% above $10,000 | The fee drops on big sends.. |
| YOUR LEDGER. / KEYS NEVER LEAVE IT.. | `ledger`: click Ledger, the USB steps appear | It signs on the Ledger, not here.. |
| YOUR KEYS. / NEVER OURS.. | approve in the wallet, not the app | Who actually holds your keys.. |

Pinned-comment questions: “How many wallets are you juggling? Comment the
number.” and “Which wallet do you send from most?”

## What stays banned

No price talk, returns or advice. No urgency (“before it’s too late”). No
invented users, reviews or numbers. Don’t say it’s audited or signed. A stake
like “wrong network” is a true, general fact about crypto; a claim about
Goldfelty must come from the facts file.

## Watch and fix

- At 100+ views, a Short under 55% stayed to watch needs its **first 2 s**
  redone: the hook wording, the first frame, how soon something moves.
- If stayed to watch is fine but the average % viewed is under 70%, the middle
  drags: get to the payoff sooner.
- A new channel starts with very little push. Expect the first Shorts to be
  slow even when the format is right. Judge a Short by stayed to watch, not
  by views.

## Sources

- The owner’s chess channel: `~/chess-edits/DAILY.md` and `ANALYTICS.md` (A/B
  results and retention numbers)
- YouTube on engaged views: https://blog.youtube/inside-youtube/engaged-views-youtube-explained/
- vidIQ on the Shorts algorithm and hooks: https://vidiq.com/blog/post/youtube-shorts-algorithm/
  and https://vidiq.com/blog/post/viral-video-hooks-youtube-shorts/
- Opus Clip, hook formulas: https://www.opus.pro/blog/youtube-shorts-hook-formulas
- Virlo product-demo data (median 1,457 views, top 10% above 172K): https://virlo.ai/tiktok-formats/product-demo
- Findclout on crypto brands on short video (organic, no price claims): https://findclout.com/blog/crypto-exchanges-tiktok-marketing
