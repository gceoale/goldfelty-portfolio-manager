import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpHome, makeTestDeps, freshToken } from './helpers.js';
import { normalizeConfig } from '../src/config.js';
import { parseWords, buildTimeline, firstActionAt, DEMO, HOOK_LEAD } from '../src/video/timeline.js';
import { normalizeSpec, writeVideo, specSeconds, SPEC_SCHEMA, MAX_WORDS, MIN_SECONDS, MAX_SECONDS } from '../src/video/script.js';
import { DEMOS, DEMO_NAMES, loadAssets } from '../src/video/demos.js';
import { findFfmpeg, makeSfx, makeBed, mixAudio, playerHtml, launch } from '../src/video/render.js';
import { makeVideo, SAMPLE, videoHistory } from '../src/video/make.js';
import { saveQueue, loadQueue } from '../src/queue.js';
import { autopilotStep, saveState, loadState } from '../src/autopilot.js';
import * as app from '../src/app.js';

const home = tmpHome();
fs.writeFileSync(path.join(home, 'facts.md'), 'Goldfelty is a free desktop app.');
const sample = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
const config = normalizeConfig({});
const ffmpeg = await findFfmpeg(config);
let canPlay = true;
try {
  await (await launch()).close();
} catch {
  canPlay = false;
}

function seconds(file) {
  let err = '';
  try {
    execFileSync(ffmpeg, ['-hide_banner', '-i', file], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    err = String(e.stderr);
  }
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(err);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

test('emphasis: starred words are marked, across two words too', () => {
  assert.deepEqual(parseWords('Every wallet. *One app.*'), [
    { w: 'Every', em: false },
    { w: 'wallet.', em: false },
    { w: 'One', em: true },
    { w: 'app.', em: true },
  ]);
  assert.deepEqual(parseWords('a *b* c').map((x) => x.em), [false, true, false]);
});

test('the timeline runs beats back to back, with sound on the cuts and clicks', () => {
  const spec = normalizeSpec(sample);
  const tl = buildTimeline(spec, DEMOS);
  for (let i = 1; i < tl.beats.length; i++) assert.equal(tl.beats[i].start, tl.beats[i - 1].end);
  assert.ok(tl.duration >= MIN_SECONDS && tl.duration <= MAX_SECONDS, `got ${tl.duration}s`);
  const exodus = tl.beats.find((b) => b.demo === 'exodus');
  assert.ok(tl.sfx.some((e) => e.sfx === 'click' && Math.abs(e.at - (exodus.start + DEMO.click)) < 1e-9));
  assert.ok(tl.sfx.some((e) => e.sfx === 'pop'), 'a swap without a click pops');
  assert.equal(tl.sfx.filter((e) => e.sfx === 'chime').length, 0, 'no end card, no chime');
});

test('the hook format: hook over the app on frame 0, first action within a second, payoff by 5 s, no outro', () => {
  const tl = buildTimeline(normalizeSpec(sample), DEMOS);
  const [hook, payoff] = tl.beats;
  assert.equal(hook.kind, 'demo');
  assert.deepEqual(hook.lines.map((l) => l.map((x) => x.w).join(' ')), ['4 WALLETS.', '1 NUMBER..']);
  assert.equal(hook.lead, HOOK_LEAD);
  assert.ok(hook.end - hook.start >= 2.4 && hook.end - hook.start <= 3.0, 'hook held about 2.5 s');
  assert.ok(firstActionAt(tl, DEMOS) <= 1.0, `first action at ${firstActionAt(tl, DEMOS)}s`);
  // The payoff click lands by about 5 s and holds at least a second.
  const payoffAt = payoff.start + DEMO.click;
  assert.ok(payoffAt <= 5, `payoff at ${payoffAt}s`);
  assert.ok(payoff.end - payoffAt >= 1);
  assert.ok(!tl.beats.some((b) => b.kind === 'end'));
  assert.ok(!tl.beats.slice(0, 2).some((b) => b.kind === 'type' && b.start < 3), 'no title card in the first 3 s');
  // No whoosh for an entrance the hook beat doesn't have.
  assert.ok(!tl.sfx.some((e) => e.sfx === 'whoosh' && e.at < hook.end));
  // A hook demo with a click lands it at 0.9 s.
  const clickFirst = buildTimeline(normalizeSpec({ ...sample, beats: [{ kind: 'demo', text: '', demo: 'send' }, ...sample.beats.slice(1)] }), DEMOS);
  assert.ok(Math.abs(firstActionAt(clickFirst, DEMOS) - (DEMO.click - HOOK_LEAD)) < 1e-9);
});

test('scripts are tidied: hook on a demo first, end cards dropped, demo beats need a real demo', () => {
  const spec = normalizeSpec({
    ...sample,
    title: 'This <address> looks *like* yours.. #Shorts',
    description: 'D',
    beats: [
      { kind: 'end', text: 'Early end', demo: 'none' },
      { kind: 'demo', text: 'replaced by the hook', demo: 'one-total' },
      { kind: 'demo', text: 'No demo', demo: 'none' },
      { kind: 'demo', text: 'Real one', demo: 'send' },
      { kind: 'type', text: 'Then a line.', demo: 'connect' },
      { kind: 'demo', text: 'And more', demo: 'exodus' },
      { kind: 'demo', text: 'Too much now', demo: 'dark' },
    ],
  });
  assert.deepEqual(spec.beats.map((b) => b.kind), ['demo', 'demo', 'type', 'demo']);
  assert.equal(spec.beats[0].text, '4 WALLETS. 1 NUMBER..');
  assert.deepEqual(spec.beats[0].hook, ['4 WALLETS.', '1 NUMBER..']);
  assert.equal(spec.beats[2].demo, 'none');
  assert.ok(specSeconds(spec.beats) <= MAX_SECONDS, 'trimmed from the end to fit');
  assert.equal(spec.title, 'This address looks like yours.. #Shorts');
  // The comment question is the description's first line.
  assert.equal(spec.description.split('\n')[0], sample.comment_question);
  assert.match(spec.description, /goldfelty\.com/);
  assert.equal(spec.commentQuestion, sample.comment_question);

  const bad = (over) => () => normalizeSpec({ ...sample, ...over });
  assert.throws(bad({ beats: [{ kind: 'type', text: 'Card first', demo: 'none' }, ...sample.beats] }), /first beat must be a demo/);
  assert.throws(bad({ beats: [{ kind: 'demo', text: '', demo: 'wallets' }, ...sample.beats.slice(1)] }), /click or a screen change/);
  assert.throws(bad({ beats: sample.beats.slice(0, 2) }), /needs 12 to 14/);
  assert.throws(bad({ hook: { top: '4 wallets', bottom: '1 NUMBER' } }), /capitals/);
  assert.throws(bad({ hook: { top: 'ONE LINE ONLY', bottom: '' } }), /two short lines/);
  assert.throws(bad({ comment_question: 'Comment below' }), /question mark/);
  assert.throws(bad({ title: 'Goldfelty 1.4.0 features #Shorts' }), /brand/);
  assert.throws(bad({ title: 'New in 1.4.0 #Shorts' }), /version/);
  assert.throws(bad({ beats: [sample.beats[0], { kind: 'type', text: 'w '.repeat(MAX_WORDS + 5), demo: 'none' }] }), /too long/);
});

test('a repeated hook or title is written again before the editor sees it', async () => {
  const client = fakeClient([
    { ...sample, hook: { top: '4 WALLETS!', bottom: 'ONE TOTAL.' } },
    { ...sample, hook: { top: 'WRONG NETWORK?', bottom: 'IT SWITCHES FIRST..' }, title: 'Even the wallet that can’t connect counts! #Shorts' },
    { ...sample, hook: { top: 'WRONG NETWORK?', bottom: 'IT SWITCHES FIRST..' }, title: 'Your wallet switches network first.. #Shorts' },
    { funny: 8, hook: 8, premium: 9, accurate: true, publish: true, notes: 'Good.' },
  ]);
  const { spec } = await writeVideo(client, {
    config,
    facts: 'F',
    recentHooks: ['4 WALLETS.'],
    recentTitles: ['Even the wallet that can’t connect counts.. #Shorts'],
  });
  assert.equal(spec.hook[0], 'WRONG NETWORK?');
  assert.match(spec.title, /^Your wallet switches/);
  assert.equal(client.requests.length, 4);
  assert.match(client.requests[1].messages[0].content, /hook’s first line “4 WALLETS!” was used/);
  assert.match(client.requests[2].messages[0].content, /title opens like a recent one/);
  assert.match(client.requests[0].messages[0].content, /<recent_hooks>\n- 4 WALLETS\.\n/);
  assert.match(client.requests[0].messages[0].content, /<recent_titles>\n- Even the wallet/);
});

test('the script schema only allows real demos, and every demo has its screens', () => {
  const beat = SPEC_SCHEMA.properties.beats.items.properties;
  assert.deepEqual(beat.demo.enum.slice(1).sort(), [...DEMO_NAMES].sort());
  const assets = loadAssets(DEMO_NAMES);
  for (const d of Object.values(DEMOS)) {
    assert.ok(assets.screens[d.from] && assets.screens[d.to]);
    for (const [x, y, w, h] of [d.focus, d.after]) assert.ok(x >= 0 && y >= 0 && x + w <= 1240 && y + h <= 800);
    if (d.click) assert.ok(d.click[0] < 1240 && d.click[1] < 800);
  }
});

function fakeClient(answers) {
  const requests = [];
  return {
    requests,
    beta: { messages: { create: async (req) => { requests.push(req); return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answers.shift()) }] }; } } },
  };
}

test('a script that isn’t sharp enough is rewritten with the editor’s notes', async () => {
  const client = fakeClient([
    sample,
    { funny: 8, hook: 8, premium: 5, accurate: true, publish: false, notes: 'Line two reads like an ad. Cut "seamless".' },
    sample,
    { funny: 8, hook: 8, premium: 9, accurate: true, publish: true, notes: 'Good.' },
  ]);
  const { spec, review } = await writeVideo(client, { config, facts: 'F' });
  assert.equal(review.premium, 9);
  assert.equal(spec.title, sample.title);
  assert.match(client.requests[2].messages[0].content, /reads like an ad/);
  assert.match(client.requests[0].system, /no voice-over/);
});

test('an inaccurate script is never accepted, however good', async () => {
  const bad = { funny: 10, hook: 10, premium: 10, accurate: false, publish: true, notes: 'Claims an audit.' };
  const client = fakeClient([sample, bad, sample, bad, sample, bad]);
  await assert.rejects(writeVideo(client, { config, facts: 'F' }), /good enough/);
});

test('sound design and the pad mix to the video’s length', async () => {
  const sfx = await makeSfx(ffmpeg, path.join(home, 'sfx'));
  for (const name of ['click', 'pop', 'whoosh', 'chime']) assert.ok(seconds(sfx[name]) > 0.05, name);
  const bed = await makeBed(ffmpeg, 6, path.join(home, 'bed.wav'));
  assert.ok(Math.abs(seconds(bed) - 6) < 0.1);
  const out = path.join(home, 'mix.m4a');
  await mixAudio({ ffmpeg, sfxEvents: [{ sfx: 'click', at: 1 }, { sfx: 'chime', at: 4 }], sfxFiles: sfx, duration: 6, musicDir: null, seed: 's', output: out, bed });
  assert.ok(Math.abs(seconds(out) - 6) < 0.15);
});

test('the player draws every beat of the sample without errors', { skip: !canPlay && 'no browser' }, async () => {
  const spec = normalizeSpec(sample);
  const tl = buildTimeline(spec, DEMOS);
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setContent(playerHtml({ timeline: tl, assets: loadAssets([...new Set(spec.beats.map((b) => b.demo))]) }));
  assert.ok(Math.abs((await page.evaluate(() => window.ready())) - tl.duration) < 1e-6);
  // Frame 0: both hook lines already up, over the app at full opacity, no logo or card.
  await page.evaluate(() => window.renderAt(0));
  const frame0 = await page.locator('#stage').innerText();
  assert.match(frame0, /4 WALLETS\.[\s\S]*1 NUMBER\.\./);
  assert.equal(await page.locator('.mark').count(), 0);
  assert.equal(await page.locator('.end').count(), 0);
  assert.equal(await page.locator('.win').evaluate((el) => el.style.opacity), '1');
  const hookWords = await page.locator('.type .i').evaluateAll((els) => els.map((el) => el.style.transform));
  assert.ok(hookWords.length >= 4 && hookWords.every((t) => /translateY\(0%\)/.test(t)), hookWords.join(' '));
  for (const b of tl.beats) {
    await page.evaluate((x) => window.renderAt(x), b.start + 1.2);
    const text = await page.locator('#stage').innerText();
    assert.ok(text.includes(b.words[0].w), `${b.kind} shows its line`);
    if (b.kind === 'end') assert.match(text, /goldfelty\.com/);
    if (b.kind === 'demo') assert.match(text, /demo wallets/i);
    if (b.kind === 'demo' && DEMOS[b.demo].click) {
      await page.evaluate((x) => window.renderAt(x), b.start + DEMO.click);
      assert.equal(await page.locator('#cursor').count(), 1);
    }
  }
  await browser.close();
  assert.deepEqual(errors, []);
});

// The picture's own length, by decoding it: the file's length is the longer
// of picture and sound, so it can hide a picture that stops early.
function videoSeconds(file) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-i', file, '-map', '0:v:0', '-f', 'null', '-'], { encoding: 'utf8' });
  const frames = [...String(r.stderr).matchAll(/frame=\s*(\d+)/g)].at(-1);
  return frames ? Number(frames[1]) / 30 : 0;
}

test('a short video renders end to end, picture to the last frame', { skip: !canPlay && 'no browser', timeout: 120_000 }, async () => {
  // With the Founding 100 card, which sits in the last second and a half.
  const spec = { ...sample, army: 3 };
  const { deps } = makeTestDeps({ now: Date.now() });
  const made = await makeVideo(deps, { spec, outDir: path.join(home, 'out') });
  assert.ok(fs.existsSync(made.file));
  assert.ok(Math.abs(seconds(made.file) - made.duration) < 0.3);
  assert.ok(Math.abs(videoSeconds(made.file) - made.duration) < 0.1, `picture ${videoSeconds(made.file)}s of ${made.duration}s`);
  assert.ok(fs.existsSync(made.file.replace(/\.mp4$/, '.json')));
});

test('video history steers new scripts away from repeats and toward what worked', () => {
  const v = (premise, views) => ({ kind: 'video', status: 'posted', content: { premise, format: 'chat' }, metrics: { views, likes: views / 20, replies: 2, reposts: 0 } });
  const h = videoHistory([v('wallets group chat', 9000), v('tabs nature documentary', 300), v('3am portfolio check', 4000)]);
  assert.deepEqual(h.recentPremises, ['wallets group chat', 'tabs nature documentary', '3am portfolio check']);
  assert.match(h.lessons.split('\n')[0], /9000 views/);
  const shorts = Array.from({ length: 12 }, (_, i) => ({
    platform: 'youtube',
    kind: 'video',
    status: i === 11 ? 'rejected' : 'posted',
    postedAt: `2026-12-${String(i + 1).padStart(2, '0')}T10:00:00Z`,
    content: { premise: `p${i}`, title: `Title ${i}.. #Shorts`, hook: [`HOOK ${i}.`, 'SECOND.'] },
  }));
  const h2 = videoHistory(shorts);
  assert.deepEqual(h2.recentHooks, Array.from({ length: 10 }, (_, i) => `HOOK ${i + 1}.`));
  assert.equal(h2.recentTitles.length, 10);
  assert.equal(h2.recentTitles.at(-1), 'Title 10.. #Shorts');
});

test('autopilot makes one Short a day and queues it for YouTube', async () => {
  saveQueue({ items: [] });
  saveState({ paused: false });
  const mp4 = path.join(home, 'made.mp4');
  fs.writeFileSync(mp4, 'x');
  let calls = 0;
  const makeVideoStub = async () => {
    calls++;
    return {
      file: mp4,
      duration: 13,
      spec: {
        title: 'My 7 wallets have a group chat #Shorts',
        description: 'Which wallet talks most? Comment its name.\n\nd https://goldfelty.com',
        premise: 'group chat',
        format: 'chat',
        hook: ['7 WALLETS.', '1 CHAT..'],
        commentQuestion: 'Which wallet talks most? Comment its name.',
      },
    };
  };
  const { deps, clock } = makeTestDeps({ tokens: { youtube: freshToken({ username: 'Goldfelty' }) }, now: Date.now() });
  await autopilotStep(deps, { app, client: {}, makeVideo: makeVideoStub });
  assert.equal(calls, 1);
  const [item] = loadQueue().items;
  assert.equal(item.status, 'approved');
  assert.equal(item.content.premise, 'group chat');
  assert.deepEqual(item.content.hook, ['7 WALLETS.', '1 CHAT..']);
  assert.equal(item.content.commentQuestion, 'Which wallet talks most? Comment its name.');
  assert.equal(item.source, 'autopilot');

  // Waiting to go out: no second video.
  clock.t += 25 * 3600_000;
  await autopilotStep(deps, { app, client: {}, makeVideo: makeVideoStub });
  assert.equal(calls, 1);

  // Posted, but less than 20 hours since the last one: still no.
  const q = loadQueue();
  q.items[0].status = 'posted';
  saveQueue(q);
  const s = loadState();
  s.lastVideoAt = new Date(clock.t - 3600_000).toISOString();
  s.lastVideoTryAt = s.lastVideoAt;
  saveState(s);
  await autopilotStep(deps, { app, client: {}, makeVideo: makeVideoStub });
  assert.equal(calls, 1);
  clock.t += 20 * 3600_000;
  await autopilotStep(deps, { app, client: {}, makeVideo: makeVideoStub });
  assert.equal(calls, 2);
});

test('a failed video is retried after three hours, not every tick', async () => {
  saveQueue({ items: [] });
  saveState({ paused: false });
  let calls = 0;
  const failing = async () => {
    calls++;
    throw new Error('no browser');
  };
  const { deps, clock } = makeTestDeps({ tokens: { youtube: freshToken() }, now: Date.now() });
  await assert.rejects(autopilotStep(deps, { app, client: {}, makeVideo: failing }), /no browser/);
  clock.t += 3600_000;
  await autopilotStep(deps, { app, client: {}, makeVideo: failing });
  assert.equal(calls, 1);
  clock.t += 3 * 3600_000;
  await assert.rejects(autopilotStep(deps, { app, client: {}, makeVideo: failing }));
  assert.equal(calls, 2);
});
