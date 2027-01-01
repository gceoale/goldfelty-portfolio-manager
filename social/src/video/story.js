// The story format: a true crypto-theft story in 20–32 seconds, told with big
// numbers, a lookalike-address puzzle, time jumps and a rebuilt transaction,
// then what Goldfelty does about it, shown in the real app.
//
// Every fact comes from at least two reputable sources listed in the script,
// and the Goldfelty part only claims what the app really does.
import { hookProblems, questionProblems } from '../hook.js';
import { DEMOS, DEMO_NAMES } from './demos.js';

export const STORY_KINDS = ['card', 'addresses', 'tx', 'type', 'demo'];
export const STORY_MIN_SECONDS = 18;
export const STORY_MAX_SECONDS = 32;
export const STORY_MAX_SAY_WORDS = 16;

const clean = (s, n = 200) => String(s ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const words = (s) => String(s).replace(/\*/g, '').split(/\s+/).filter(Boolean).length;

// Seconds a story beat holds before the voice stretches it.
export function storyBeatSeconds(beat) {
  if (beat.kind === 'card') return beat.hook ? 2.4 : 2.0;
  if (beat.kind === 'addresses') return beat.hook ? 3.0 : 3.4;
  if (beat.kind === 'tx') return 3.0;
  if (beat.kind === 'demo') return DEMOS[beat.demo]?.click ? 3.8 : 3.2;
  return Math.min(3.4, Math.max(1.7, 1.3 + 0.3 * words(beat.text || '')));
}

// Two addresses that share their start and end: the poisoner's trick.
export function addressProblems(real, fake) {
  const out = [];
  if (!real || !fake) return ['An addresses beat needs a real and a fake address.'];
  if (real === fake) out.push('The two addresses are identical.');
  if (real.slice(0, 6).toLowerCase() !== fake.slice(0, 6).toLowerCase() || real.slice(-4).toLowerCase() !== fake.slice(-4).toLowerCase()) {
    out.push('A lookalike shares the first 6 and last 4 characters with the real address.');
  }
  return out;
}

export function normalizeStory(spec, { titleProblems }) {
  const hook = (Array.isArray(spec.hook) ? spec.hook : [spec.hook?.top, spec.hook?.bottom]).map((l) => clean(l, 40).replace(/\*/g, ''));
  const problems = [...hookProblems(hook)];
  const commentQuestion = clean(spec.commentQuestion ?? spec.comment_question);
  problems.push(...questionProblems(commentQuestion));
  const title = clean(spec.title, 100).replace(/\*/g, '');
  problems.push(...titleProblems(title));
  const sources = (spec.sources || []).map((s) => String(s).trim()).filter((s) => /^https:\/\/\S+$/.test(s));
  if (sources.length < 2) problems.push('A story needs at least two https sources for its facts.');

  const beats = (spec.beats || [])
    .filter((b) => STORY_KINDS.includes(b.kind))
    .map((b) => {
      const beat = { kind: b.kind, text: clean(b.text, 120) };
      if (b.say) beat.say = clean(b.say).replace(/\*/g, '');
      if (b.kind === 'card') beat.big = clean(b.big, 24);
      if (b.kind === 'addresses') Object.assign(beat, { real: clean(b.real, 64), fake: clean(b.fake, 64) });
      if (b.kind === 'tx') Object.assign(beat, { amount: clean(b.amount, 32), to: clean(b.to, 64), when: clean(b.when, 32), status: clean(b.status, 40) });
      if (b.kind === 'demo') beat.demo = DEMO_NAMES.includes(b.demo) ? b.demo : 'none';
      return beat;
    })
    .filter((b) => b.kind !== 'demo' || b.demo !== 'none');

  // The opening is the hook: a number card, or (what the niche rewards) the
  // lookalike puzzle itself, visible on frame 0 under the two hook lines.
  if (beats[0]?.kind === 'card') beats[0] = { ...beats[0], hook, big: hook[0], text: beats[0].text || hook[1] };
  else if (beats[0]?.kind === 'addresses') beats[0] = { ...beats[0], hook, text: beats[0].text || hook.join(' ') };
  else problems.push('A story opens on its hook: a card with the number, or the addresses puzzle.');
  if (!beats.some((b) => b.kind === 'demo')) problems.push('A story ends on what Goldfelty does: it needs a demo beat of the real app.');
  for (const b of beats.filter((x) => x.kind === 'addresses')) problems.push(...addressProblems(b.real, b.fake));
  for (const b of beats.filter((x) => x.kind === 'tx')) if (!b.amount) problems.push('A tx beat needs its amount.');
  if (beats.some((b) => b.say && words(b.say) > STORY_MAX_SAY_WORDS)) problems.push(`A spoken line is over ${STORY_MAX_SAY_WORDS} words.`);
  if (beats.some((b) => !b.say)) problems.push('Every beat of a story is spoken: each needs a say line.');
  const seconds = beats.reduce((t, b) => t + storyBeatSeconds(b), 0);
  if (seconds > STORY_MAX_SECONDS) problems.push(`The story runs ${seconds.toFixed(1)} s before the voice; keep it under ${STORY_MAX_SECONDS}.`);
  if (problems.length) throw new Error(problems.join(' '));

  let description = clean(spec.description, 900);
  if (description.startsWith(commentQuestion)) description = description.slice(commentQuestion.length).trim();
  if (!description.includes('goldfelty.com')) description = `${description}\n\nhttps://goldfelty.com`.trim();
  description = `${commentQuestion}\n\n${description}\n\nSources:\n${sources.join('\n')}`;
  return { format: 'story', premise: clean(spec.premise), hook, title, description, commentQuestion, beats, sources };
}
