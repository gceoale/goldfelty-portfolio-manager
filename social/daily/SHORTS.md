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
`https://www.youtube.com/shorts/<video_id>` in your own new tab. Check the
channel hasn’t already commented. Then post the text as Goldfelty, and try
⋮ → Pin. If pinning asks for verification, cancel: that’s the user’s to do.
Delete the key once the comment is up.

## 2. Check the last 48 hours (Studio, no JS scraping)

Before any YouTube or Studio step, follow the **YOUTUBE CHANNEL SWITCH +
SHARED LOCK** block in the scheduled task’s own SKILL.md
(`~/.claude/scheduled-tasks/goldfelty-daily-short/SKILL.md`). Mate in Phonk
uses the same Chrome at the same times, and the active channel is
browser-wide. Release the lock when you’re done with YouTube.

Make sure Studio is on **Goldfelty**. Open
`https://studio.youtube.com/channel/UCSq6HYDHIg0ROlUY19r4M5w`. If the account
menu shows another channel (for example gceoale), switch at
`https://www.youtube.com/channel_switcher` → Goldfelty, then reopen that URL.

For each Short posted in the last 48 hours, open its analytics and append a
row to `analytics.json` with: views, stayed to watch %, average % viewed,
subscribers gained, and `hours_after_post`.

- **The bar:** 55%+ stayed to watch once a Short has 100+ views (goal 75%).
- **Below it:** the first 2 seconds failed. Note why (the hook’s wording, the
  first frame, how soon something moved) and change what you write today.
  Don’t delete anything.
- **Also read** “Current subscribers” on the dashboard. That exact number is
  today’s `army`. Never guess it or round it.

## 3. Pick today’s angle

- **Source:** use the table in `social/HOOKS.md`, or a new angle from
  `social/src/facts-default.md`.
- **Only what can be shown:** the Short maker can show only these real app
  scenes (see `social/src/video/demos.js` for exactly what each one shows):
  - `connect`: picking a wallet
  - `one-total`: wallets adding up to one total
  - `send`: a send with both fees
  - `exodus`: tracking a wallet that can’t connect
  - `dark`: dark mode
  - `wallets`: the wallet list (no click, so never first)
  - `lookalike`: the lookalike-address warning, with Send locked
  - `search`: Cmd+K search
  - `big-send`: 0.47% on a $12,000 send (still, so never first)
  - `bitcoin`: a BTC send, with the fee in the same transaction
  - `ledger`: connecting a Ledger over USB
  - `lock`: locking the app

  Pick an angle those scenes can prove. Never promise something on screen
  that isn’t in them.
- **No repeats:** the hook’s first line and the title’s first phrase must
  differ from the last 10 in `published.json`. The angle must differ from
  the last 3.

## 4. Write the script (you write it; no API key is needed)

Write `~/.goldfelty-social/daily/shorts/<slug>/spec.json`:

```json
{
  "premise": "one line: what the viewer learns",
  "hook": { "top": "5 WALLETS.", "bottom": "1 NUMBER.." },
  "title": "a stakes line, not the brand.. #Shorts",
  "description": "2–3 plain sentences of what the video shows. https://goldfelty.com",
  "comment_question": "How many wallets do you check in a week? Comment a number.",
  "beats": [
    { "kind": "demo", "text": "", "demo": "one-total", "say": "Four wallets. One number." },
    { "kind": "demo", "text": "Even the one that *can’t connect.*", "demo": "exodus", "say": "Even Exodus, which can’t connect. Paste the address, it counts." },
    { "kind": "type", "text": "Read-only. *Still counts.*", "demo": "none", "say": "Read-only. Still in your total." }
  ]
}
```

**Every beat has a `say` line: the voice-over.** The user won’t watch a
Short with no voice (2027-01-01).

- The first beat’s line is the hook, spoken: it starts on frame 0.
- At most 12 words per line, in short spoken bursts. Contractions are fine.
- It says what the screen shows, a little more than the on-screen text,
  never something else. The on-screen text is the short version of the
  line.
- The same facts rules apply to every spoken word.
- The maker makes the voice with Fish Audio, using the key in
  `~/.goldfelty-social/.env`. It stretches a beat to fit its line, and
  refuses a Short that runs past about 16.5 s: shorten the lines if it
  does.
- The music is picked automatically from `~/.goldfelty-social/music` (Pixabay
  tracks only), cut so its drop hits right after the spoken hook, and ducked
  under the voice. Never add other songs.

Rules (the maker refuses scripts that break the first five):

- **Hook:** two ALL-CAPS lines, at most about 28 characters each, with a
  concrete count or a dare. It has to be literally true.
- **Beat 1** is a demo with a click or a screen change (not `wallets` or `big-send`), and
  its text stays empty.
- **Length:** 12–14 seconds before the voice stretches it (up to about
  16.5 s with the voice). The payoff lands by about 5 s. No outro and no
  call to action on screen.
- **Title:** a stakes line. It never names Goldfelty or a version.
- **Description:** plain sentences, ending with the link. The maker puts the
  comment question on the first line itself.
- **Facts:** every claim comes from `facts-default.md`. No prices, returns or
  advice, no urgency, no invented numbers, no “audited”, no “signed”.
- **Not AI slop.** No “game-changer”, “revolutionary”, “unlock”, “seamless”,
  “dive in”, “in today’s world” or rocket emoji. Short, concrete, a bit
  dry. Read every line aloud; if it sounds like an ad, cut it.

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

- **Stills:** extract and look at frames at 0.1 s, 1 s, about 5 s and
  0.4 s into the card:
  `ffmpeg -ss <t> -i <mp4> -frames:v 1 <png>`.
  The hook must be readable on frame 0, the first action must land by
  about 1 s, and the card must read clearly.
- **Fix, don’t skip:** if something’s wrong, fix the spec and render again.
- **Size:** the upload must be under 10 MB. If the mp4 is bigger, run
  `ffmpeg -i in.mp4 -c:v libx264 -crf 26 -preset slow -c:a copy out.mp4`.

## 6. Upload in Studio (your own new tab, Goldfelty channel)

1. Go to Studio → Create → Upload videos. Send the mp4 with `file_upload`
   to the page’s file input; don’t click it.
2. Title and description: from the spec. The description is the comment
   question, a blank line, the description text, and this line:
   `Subscribe to join the Founding 100 (you’d be #<N+1>).`
   Last line: `Music: <track file name, without .mp3> (Pixabay)`. The track
   is in the render’s .json next to the mp4.
3. Settings: “No, it’s not made for kids”, not age-restricted, no paid
   promotion. Altered or synthetic content: **No** (it’s a recording of the
   real app). Tags: `crypto portfolio tracker, crypto wallet, metamask, phantom,
   ledger, self custody, desktop app, goldfelty,` and leave the rest as
   default.
4. Visibility **Public**, then Publish. Skip any custom-thumbnail step that
   asks for phone verification.
5. Check the Content tab: the Short is Public, with the right title.

Right after it’s live, post the comment question from Goldfelty under the
Short and try to pin it, as in step 1. If that fails, save the text as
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
