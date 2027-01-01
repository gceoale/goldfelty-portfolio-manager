# Goldfelty Shorts: the runbook for each scheduled run

The scheduled task `goldfelty-daily-short` runs at 8 AM, 2 PM and 8 PM
Pacific. Each run makes one Short of the real app, uploads it to **@Goldfelty**
through YouTube Studio in the user’s Chrome (Claude in Chrome), posts its
comment question and logs everything. There are no API keys and no developer
apps: it all goes through Studio, like the owner’s chess channel.

Read all of this and `social/HOOKS.md` before starting. Paths:

- Repo: `/Users/ITSMYDAMNMAC/goldfelty-portfolio-manager` (Short maker in `social/`)
- State: `~/.goldfelty-social/daily/`, holding `published.json` (one entry per
  Short), `analytics.json` and `shorts/<slug>/` (spec, render, upload file)
- Channel: Goldfelty, @Goldfelty, channel id `UCSq6HYDHIg0ROlUY19r4M5w`

## 0. Guards: stop and report why if

- Claude in Chrome isn’t connected. Don’t render; say so.
- `published.json` already has 3 Shorts today, or one in the last 3 hours.

## 1. Comments first (even if a later step stops the run)

For each entry in `published.json` with a `comment_pending` text: open
`https://studio.youtube.com/video/<video_id>/comments` in your own new tab.
Never open the watch page: it plays sound. Check the
channel hasn’t already commented. Then post the text as Goldfelty, and try
⋮ → Pin. If pinning asks for verification, cancel: that’s the user’s to do.
Delete the key once the comment is up.

## 2. Check the last 48 hours (Studio, no JS scraping)

Before any YouTube or Studio step, follow the **YOUTUBE CHANNEL SWITCH +
SHARED LOCK** block in the scheduled task’s own SKILL.md
(`~/.claude/scheduled-tasks/goldfelty-daily-short/SKILL.md`). Mate in Phonk
uses the same Chrome at the same times, and the active channel is
browser-wide. Release the lock when you’re done with YouTube.

**Goldfelty and Mate in Phonk are on different Google accounts.** The
channel switcher page only lists the signed-in account’s channels. If
Goldfelty isn’t there:
1. Open the avatar menu → **Switch account**.
2. Pick **Goldfelty** in the other account’s list. (It shows “No
   subscribers” until it has some.)

Then open Studio and confirm the channel id.

Make sure Studio is on **Goldfelty**. Open
`https://studio.youtube.com/channel/UCSq6HYDHIg0ROlUY19r4M5w`. If the account
menu shows another channel (for example gceoale), switch at
`https://www.youtube.com/channel_switcher` → Goldfelty, then reopen that URL.

For each Short posted in the last 48 hours, open its analytics and append a
row to `analytics.json` with: views, stayed to watch %, average % viewed,
subscribers gained, and `hours_after_post`.

- **The bar (user, 2027-01-01): 60%+ stayed to watch.** Judge a Short once
  it has 100+ views, or once it’s 3 hours old with at least 30 views.
- **Below 60%: delete it, re-engineer it and post it again.** The user said:
  “If a short posted doesn’t get 60+ stw, delete it, reengineer it, and try
  again.”
  1. Write down its numbers and why the first 2 seconds failed: the first
     frame, the hook’s wording, whether the voice opens with a question or
     a statement, how soon something moves, the length.
  2. Studio → Content → Shorts → the row’s ⋮ → **Delete forever**. Tick the
     box, then Delete forever. Keep the local mp4 and spec.
  3. Re-engineer the **opening**, not just the wording. Change at least two
     of: the frame-0 visual, the hook, the spoken first line (make it a
     question or a puzzle), the motion in the first second, the length.
     Render it, check it (step 5) and upload it (step 6) in this same run.
     It counts as this run’s Short.
  4. In `published.json`, mark the old entry `"status": "deleted"` with its
     stats and the reason. Add the new one with `"retry_of"` and what
     changed.
  5. **At most 2 retries per story.** If the third version also misses
     60%, leave it up, move to a different story and say so in the report.
     Reposting one story over and over can read as spam to YouTube.
- What failed so far:
  - v1 of the $50M story: 15% stayed, 266 views. It opened on a static
    “$50,000,000” card, and the voice made a statement.
  - v2 opens on the addresses puzzle on frame 0, with a moving scan and a
    spoken “Can you spot it?”.
- **Also read** “Current subscribers” on the dashboard. That exact number is
  today’s `army`. Never guess it or round it.

## 3. Pick today’s story

Every Short is a **true crypto-theft story** that ends on what Goldfelty
does about it. Read `social/daily/STORIES.md` first: it has the shape, the
only allowed Goldfelty tie-ins and the bank of verified stories.

- Pick a story from the bank that hasn’t run in the last 14 days (check
  `published.json`). If none is left, research a new one as STORIES.md says,
  and add it there first.
- The hook’s first line and the title’s first phrase must differ from the
  last 10 in `published.json`.
- The Goldfelty ending uses one of the app scenes in
  `social/src/video/demos.js`, as the tie-in table says:
  - `lookalike`: the lookalike-address warning, with Send locked
  - `lock`: the lock screen, which says Goldfelty never holds your keys
  - `connect`: connecting a wallet
  - `send`: a send that shows both fees
  - `ledger`: connecting a Ledger over USB
  - `search`, `bitcoin`, `big-send`, `one-total`, `exodus`, `dark` and
    `wallets` exist too

## 4. Write the script (you write it; no API key is needed)

Write `~/.goldfelty-social/daily/shorts/<slug>/spec.json`. **Start from
`social/src/video/story-sample-puzzle.json`**, the live v2 of the $50M story
that opens on the puzzle. `story-sample.json` is the v1 that opened on a
static card and got 15% stayed to watch; don’t copy its opening.
The shape:

```json
{
  "format": "story",
  "premise": "one line",
  "hook": { "top": "$50,000,000", "bottom": "ONE COPY. ONE PASTE." },
  "title": "a stakes line, not the brand.. #Shorts",
  "description": "2–3 plain sentences: what happened, and what Goldfelty does. https://goldfelty.com",
  "comment_question": "Would you have caught the fake? YES or NO?",
  "sources": ["https://… (two or more)"],
  "beats": [
    { "kind": "card", "say": "the spoken hook" },
    { "kind": "card", "big": "3:06 UTC", "text": "A *$50* test.", "say": "…" },
    { "kind": "type", "text": "…", "say": "…" },
    { "kind": "addresses", "text": "Which one would *you* copy?", "real": "0x…", "fake": "0x…", "say": "…" },
    { "kind": "tx", "text": "26 minutes *later.*", "amount": "49,999,950 USDT", "when": "3:32 UTC", "to": "0x7Be1…9F2c", "status": "Not his address", "say": "…" },
    { "kind": "demo", "demo": "lookalike", "text": "Lookalike? *Locked.*", "say": "what Goldfelty really does, one sentence" }
  ]
}
```

The maker refuses a script that breaks any of these:

- **Hook:** two ALL-CAPS lines. The first is the number; the second is a
  punch of three to five words.
- **Card first:** the first beat is a `card` (the hook); the maker fills it in.
- **Voice:** every beat has a `say` line of at most 16 words.
- **Sources:** at least two https sources.
- **The real app:** at least one `demo` beat. End on it.
- **Addresses:** an `addresses` beat shares the first 6 and last 4
  characters between real and fake. These are illustrations (the video says
  so); never present them as the victim’s real addresses.
- **Length:** 18–32 s before the voice. With the voice, about 25–30 s is
  right; over about 36 s it’s refused, so shorten the spoken lines.
- **Title:** a stakes line. It never names Goldfelty.

Also:
- **Facts:** only what the sources agree on. Round amounts the way the
  sources do.
- **The Goldfelty line:** only the tie-in table’s wording. No “would have
  saved him”.
- **Not AI slop:** no “game-changer”, “unlock”, “dive in” or “in today’s
  world”. Read each line aloud; if it sounds like an ad, cut it.

## 5. Render (CPU-heavy: this task is allowed to)

```bash
cd /Users/ITSMYDAMNMAC/goldfelty-portfolio-manager/social
node bin/goldfelty-social.js video --spec ~/.goldfelty-social/daily/shorts/<slug>/spec.json --army <N> --out ~/.goldfelty-social/daily/shorts/<slug>
```

`--army N` adds the **Founding 100** card at the loop point: 100 slots, one
gold dot per real subscriber, the next slot glowing, and “YOU = DOT #N+1”.
It’s symbolic only. Never imply coins, airdrops, prizes or any money for
subscribing.

Then check the result:

- **The voice:** transcribe the finished mp4 and compare it with the
  `say` lines. Every word must come through over the music.
  ```bash
  ffmpeg -v error -y -i <mp4> -ac 1 -ar 16000 /tmp/gf-mix.wav
  ~/randoms/hypnosis/.venv/bin/python -c "import wave,numpy as np;from faster_whisper import WhisperModel as M;w=wave.open('/tmp/gf-mix.wav');a=np.frombuffer(w.readframes(w.getnframes()),np.int16).astype(np.float32)/32768;print(' '.join(s.text for s in M('small.en',device='cpu',compute_type='int8').transcribe(a,language='en')[0]))"
  ```

- **Stills:** extract and look at a frame from every beat, plus one right
  after the addresses reveal and one 0.4 s into the Founding card:
  `ffmpeg -ss <t> -i <mp4> -frames:v 1 <png>`.
  The hook must be readable on frame 0, the captions must never cover the
  number or the receipt, and the card must read clearly.
- **Fix, don’t skip:** if something’s wrong, fix the spec and render again.
- **Size:** the upload must be under 10 MB. If the mp4 is bigger, run
  `ffmpeg -i in.mp4 -c:v libx264 -crf 26 -preset slow -c:a copy out.mp4`.

## 6. Upload in Studio (your own new tab, Goldfelty channel)

1. Copy the mp4 into `/Users/ITSMYDAMNMAC/goldfelty-portfolio-manager/`
   first: the upload tool only reads files from the working folder. Delete
   the copy once it’s published. Then go to Studio → Create → Upload videos
   and send the copy with `file_upload` to the page’s file input; don’t
   click it.
2. Title and description: from the spec. The description is the comment
   question, a blank line, the description text, and this line:
   `Subscribe to join the Founding 100 (you’d be #<N+1>).`
   Last line: `Music: <track file name, without .mp3> (Pixabay)`. The track
   is in the render’s .json next to the mp4.
3. Settings: “No, it’s not made for kids”, not age-restricted, no paid
   promotion. **AI use: No.** Studio asks only about making a real person
   say something, altering real footage, inventing a realistic scene, or AI
   music as the main focus. The narrator is a generic voice, the visuals are
   graphics and real app screens, and the music is licensed. Tags: the
   story’s own (for example `crypto scam, address poisoning, crypto theft,
   crypto wallet, self custody,`), then `crypto portfolio tracker,
   goldfelty,`, and leave the rest as
   default.
4. Visibility **Public**, then Publish. Skip any custom-thumbnail step that
   asks for phone verification.
5. Check the Content tab: the Short is Public, with the right title.

Right after it’s live, post the comment question from Goldfelty on
`https://studio.youtube.com/video/<video_id>/comments` (the “Add a comment”
box). Never open the Short’s watch page: it plays sound in the user’s Chrome.
Then try ⋮ → Pin. Until the user verifies the channel, Pin opens a
“Verify your YouTube account” help tab: close it and leave the comment
unpinned. If that fails, save the text as
`comment_pending`.

## 7. Log

Append to `published.json`: date, slug, premise, hook, title,
comment_question, army, video_id, url, uploaded_at, and a short “why this
angle” note.

## 8. Report

A few lines: the hook, the title, the link, today’s subscriber count, and
step 2’s numbers for the earlier Shorts, with any Short under the bar named.

Rules: fix problems yourself and check again. Never delete a video; set it
Private and say so. Upload only footage of the real app and the music the
maker uses.
