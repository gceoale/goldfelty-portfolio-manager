// The "Founding 100" sub-ask at the loop point of a Short.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildTimeline, FOUNDING_SECONDS, FOUNDING_SLOTS } from '../src/video/timeline.js';
import { normalizeSpec, armyCount, MAX_SECONDS } from '../src/video/script.js';
import { DEMOS } from '../src/video/demos.js';
import { SAMPLE } from '../src/video/make.js';

const sample = () => JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));

test('armyCount takes only real whole numbers', () => {
  assert.equal(armyCount(0), 0);
  assert.equal(armyCount('12'), 12);
  assert.equal(armyCount(undefined), null);
  assert.equal(armyCount(''), null);
  assert.equal(armyCount(-1), null);
  assert.equal(armyCount(3.5), null);
  assert.equal(armyCount('lots'), null);
});

test('without a count there is no card, and the Short is unchanged', () => {
  const spec = normalizeSpec(sample());
  assert.equal(spec.army, null);
  const tl = buildTimeline(spec, DEMOS);
  assert.ok(!tl.beats.some((b) => b.kind === 'founding'));
  assert.ok(tl.duration <= MAX_SECONDS);
});

test('with a count, the card is the last beat, right at the loop point', () => {
  const plain = buildTimeline(normalizeSpec(sample()), DEMOS);
  const tl = buildTimeline(normalizeSpec({ ...sample(), army: 0 }), DEMOS);
  const last = tl.beats.at(-1);
  assert.equal(last.kind, 'founding');
  assert.equal(last.army, 0);
  assert.equal(last.filled, 0);
  assert.equal(last.start, plain.duration);
  assert.equal(tl.duration, plain.duration + FOUNDING_SECONDS);
  // Still a short Short, with the card.
  assert.ok(tl.duration <= MAX_SECONDS + FOUNDING_SECONDS);
});

test('past 100 the grid stays full, but the real number is kept', () => {
  const tl = buildTimeline(normalizeSpec({ ...sample(), army: 250 }), DEMOS);
  const last = tl.beats.at(-1);
  assert.equal(last.army, 250);
  assert.equal(last.filled, FOUNDING_SLOTS);
});
