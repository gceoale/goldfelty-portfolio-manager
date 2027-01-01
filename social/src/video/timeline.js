// Turns a script into exact timings for beats, words and sound effects.
import { storyBeatSeconds } from './story.js';

// Inside a demo beat, seconds from its start. The player uses the same.
export const DEMO = {
  enter: 0.4, // window settles in
  focus: 1.05, // camera reaches the area of interest
  click: 1.7, // cursor clicks (demos with a click)
  swap: 1.5, // screens cross-fade (demos without one)
  after: 2.75, // camera reaches the result
};

// The hook beat (the first one) starts this far into its demo: frame 0 is
// the app already settled and sharp, and the click or screen change lands
// within a second (at 0.9 s or 0.7 s).
export const HOOK_LEAD = 0.8;
// How long the hook holds, with and without a click.
export const HOOK_HOLD = { click: 3.0, still: 2.5 };

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// "Every wallet. *One app.*" -> words, with the starred ones marked.
export function parseWords(text) {
  const out = [];
  let em = false;
  for (const raw of String(text).split(/\s+/).filter(Boolean)) {
    const opens = raw.startsWith('*');
    const closes = raw.endsWith('*') && raw.length > 1;
    if (opens) em = true;
    out.push({ w: raw.replace(/\*/g, ''), em });
    if (closes) em = false;
  }
  return out.filter((x) => x.w);
}

export function beatDuration(beat, demos) {
  if (['card', 'addresses', 'tx'].includes(beat.kind)) return storyBeatSeconds(beat);
  const n = parseWords(beat.text).length;
  if (beat.kind === 'type') return clamp(1.3 + 0.3 * n, 1.7, 3.4);
  if (beat.kind === 'demo' && beat.hook) return demos[beat.demo]?.click ? HOOK_HOLD.click : HOOK_HOLD.still;
  if (beat.kind === 'demo') return demos[beat.demo]?.click ? 3.8 : 3.2;
  return 3.0;
}

// voice: per beat, { file, seconds } for its spoken line, or nothing. A beat
// lasts at least as long as its line, plus a breath.
export const VOICE_START = { hook: 0.05, other: 0.12 };
export const VOICE_TAIL = 0.3;
// When, through an addresses beat, the fake's different middle lights up.
export const ADDRESS_REVEAL = 0.55;
// As the opening, the puzzle waits for its question to be asked first.
export const OPENING_REVEAL = 0.8;
export function revealAt(beat) {
  return beat.hook ? OPENING_REVEAL : ADDRESS_REVEAL;
}

export function buildTimeline(spec, demos, { voice = [] } = {}) {
  let t = 0;
  const beats = [];
  const sfx = [];
  const spoken = [];
  spec.beats.forEach((beat, i) => {
    const start = t;
    const said = voice[i];
    const speakAt = i === 0 ? VOICE_START.hook : VOICE_START.other;
    const dur = Math.max(beatDuration(beat, demos), said ? speakAt + said.seconds + VOICE_TAIL : 0);
    if (said) spoken.push({ file: said.file, start: start + speakAt, end: start + speakAt + said.seconds, text: beat.say || '' });
    if (beat.kind === 'card') sfx.push({ sfx: i === 0 ? 'pop' : 'whoosh', at: start + (i === 0 ? 0 : 0.05) });
    if (beat.kind === 'addresses') sfx.push({ sfx: 'pop', at: start + dur * revealAt(beat) });
    if (beat.kind === 'tx') sfx.push({ sfx: 'click', at: start + 0.35 });
    // A hook is two lines; the player draws them one above the other.
    const lines = beat.hook ? beat.hook.map(parseWords) : null;
    const words = lines ? lines.flat() : parseWords(beat.text);
    const lead = beat.kind === 'demo' && beat.hook ? HOOK_LEAD : 0;
    beats.push({ ...beat, index: i, start, end: start + dur, words, ...(lines ? { lines, lead } : {}), ...(beat.kind === 'addresses' ? { revealAt: revealAt(beat) } : {}) });
    if (beat.kind === 'type') sfx.push({ sfx: 'whoosh', at: start });
    if (beat.kind === 'demo') {
      // The hook beat has no entrance, so no whoosh for it.
      if (!lead) sfx.push({ sfx: 'whoosh', at: start + 0.35 });
      const d = demos[beat.demo];
      if (d?.click) sfx.push({ sfx: 'click', at: start + DEMO.click - lead });
      else if (d && d.from !== d.to) sfx.push({ sfx: 'pop', at: start + DEMO.swap - lead });
    }
    if (beat.kind === 'end') sfx.push({ sfx: 'chime', at: start + 0.2 });
    t += dur;
  });
  // The sub-ask sits where retention is already spent: the loop point.
  if (Number.isInteger(spec.army) && spec.army >= 0) {
    const army = Math.min(spec.army, FOUNDING_SLOTS);
    beats.push({ kind: 'founding', index: beats.length, start: t, end: t + FOUNDING_SECONDS, army: spec.army, filled: army, words: [] });
    sfx.push({ sfx: 'chime', at: t + 0.1 });
    t += FOUNDING_SECONDS;
  }
  // The music's drop hits in the gap right after the spoken hook, at full
  // level, as the payoff comes on screen; with no voice, where beat 2 starts.
  const dropAt = spoken[0] ? spoken[0].end + 0.1 : beats[1]?.start ?? 0;
  return { duration: t, beats, sfx, lines: spoken, dropAt, demo: DEMO, story: spec.format === 'story', reveal: ADDRESS_REVEAL };
}

// "Founding 100": every subscriber is one gold dot (the logo's dot) in a
// grid of 100, and the next slot glows. Symbolic only.
export const FOUNDING_SLOTS = 100;
export const FOUNDING_SECONDS = 1.6;

// When the first action (click or screen change) lands, in seconds from the
// start, or null if the first beat has none.
export function firstActionAt(timeline, demos) {
  const b = timeline.beats[0];
  const d = b?.kind === 'demo' ? demos[b.demo] : null;
  if (!d) return null;
  if (d.click) return b.start + DEMO.click - (b.lead || 0);
  if (d.from !== d.to) return b.start + DEMO.swap - (b.lead || 0);
  return null;
}
