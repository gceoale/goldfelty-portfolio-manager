import test from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { normalizeConfig } from '../src/config.js';
import { callClaude, generate, toDrafts, buildPrompt, GenerationError, SYSTEM } from '../src/generate.js';

const config = normalizeConfig({});
const counts = { xPosts: 3, xThreads: 1, redditPosts: 1, videoScripts: 1 };

function fakeClient(reply) {
  const requests = [];
  return {
    requests,
    beta: {
      messages: {
        create: async (req) => {
          requests.push(req);
          if (reply instanceof Error) throw reply;
          return reply;
        },
      },
    },
  };
}

const plan = {
  x_posts: [
    { text: 'YOUR KEYS.\nNEVER OURS.\n\nGoldfelty never holds your keys. Your wallet approves every transfer and signature. Did you know that? Reply YES or NO.', basis: 'Safety' },
    { text: 'Thanks @someone for the idea!', basis: 'none' },
    { text: 'x'.repeat(300), basis: 'none' },
    { text: 'An extra fourth post that should be cut by the count.', basis: 'none' },
  ],
  x_threads: [{ tweets: ['3 COMMANDS.\nONE CHECK.\n\nHow to check a Goldfelty download, step by step:', 'Every release has SHA256SUMS.txt.', 'Run shasum -a 256 -c.'], basis: 'Safety: checksums' }],
  reddit_posts: [{ title: 'Tracking a wallet that can’t connect', body: 'Some wallets, like Exodus desktop, don’t let other apps ask them to sign...', basis: 'Wallets' }],
  video_scripts: [{ title: 'ONE WALLET. ONE CLICK. Connect MetaMask', script: '[Open the app] ...', description: 'How to connect. https://goldfelty.com', comment_question: 'Which wallet should we show next? Comment its name.', basis: 'Wallets' }],
};

const ok = (obj) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }] });

test('the request uses the current model, structured output and refusal fallbacks', async () => {
  const client = fakeClient(ok(plan));
  await callClaude(client, { model: config.model, effort: config.effort, system: 'S', prompt: 'P' });
  const req = client.requests[0];
  assert.equal(req.model, 'claude-opus-5-5');
  assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(req.fallbacks, 'default');
  assert.equal(req.output_config.effort, 'medium');
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.equal(req.thinking, undefined);
  assert.equal(req.messages.at(-1).role, 'user');
});

test('rule-breaking drafts are dropped with a reason, the rest queued', async () => {
  const client = fakeClient(ok(plan));
  const { drafts, dropped } = await generate({ client, config, facts: 'F', queue: { items: [] }, counts, redditUser: 'gold' });
  assert.deepEqual(
    drafts.map((d) => `${d.platform}/${d.kind}`),
    ['x/post', 'x/thread', 'reddit/self', 'youtube/script'],
  );
  assert.equal(drafts[2].content.subreddit, 'u_gold');
  assert.equal(dropped.length, 2);
  assert.match(dropped.map((d) => d.reason).join(' '), /mentions someone/);
  assert.match(dropped.map((d) => d.reason).join(' '), /characters/);
});

test('drafts that repeat recent posts are dropped', () => {
  const recent = [plan.x_posts[0].text];
  const { drafts, dropped } = toDrafts({ x_posts: [plan.x_posts[0]], x_threads: [], reddit_posts: [], video_scripts: [] }, { recent, counts, redditTarget: 'u_gold' });
  assert.equal(drafts.length, 0);
  assert.match(dropped[0].reason, /recent/);
});

const xCounts = { xPosts: 5, xThreads: 1, redditPosts: 0, videoScripts: 0 };
const xPlan = (texts, thread) => ({
  x_posts: texts.map((text, i) => ({ text, alternatives: [], basis: `b${i}` })),
  x_threads: thread ? [{ tweets: thread, basis: 't' }] : [],
  reddit_posts: [],
  video_scripts: [],
});

test('X posts and threads without a two-line capitals hook are dropped', () => {
  const { drafts, dropped } = toDrafts(
    xPlan(
      [
        '125 NETWORKS.\nONE TOTAL.\n\nSend and receive on 125 networks. Which one do you use most? Reply with its name.',
        'Goldfelty shows every wallet in one place.',
        '5 wallets.\n1 screen.\n\nLowercase hook.',
        'YOUR KEYS.\nYOUR KEYS!\n\nSame line twice.',
      ],
      ['How to check a download:', 'Step one.', 'Step two.'],
    ),
    { recent: [], counts: xCounts, redditTarget: 'u_g' },
  );
  assert.deepEqual(drafts.map((d) => d.basis), ['b0']);
  const reasons = dropped.map((d) => d.reason);
  assert.equal(reasons.length, 4);
  assert.match(reasons[0], /two short lines/);
  assert.match(reasons[1], /capitals/);
  assert.match(reasons[2], /same thing/);
  assert.match(reasons[3], /two short lines/, 'the thread’s first post needs the hook');
});

test('a hook whose first line matches one of the last 10 posted is dropped, and hooks in a batch are unique', async () => {
  const posted = (i, text, status = 'posted') => ({
    id: `p${i}`,
    platform: 'x',
    kind: 'post',
    status,
    postedAt: `2026-12-${String(i + 1).padStart(2, '0')}T10:00:00Z`,
    content: { text },
  });
  const items = [
    posted(0, 'OLD HOOK.\nGONE NOW.\n\nPosted long ago, beyond the last 10.'),
    ...Array.from({ length: 9 }, (_, i) => posted(i + 1, `FILLER ${i}.\nLINE.\n\nFiller post number ${i} about something else entirely.`)),
    posted(10, '5 WALLETS.\n1 SCREEN.\n\nAn earlier post about wallets on one screen.'),
    posted(11, 'NOT POSTED.\nREJECTED.\n\nTurned down, so it doesn’t count.', 'rejected'),
  ];
  const client = fakeClient(
    ok(
      xPlan([
        '5 WALLETS!\n2 SCREENS.\n\nDifferent body, same first hook line as a recent post: dropped.',
        'OLD HOOK.\nNEW LIFE.\n\nIts first line was used 11 posts ago, so it is allowed again.',
        'NOT POSTED.\nSTILL FINE.\n\nA rejected post’s hook can be used.',
        'YOUR KEYS.\nNEVER OURS.\n\nGoldfelty never holds keys. Does that matter to you? Reply YES or NO.',
        'YOUR KEYS..\nSTILL OURS?\n\nSame first line as the one before in this batch, so dropped.',
      ]),
    ),
  );
  const { drafts, dropped } = await generate({ client, config, facts: 'F', queue: { items }, counts: xCounts });
  assert.deepEqual(drafts.map((d) => d.content.text.split('\n')[0]), ['OLD HOOK.', 'NOT POSTED.', 'YOUR KEYS.']);
  assert.equal(dropped.length, 2);
  assert.match(dropped[0].reason, /"5 WALLETS!" repeats one of the last 10 posts/);
  assert.match(dropped[1].reason, /"YOUR KEYS\.\." repeats/);
  // The prompt lists the last 10 hooks so Claude avoids them.
  const block = /<recent_hooks>([\s\S]*)<\/recent_hooks>/.exec(client.requests[0].messages[0].content)[1];
  assert.match(block, /^- 5 WALLETS\.$/m);
  assert.equal(block.match(/^- /gm).length, 10);
  assert.doesNotMatch(block, /OLD HOOK/);
  assert.doesNotMatch(block, /NOT POSTED/);
});

test('the system prompt asks for true hooks and keeps every honesty rule', () => {
  for (const rule of [
    /two-line hook in ALL CAPS/,
    /ONLY from facts on the facts sheet/,
    /literally true/,
    /5 WALLETS\.\n\s+1 SCREEN\./,
    /125 NETWORKS\. \/ ONE TOTAL\./,
    /YOUR KEYS\. \/ NEVER OURS\./,
    /genuine question/,
    /12 to 14 seconds/,
    /first click or screen change lands within about 1 second/,
    /payoff[^.]*lands by about 5 seconds/,
    /no outro/,
    /first line of the description/,
    /Never invent numbers/,
    /financial or investment advice/,
    /predict prices/,
    /urgency or fear/,
    /\(@\)/,
    /clickbait/,
  ]) assert.match(SYSTEM, rule);
});

test('a script’s comment question opens the description and is noted for the maker', () => {
  const { drafts } = toDrafts({ x_posts: [], x_threads: [], reddit_posts: [], video_scripts: plan.video_scripts }, { recent: [], counts, redditTarget: 'u_g' });
  const q = plan.video_scripts[0].comment_question;
  assert.equal(drafts[0].content.description.split('\n')[0], q);
  assert.match(drafts[0].content.description, /goldfelty\.com/);
  assert.ok(drafts[0].content.script.endsWith(`[Post and pin as the first comment] ${q}`));
});

test('recent posts are passed to Claude so it covers new ground', () => {
  const p = buildPrompt({ facts: 'FACTS', recent: ['old post'], counts, focus: 'the 1.2.2 release' });
  assert.match(p, /<facts>\nFACTS\n<\/facts>/);
  assert.match(p, /- old post/);
  assert.match(p, /Focus this batch on: the 1.2.2 release/);
});

test('a refusal is reported, not parsed', async () => {
  const client = fakeClient({ stop_reason: 'refusal', stop_details: { explanation: 'no' }, content: [] });
  await assert.rejects(callClaude(client, { model: 'm', effort: 'medium', system: 'S', prompt: 'P' }), (e) => e instanceof GenerationError && /declined/.test(e.message));
});

test('a cut-off reply is reported', async () => {
  const client = fakeClient({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"x_po' }] });
  await assert.rejects(callClaude(client, { model: 'm', effort: 'medium', system: 'S', prompt: 'P' }), /cut off/);
});

test('API errors become plain messages', async () => {
  const err = new Anthropic.RateLimitError(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }, 'slow down', new Headers());
  const client = fakeClient(err);
  await assert.rejects(callClaude(client, { model: 'm', effort: 'medium', system: 'S', prompt: 'P' }), /rate limit/);
});
