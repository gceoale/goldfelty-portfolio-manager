// The story format: true theft stories, sourced, ending on the real app.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeSpec } from '../src/video/script.js';
import { addressProblems, storyBeatSeconds, STORY_MAX_SECONDS, STORY_MAX_SAY_WORDS } from '../src/video/story.js';
import { buildTimeline, ADDRESS_REVEAL } from '../src/video/timeline.js';
import { DEMOS } from '../src/video/demos.js';

const SAMPLE = fileURLToPath(new URL('../src/video/story-sample.json', import.meta.url));
const sample = () => JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));

test('the sample story passes, opens on its hook card and keeps its sources', () => {
  const s = normalizeSpec(sample());
  assert.equal(s.format, 'story');
  assert.equal(s.beats[0].kind, 'card');
  assert.deepEqual(s.beats[0].hook, ['$50,000,000', 'ONE COPY. ONE PASTE.']);
  assert.equal(s.beats[0].big, '$50,000,000');
  assert.ok(s.sources.length >= 2);
  assert.match(s.description, /^Would you have caught the fake\? YES or NO\?/);
  assert.match(s.description, /Sources:\nhttps:\/\//);
  assert.match(s.description, /goldfelty\.com/);
  assert.equal(s.army, null);
  assert.equal(normalizeSpec({ ...sample(), army: 4 }).army, 4);
});

test('a story needs two sources, a voice on every beat, and the real app at the end', () => {
  const noSources = { ...sample(), sources: ['https://example.com/a'] };
  assert.throws(() => normalizeSpec(noSources), /two https sources/);
  const httpOnly = { ...sample(), sources: ['http://a.example/x', 'http://b.example/y'] };
  assert.throws(() => normalizeSpec(httpOnly), /two https sources/);
  const silent = sample();
  delete silent.beats[2].say;
  assert.throws(() => normalizeSpec(silent), /each needs a say line/);
  const noApp = sample();
  noApp.beats = noApp.beats.filter((b) => b.kind !== 'demo');
  assert.throws(() => normalizeSpec(noApp), /demo beat of the real app/);
  const noHook = sample();
  noHook.beats[0] = { kind: 'type', text: 'It was late.', say: 'It was late.' };
  assert.throws(() => normalizeSpec(noHook), /opens on its hook/);
  const long = sample();
  long.beats[1].say = Array.from({ length: STORY_MAX_SAY_WORDS + 1 }, () => 'word').join(' ');
  assert.throws(() => normalizeSpec(long), /over 16 words/);
  const brand = { ...sample(), title: 'Goldfelty stopped a $50M theft' };
  assert.throws(() => normalizeSpec(brand), /names the brand/);
});

test('a lookalike shares the first 6 and last 4 characters, and isn’t the same address', () => {
  const real = '0x7Be1a4C09d2E5f81B3c7D60e94aF2b58C1d39F2c';
  assert.deepEqual(addressProblems(real, '0x7Be13Dd71fE0a2c94B6e18F5d03Ab7C2e9a49F2c'), []);
  assert.match(addressProblems(real, real).join(' '), /identical/);
  assert.match(addressProblems(real, '0x9999a4C09d2E5f81B3c7D60e94aF2b58C1d39F2c').join(' '), /first 6/);
  assert.match(addressProblems(real, '').join(' '), /real and a fake/);
});

test('story beats have their own lengths, and the timeline knows it’s a story', () => {
  assert.equal(storyBeatSeconds({ kind: 'card', hook: ['A', 'B'] }), 2.4);
  assert.equal(storyBeatSeconds({ kind: 'addresses' }), 3.4);
  const spec = normalizeSpec(sample());
  const tl = buildTimeline(spec, DEMOS);
  assert.equal(tl.story, true);
  assert.equal(tl.reveal, ADDRESS_REVEAL);
  assert.ok(tl.duration <= STORY_MAX_SECONDS);
  assert.ok(tl.sfx.some((e) => e.sfx === 'pop' && e.at === 0), 'the hook lands with a hit');
  const addr = tl.beats.find((b) => b.kind === 'addresses');
  assert.ok(tl.sfx.some((e) => Math.abs(e.at - (addr.start + (addr.end - addr.start) * ADDRESS_REVEAL)) < 1e-9), 'and the reveal with another');
});

test('a story can open on the addresses puzzle, revealed only after its question', async () => {
  const { revealAt, OPENING_REVEAL, ADDRESS_REVEAL } = await import('../src/video/timeline.js');
  const spec = sample();
  const addr = spec.beats.find((b) => b.kind === 'addresses');
  spec.beats = [addr, ...spec.beats.filter((b) => b !== addr && b.kind !== 'card' || b === spec.beats[1])];
  spec.hook = { top: 'ONE OF THESE', bottom: 'STOLE $50,000,000' };
  const s = normalizeSpec(spec);
  assert.equal(s.beats[0].kind, 'addresses');
  assert.deepEqual(s.beats[0].hook, ['ONE OF THESE', 'STOLE $50,000,000']);
  assert.equal(revealAt(s.beats[0]), OPENING_REVEAL);
  assert.equal(revealAt({ kind: 'addresses' }), ADDRESS_REVEAL);
  const tl = buildTimeline(s, DEMOS);
  assert.equal(tl.beats[0].revealAt, OPENING_REVEAL);
});
