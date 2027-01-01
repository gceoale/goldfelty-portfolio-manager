// Writes a Short's script, then has a tough editor judge it.
//
// A Short is a handful of beats: real moments in the app with a cursor and
// camera moves, and kinetic type on the brand background. No characters, no
// narration. It opens on a two-line capitals hook over the real app, the
// payoff lands by 5 seconds, and it cuts with no outro so it loops.
import { normalizeStory } from './story.js';
import { callClaude } from '../generate.js';
import { hookProblems, isRepeatHook, isRepeatTitle, questionProblems, titlePhrase } from '../hook.js';
import { DEMOS, DEMO_NAMES, demosForPrompt } from './demos.js';
import { beatDuration } from './timeline.js';

// No end card: a Short cuts on its last beat and loops back to frame 0.
export const KINDS = ['type', 'demo'];
export const MAX_WORDS = 9;
export const MAX_SAY_WORDS = 12;
export const MIN_SECONDS = 12;
export const MAX_SECONDS = 14;
const str = { type: 'string' };

export const SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['premise', 'hook', 'title', 'description', 'comment_question', 'beats'],
  properties: {
    premise: str,
    hook: {
      type: 'object',
      additionalProperties: false,
      required: ['top', 'bottom'],
      properties: { top: str, bottom: str },
    },
    title: str,
    description: str,
    comment_question: str,
    beats: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'text', 'demo'],
        properties: {
          kind: { type: 'string', enum: KINDS },
          text: str,
          demo: { type: 'string', enum: ['none', ...DEMO_NAMES] },
        },
      },
    },
  },
};

export const WRITER_SYSTEM = `You write the copy for short vertical videos (YouTube Shorts, ${MIN_SECONDS} to ${MAX_SECONDS} seconds) for Goldfelty, a free desktop app that shows all of someone's crypto wallets in one place and lets them send from one screen while their own wallet approves everything.

The look is a premium product film: the real app with a cursor and smooth camera moves, and big serif type on a warm off-white background. There are no characters and no voice-over. Think of the best Apple, Arc or Linear ads: the joke is in the writing and the edit.

Voice: dry, observational, quietly confident. One true, specific, slightly painful observation about life with many crypto wallets, then the app resolves it. Wit over puns. Understatement over hype. Never "game-changer", "unlock", "seamless", "revolutionize", "level up", emojis, exclamation marks or rhetorical "Imagine if...".

The hook: two short lines in ALL CAPS ("top" and "bottom", at most 5 words and 28 characters each). It sits big at the top of the very first frame, over a clear, sharp shot of the real app, and stays about 2.5 seconds.
- It promises a concrete outcome the video then shows, ideally with a count or a dare: "SEND TO THIS ADDRESS." / "I DARE YOU.." (then the lookalike-address warning appears), "5 WALLETS." / "1 NUMBER..", "WRONG NETWORK?" / "IT SWITCHES FIRST..".
- Not a picture-phrase without stakes ("A CALM DASHBOARD.").
- The stake must be literally true, and any claim about Goldfelty must come from the facts sheet or what the demo really shows. Concrete stakes are fine; urgency, fear-mongering and price talk are not.
- Don't open with the first line of any hook in <recent_hooks>.

Shape (${MIN_SECONDS} to ${MAX_SECONDS} seconds, 3 to 5 beats, in order):
- Beat 1 is a demo with a click or a screen change, which lands within about 1 second. Its text is replaced by the hook, so leave it empty. No title card, logo or type beat in the first 3 seconds.
- The payoff (the feature visibly doing its thing) lands by about 5 seconds, usually in beat 2, and holds about a second.
- Then a beat or two more, and it cuts. No outro, no sign-off, no call to action, no question on screen: the last frame loops back to the first.

Beats:
- type: one line of big type on its own. At most ${MAX_WORDS} words.
- demo: a real moment in the app (pick it in "demo"), with one short line above it. At most ${MAX_WORDS} words. The line should land a beat against what's shown, not describe it.
Wrap one or two words per line in *asterisks* for gold italic emphasis; that's where the eye lands, so put it on the punch. Not in the hook.
Use 2 to 4 demos per video. "demo" is "none" for type beats. The first demo lasts 2.5 to 3 seconds, other demos 3 to 4, a type beat about 2.

Real moments you can show:
${demosForPrompt()}
They show demo wallets; never imply they are anyone's real money.

Honesty: every claim about Goldfelty must come from the facts sheet. No price predictions, returns or investment advice. Don't mock real people or other companies.

Title: at most 70 characters, ending with " #Shorts". A stakes line, like "This address looks like yours.. #Shorts": never the brand name or a version number. Its first phrase must differ from every title in <recent_titles>.
Description: one sentence plus https://goldfelty.com. The comment question is put above it for you.

Comment question: one genuine question that viewers can answer in a word or a number, like "How many wallets do you check in a week? Comment a number." It goes as the first line of the description and as the first comment, never on screen. Ask only what we'd really want to know; no "like if you agree", no asking people to tag anyone, no links.`;

export function writerPrompt({ facts, recentPremises, recentHooks = [], recentTitles = [], lessons, feedback, format }) {
  const list = (xs) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '(none yet)');
  return `<facts>
${facts}
</facts>

<recent_videos>
${list(recentPremises)}
</recent_videos>

<recent_hooks>
${list(recentHooks)}
</recent_hooks>

<recent_titles>
${list(recentTitles)}
</recent_titles>
${lessons ? `\n<how_recent_videos_did>\n${lessons}\n</how_recent_videos_did>\n` : ''}
Write one new video whose observation is different from the recent ones${format ? ` (angle: ${format})` : ''}.${feedback ? `\n\nA previous draft was turned down. The editor's notes, fix these:\n${feedback}` : ''}`;
}

export const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['funny', 'hook', 'premium', 'accurate', 'publish', 'notes'],
  properties: {
    funny: { type: 'integer' },
    hook: { type: 'integer' },
    premium: { type: 'integer' },
    accurate: { type: 'boolean' },
    publish: { type: 'boolean' },
    notes: str,
  },
};

const REVIEW_SYSTEM = `You are the creative director and fact checker for Goldfelty's YouTube Shorts: real app footage and big serif type, no characters, no voice. A video you approve is published automatically, so be hard to please.

Score 1 to 10:
- funny: does the copy earn a smile or a "ha, true"? Generic, punny or sales-y copy scores low.
- hook: would the two-line capitals hook over the first frame stop someone scrolling? Does it promise a concrete outcome (a count or a dare), not a picture-phrase? Does the first click or screen change land within a second, and the payoff by about 5 seconds? Is the title a stakes line rather than the brand or a version?
- premium: does it read like a top-tier brand ad? Anything that smells of AI-written marketing ("unlock", "seamless", "game-changer", hype, filler, explaining the joke, more than 9 words on a line) scores 4 or less.
accurate: false if anything about Goldfelty isn't supported by the facts sheet, if the hook's stake isn't literally true or stretches a fact (that is clickbait), if it uses urgency, fear or price talk, gives financial advice or price predictions, or mocks real people or companies. The comment question must be a genuine question, not bait.
publish: true only if funny >= 7, hook >= 7, premium >= 8 and accurate.
notes: the specific changes that would make it sharper.`;

export async function reviewSpec(client, { config, facts, spec }) {
  return callClaude(client, {
    model: config.model,
    effort: 'high',
    system: REVIEW_SYSTEM,
    prompt: `<facts>\n${facts}\n</facts>\n\n<video_script>\n${JSON.stringify(spec, null, 2)}\n</video_script>`,
    schema: REVIEW_SCHEMA,
  });
}

export function wordCount(text) {
  return String(text).replace(/\*/g, '').split(/\s+/).filter(Boolean).length;
}

function hookLines(hook) {
  const raw = Array.isArray(hook) ? hook : [hook?.top, hook?.bottom];
  return raw.map((l) => String(l || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim());
}

export function specSeconds(beats) {
  return beats.reduce((t, b) => t + beatDuration(b, DEMOS), 0);
}

// Titles are a stakes line, not the brand or a version number.
export function titleProblems(title) {
  const t = String(title || '').replace(/#\w+/g, '').trim();
  if (!t) return ['The title is empty.'];
  const out = [];
  if (/goldfelty/i.test(t)) out.push('The title names the brand; make it a stakes line.');
  if (/\bv?\d+\.\d+(\.\d+)?\b/.test(t)) out.push('The title names a version; make it a stakes line.');
  return out;
}

// Fixes what a model can get slightly wrong, and refuses what can't be fixed.
// The errors are written for the writer: they go back to it as notes.
export function normalizeSpec(spec) {
  if (spec.format === 'story') return { ...normalizeStory(spec, { titleProblems }), army: armyCount(spec.army) };
  const hook = hookLines(spec.hook);
  const hookIssues = hookProblems(hook);
  if (hookIssues.length) throw new Error(hookIssues.join(' '));
  const commentQuestion = String(spec.commentQuestion ?? spec.comment_question ?? '').replace(/\s+/g, ' ').trim();
  const questionIssues = questionProblems(commentQuestion);
  if (questionIssues.length) throw new Error(questionIssues.join(' '));
  const title = String(spec.title || '').replace(/[<>*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const titleIssues = titleProblems(title);
  if (titleIssues.length) throw new Error(titleIssues.join(' '));

  // End cards from older scripts are dropped: the Short cuts and loops.
  let beats = (spec.beats || [])
    .filter((b) => KINDS.includes(b.kind))
    .map((b) => ({
      kind: b.kind,
      text: String(b.text || '').replace(/\s+/g, ' ').trim(),
      demo: b.kind === 'demo' && DEMO_NAMES.includes(b.demo) ? b.demo : 'none',
      // The voice-over for this beat, spoken from its start.
      ...(b.say ? { say: String(b.say).replace(/[*<>]/g, '').replace(/\s+/g, ' ').trim() } : {}),
    }))
    .filter((b) => b.kind !== 'demo' || b.demo !== 'none');
  // Frame 0 is the real app under the hook.
  if (beats[0]?.kind !== 'demo') throw new Error('The first beat must be a demo, under the hook: no title card first.');
  const first = DEMOS[beats[0].demo];
  if (!first.click && first.from === first.to) {
    throw new Error(`The first beat needs a click or a screen change within a second; "${beats[0].demo}" has neither.`);
  }
  beats[0] = { ...beats[0], text: hook.join(' '), hook };
  beats = beats.filter((b) => b.text);
  if (beats.length < 2) throw new Error('The script is too short.');
  if (beats.some((b) => wordCount(b.text) > MAX_WORDS + 3)) throw new Error('A line is far too long.');
  if (beats.some((b) => b.say && wordCount(b.say) > MAX_SAY_WORDS)) throw new Error(`A spoken line is over ${MAX_SAY_WORDS} words; Shorts talk in short bursts.`);
  // Too long: drop beats from the end, keeping the hook and the payoff.
  while (beats.length > 2 && specSeconds(beats) > MAX_SECONDS) beats.pop();
  const seconds = specSeconds(beats);
  if (seconds < MIN_SECONDS || seconds > MAX_SECONDS) {
    throw new Error(`The video runs ${seconds.toFixed(1)} seconds; it needs ${MIN_SECONDS} to ${MAX_SECONDS}. Add or drop a beat.`);
  }

  // The comment question is the description's first line (and the first comment).
  let description = String(spec.description || '').replace(/[<>*]/g, '').trim();
  if (description.startsWith(commentQuestion)) description = description.slice(commentQuestion.length).trim();
  if (!description.includes('goldfelty.com')) description = `${description}\n\nhttps://goldfelty.com`.trim();
  return {
    premise: String(spec.premise || ''),
    hook,
    title,
    description: `${commentQuestion}\n\n${description}`,
    commentQuestion,
    beats,
    army: armyCount(spec.army),
  };
}

// The subscriber count for the "Founding 100" card at the loop point, read
// from Studio just before the render. Null (no card) unless it's a real
// whole number.
export function armyCount(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export async function writeVideo(
  client,
  { config, facts, recentPremises = [], recentHooks = [], recentTitles = [], lessons = '', format = '', log = () => {} },
) {
  let feedback = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const raw = await callClaude(client, {
      model: config.model,
      effort: 'high',
      system: WRITER_SYSTEM,
      prompt: writerPrompt({ facts, recentPremises, recentHooks, recentTitles, lessons, feedback, format }),
      schema: SPEC_SCHEMA,
    });
    let spec;
    try {
      spec = normalizeSpec(raw);
    } catch (err) {
      feedback = err.message;
      continue;
    }
    // A hook or title that opens like one of the last 10 is written again.
    if (isRepeatHook(spec.hook, recentHooks)) {
      feedback = `The hook’s first line “${spec.hook[0]}” was used in the last ${recentHooks.length} posts. Write a new hook.`;
      continue;
    }
    if (isRepeatTitle(spec.title, recentTitles)) {
      feedback = `The title opens like a recent one (“${titlePhrase(spec.title)}”). Write a new title.`;
      continue;
    }
    const review = await reviewSpec(client, { config, facts, spec });
    log(`Script "${spec.premise}": funny ${review.funny}, hook ${review.hook}, premium ${review.premium}${review.accurate ? '' : ', not accurate'}`);
    if (review.publish && review.accurate && review.funny >= 7 && review.hook >= 7 && review.premium >= 8) return { spec, review };
    feedback = review.notes;
  }
  throw new Error('Three scripts in a row weren’t good enough; trying again later.');
}
