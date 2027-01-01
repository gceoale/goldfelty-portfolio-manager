# Goldfelty on X: the runbook for each scheduled run

The scheduled task `goldfelty-x-post` runs 7 times a day, every 2 hours from
8 AM to 8 PM Pacific (8, 10, 12, 2, 4, 6, 8). Each run decides whether this
slot posts today. If it does, it writes one post and publishes it as
**@goldfelty** in the user’s Chrome (Claude in Chrome). There are no API keys
and no developer app.

Paths:

- Repo: `/Users/ITSMYDAMNMAC/goldfelty-portfolio-manager`
- State: `~/.goldfelty-social/daily/x-posted.json`, which holds
  `{ "start": "2027-01-01", "posts": [...] }`
- Shorts log (to reuse videos): `~/.goldfelty-social/daily/published.json`

## 1. Today’s cap (the slow ramp)

```
days = whole days from "start" to today (local)
cap  = min(7, 2 + floor(days / 4))
```

So it’s 2 a day for days 0–3, 3 for days 4–7, 4 for 8–11, 5 for 12–15, 6 for
16–19, and 7 from day 20 on.

The slots are numbered 0–6 (8 AM … 8 PM). Today’s posting slots are spread
evenly: `round(k × 6 / (cap − 1))` for k = 0 … cap − 1.

| cap | slots | times |
|---|---|---|
| 2 | 0, 6 | 8 AM, 8 PM |
| 3 | 0, 3, 6 | 8 AM, 2 PM, 8 PM |
| 4 | 0, 2, 4, 6 | 8 AM, 12, 4 PM, 8 PM |
| 5 | 0, 2, 3, 5, 6 | 8 AM, 12, 2 PM, 6 PM, 8 PM |
| 6 | 0, 1, 2, 4, 5, 6 | 8 AM, 10, 12, 4 PM, 6 PM, 8 PM |
| 7 | all | every 2 hours |

This run’s slot is the nearest one to now (the app can start a run up to about
15 minutes late). Stop without posting, and say so in one line, if:

- this slot isn’t in today’s set,
- today already has `cap` posts,
- there was a post in the last 90 minutes, or
- Claude in Chrome isn’t connected.

## 2. Write one post

Read `social/HOOKS.md` and `social/src/facts-default.md` first.

- **Format:** a two-line ALL-CAPS hook, a blank line, 1–3 short plain
  sentences that prove it, a blank line, then one genuine question. It stays
  under 280 characters.
  ```
  WRONG NETWORK?
  IT SWITCHES FIRST.

  Before a send, Goldfelty switches your wallet to the right network and shows
  both fees before you approve.

  Which wallet do you send from most?
  ```
- **Mix of angles:** across a day, use at most one of each: a feature and
  its proof; a how-to in 2–3 steps; a myth against a fact about self-custody
  (only what the facts file supports); a behind-the-build note (why it works
  this way); an honest limit (not audited; unsigned builds warn on first
  open) and what to do about it.
- **Video:** once a day, if a Short went up in the last 24 hours and hasn’t
  been on X yet, make the post about it. Attach its mp4 from
  `~/.goldfelty-social/daily/shorts/<slug>/` and use the Short’s hook as the
  first two lines.
- **Follow ask:** at most once a day, on a text post, finish with “Follow
  for one real feature a day.” instead of a question. Never offer anything
  for following.
- **No repeats:** the hook’s first line must differ from the last 10 posts
  in `x-posted.json`, and the angle from the last 3.
- **Facts:** only claims from the facts file. No prices, returns or advice,
  no urgency, no invented numbers or users, and no @mentions or replies to
  anyone. At most one hashtag, usually none.
- **Not AI slop:** no “game-changer”, “revolutionary”, “unlock”,
  “seamless”, “dive in”, “let that sink in”, rocket or fire emoji, or chains
  of em dashes. It should read like a person who built the thing, being
  concrete and a bit dry. If a line could be about any app, rewrite it.

Before posting, re-read the post against each rule above. If any one fails,
rewrite it.

## 3. Post it (your own new tab)

1. Open `https://x.com/home`. Check the account at the bottom left is
   **@goldfelty**. If it isn’t, stop and say so. Don’t switch or sign in.
2. Click the “What’s happening?” box and type the post. For a video,
   send the mp4 with `file_upload` to the compose box’s media file input;
   don’t click it. Wait for the upload to finish.
3. Click Post. Open `https://x.com/goldfelty` and check it’s there.
   Close your tab.

## 4. Log and report

Append to `posts`: `at` (ISO time), slot, hook (the two lines), angle, text,
url, and `video_slug` if it had one. Report one line: the hook and the link,
or why nothing was posted.
