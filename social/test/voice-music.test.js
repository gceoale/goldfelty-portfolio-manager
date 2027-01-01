// The voice-over and the music cut to its drop.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpHome } from './helpers.js';
import { normalizeConfig } from '../src/config.js';
import { findFfmpeg } from '../src/video/render.js';
import { fishKey, speak, voiceCacheKey, finishFilter, VOICE } from '../src/video/voice.js';
import { loadTracks, pickTrack, musicStart, duckExpression } from '../src/video/music.js';
import { buildTimeline, VOICE_START, VOICE_TAIL } from '../src/video/timeline.js';
import { normalizeSpec, MAX_SAY_WORDS } from '../src/video/script.js';
import { DEMOS } from '../src/video/demos.js';
import { SAMPLE } from '../src/video/make.js';

const home = tmpHome();
const ffmpeg = await findFfmpeg(normalizeConfig({}));
const sample = () => JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));

test('the key comes from the environment first, then ~/.goldfelty-social/.env', () => {
  const file = path.join(home, '.env');
  fs.writeFileSync(file, 'OTHER=1\nFISH_API_KEY=from-file\n');
  assert.equal(fishKey({ FISH_API_KEY: 'from-env' }, file), 'from-env');
  assert.equal(fishKey({}, file), 'from-file');
  assert.equal(fishKey({}, path.join(home, 'missing')), '');
});

test('cached takes are keyed by text and voice; the finish trims, speeds up and levels', () => {
  assert.equal(voiceCacheKey('Hi.', VOICE), voiceCacheKey('Hi.', VOICE));
  assert.notEqual(voiceCacheKey('Hi.', VOICE), voiceCacheKey('Hi!', VOICE));
  assert.notEqual(voiceCacheKey('Hi.', VOICE), voiceCacheKey('Hi.', { ...VOICE, voiceId: 'other' }));
  const f = finishFilter(1.15);
  assert.match(f, /start_silence=0\.06/);
  assert.match(f, /atempo=1\.15/);
  assert.match(f, /loudnorm/);
});

test('speak asks Fish Audio once per line, then reuses the take', { skip: !ffmpeg && 'no ffmpeg' }, async () => {
  const tone = path.join(home, 'tone.wav');
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1.5', '-ar', '44100', tone]);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, arrayBuffer: async () => fs.readFileSync(tone) };
  };
  const cacheDir = path.join(home, 'voice');
  const a = await speak('Check every character.', { key: 'k', ffmpeg, cacheDir, fetchImpl });
  const b = await speak('Check every character.', { key: 'k', ffmpeg, cacheDir, fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.fish.audio/v1/tts');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer k');
  assert.equal(JSON.parse(calls[0].init.body).reference_id, VOICE.voiceId);
  assert.equal(a.file, b.file);
  // Sped up: 1.5 s of tone at 1.15x.
  assert.ok(Math.abs(a.seconds - 1.5 / VOICE.speed) < 0.1, `${a.seconds}`);
  await assert.rejects(speak('No key, no take.', { key: '', ffmpeg, cacheDir, fetchImpl }), /Fish Audio key/);
});

test('a refusal from Fish Audio is an error, not a silent Short', { skip: !ffmpeg && 'no ffmpeg' }, async () => {
  const fetchImpl = async () => ({ ok: false, status: 402 });
  await assert.rejects(speak('Refused.', { key: 'k', ffmpeg, cacheDir: path.join(home, 'voice2'), fetchImpl }), /refused.*402/);
});

test('spoken lines are short, and kept through the script', () => {
  const spec = sample();
  spec.beats[0].say = 'Four wallets. One number.';
  assert.equal(normalizeSpec(spec).beats[0].say, 'Four wallets. One number.');
  spec.beats[0].say = Array.from({ length: MAX_SAY_WORDS + 1 }, () => 'word').join(' ');
  assert.throws(() => normalizeSpec(spec), /spoken line/);
});

test('a long line stretches its beat, and the drop lands just after the spoken hook', () => {
  const spec = normalizeSpec(sample());
  const plain = buildTimeline(spec, DEMOS);
  const voice = [{ file: 'a.wav', seconds: 5 }, null, { file: 'c.wav', seconds: 0.5 }];
  const tl = buildTimeline(spec, DEMOS, { voice });
  assert.equal(tl.lines.length, 2);
  assert.equal(tl.lines[0].start, VOICE_START.hook);
  const first = tl.beats[0];
  assert.ok(Math.abs(first.end - (VOICE_START.hook + 5 + VOICE_TAIL)) < 1e-9, 'the hook beat waits for its line');
  const len = (b) => b.end - b.start;
  assert.ok(Math.abs(len(tl.beats[2]) - len(plain.beats[2])) < 1e-9, 'a short line changes nothing');
  assert.ok(Math.abs(tl.dropAt - (tl.lines[0].end + 0.1)) < 1e-9);
  assert.equal(plain.dropAt, plain.beats[1].start, 'with no voice, the drop is where beat 2 starts');
});

test('tracks come from tracks.json, rotate by seed, and skip recent ones', () => {
  const dir = path.join(home, 'music');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['a.mp3', 'b.mp3']) fs.writeFileSync(path.join(dir, f), '');
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify({ tracks: [
    { file: 'a.mp3', drops: [40] },
    { file: 'b.mp3', drops: [12, 30] },
    { file: 'gone.mp3', drops: [5] },
    { file: 'a.mp3', drops: [] },
  ] }));
  const tracks = loadTracks(dir);
  assert.deepEqual(tracks.map((t) => t.file), ['a.mp3', 'b.mp3']);
  assert.deepEqual(pickTrack(tracks, 'x'), pickTrack(tracks, 'x'));
  assert.equal(pickTrack(tracks, 'x', ['a.mp3']).name, 'b.mp3');
  assert.equal(pickTrack(tracks, 'x', ['a.mp3']).drop, 12);
  assert.equal(pickTrack(tracks, 'x', ['a.mp3', 'b.mp3']) !== null, true, 'all recent: still picks one');
  assert.equal(pickTrack([], 'x'), null);
  assert.deepEqual(loadTracks(path.join(home, 'nothing')), []);
});

test('the track starts so its drop lands on time, and ducks under the voice', () => {
  assert.equal(musicStart(58.68, 2.5), 56.18);
  assert.equal(musicStart(1, 2.5), 0);
  assert.equal(duckExpression([]), '0.34');
  const e = duckExpression([{ start: 0.05, end: 2.3 }, { start: 3.1, end: 6 }]);
  assert.equal(e, 'if(between(t,0.050,2.300)+between(t,3.100,6.000),0.11,0.34)');
});
