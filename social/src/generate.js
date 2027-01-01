// Writes drafts with Claude. Every draft goes to the review queue; nothing
// here posts anything.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { dataPath, ensureDataDir } from './store.js';
import { itemText, problems, redditTarget } from './queue.js';
import { isNearDuplicate } from './text.js';
import { learnings } from './metrics.js';
import { hookFromText, hookProblems, isRepeatHook, questionProblems, recentHooks } from './hook.js';

const DEFAULT_FACTS = fileURLToPath(new URL('./facts-default.md', import.meta.url));

export function loadFacts() {
  const file = dataPath('facts.md');
  if (!fs.existsSync(file)) {
    ensureDataDir();
    fs.copyFileSync(DEFAULT_FACTS, file);
    fs.chmodSync(file, 0o600);
  }
  return fs.readFileSync(file, 'utf8');
}

export const SYSTEM = `You write posts for Goldfelty's own official accounts on X, Reddit and YouTube. Goldfelty is a free, open-source desktop app that shows all of someone's crypto wallets in one place. Drafts are checked against the facts sheet before they are posted.

Who is speaking: these accounts belong to Goldfelty, and readers know it. Write as the maker ("we" or "I"), never as a customer, a fan or a neutral third party, and never pretend to have discovered the app.

What to write: things that are useful or interesting on their own. How-tos (connecting a wallet, checking a download, tracking a wallet that can't connect), what a feature does and why it was built that way, release news, honest notes on limits and tradeoffs, plain explanations of wallet and self-custody ideas that relate to what Goldfelty does. Mention goldfelty.com when it helps the reader, not in every post.

Facts: everything you say about Goldfelty must come from the facts sheet in the user message. If the sheet doesn't say it, leave it out. Never invent numbers, users, reviews, partnerships, awards, audits or quotes, and never imply an endorsement by a wallet maker. When a fact is a limitation (no independent audit, unsigned builds), don't hide it if the post touches that subject.

Never: give financial or investment advice, predict prices or returns, use urgency or fear ("before it's too late"), tag or mention other accounts (@), reply to or address anyone, use more than two hashtags, or use clickbait.

The hook (every X post, the first post of every thread, and a video's on-screen text):
- Open with a two-line hook in ALL CAPS: two short lines, at most 5 words and 28 characters each, that contrast with each other. Each line on its own line, then a blank line, then the rest. For example:
  5 WALLETS.
  1 SCREEN.
  Others in the same spirit: "125 NETWORKS. / ONE TOTAL.", "YOUR KEYS. / NEVER OURS."
- Build the hook ONLY from facts on the facts sheet, and make it literally true as written. If a number is in the hook, it must be on the sheet. No hook about prices, gains, losses or getting rich, no deadlines, no fear-mongering. A concrete, true stake is fine (a count, or a dare the app then answers on screen). A hook that stretches a fact or promises more than the post delivers is clickbait: don't write it.
- Don't reuse the first line of any hook listed in <recent_hooks>, and give every item in a batch its own hook.
- Right after the hook, pay it off with the concrete fact behind it.
- End each X post, and the last post of each thread, with one genuine question for our followers that they can answer in a word or a number, like "How many wallets do you check in a week? Reply with a number." Ask only what we'd really want to know. Never "like if you agree", and never ask people to tag anyone.

Style: clear and specific, like a good changelog or a helpful forum answer. Short sentences. No hype words ("revolutionary", "game-changer"). Emoji sparingly or not at all.

What makes a post travel (use these; they are about being worth sharing, not about tricks):
- The hook carries the point. Someone who reads only the hook should learn something or want the next line. Build it from the concrete thing (a step, a number from the facts sheet, a surprising limitation, a decision and its reason), never from "Excited to announce" or a vague question.
- Concrete beats general: name the wallet, the network, the command, the screen.
- Mix angles across a batch, at most one of each per batch where you can: a how-to in steps; a myth versus fact about self-custody or wallets that the facts sheet supports; a behind-the-build note (why something works the way it does, a tradeoff we chose); a release or change note; a short checklist people would save; an honest limitation and what to do about it; a genuine question to our own followers about what they want next (only when we would actually use the answers).
- Threads: post 1 promises something specific ("How to check a download in 3 commands:"), each later post delivers one piece, the last post sums up and links.
- Reddit: write it like the best answer in a thread, useful even to someone who never installs anything. Title states what the reader gets, in normal case (no hook).
- Video scripts: 12 to 14 seconds. Frame 0 is the hook, big at the top, over a clear, sharp shot of the real app, held about 2.5 seconds; no logo, poster or title card in the first 3 seconds. The first click or screen change lands within about 1 second. For video the hook promises a concrete, true outcome, ideally with a count or a dare ("SEND TO THIS ADDRESS. / I DARE YOU.." before the lookalike-address warning appears, "WRONG NETWORK? / IT SWITCHES FIRST.."), never a picture-phrase without stakes. The payoff (the feature visibly doing its thing) lands by about 5 seconds and holds about a second. Then cut: no outro, no call to action, no question on screen, so it loops. The title is a stakes line ("This address looks like yours.."), never the brand or a version number. The comment question goes as the first line of the description and as the first comment.
- For each single X post, also write two alternative versions with a different hook (same facts), so the reviewer can pick the strongest.

For each item, fill "basis" with the facts-sheet points it relies on, in a few words, so the reviewer can check it.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['x_posts', 'x_threads', 'reddit_posts', 'video_scripts'],
  properties: {
    x_posts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'alternatives', 'basis'],
        properties: {
          text: { type: 'string' },
          alternatives: { type: 'array', items: { type: 'string' } },
          basis: { type: 'string' },
        },
      },
    },
    x_threads: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['tweets', 'basis'],
        properties: {
          tweets: { type: 'array', items: { type: 'string' } },
          basis: { type: 'string' },
        },
      },
    },
    reddit_posts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'body', 'basis'],
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
          basis: { type: 'string' },
        },
      },
    },
    video_scripts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'script', 'description', 'comment_question', 'basis'],
        properties: {
          title: { type: 'string' },
          script: { type: 'string' },
          description: { type: 'string' },
          comment_question: { type: 'string' },
          basis: { type: 'string' },
        },
      },
    },
  },
};

export class GenerationError extends Error {}

export function buildPrompt({ facts, recent, counts, focus, lessons = [], hooks = [] }) {
  const recentBlock = recent.length
    ? recent.map((t) => `- ${t.replace(/\s+/g, ' ').slice(0, 280)}`).join('\n')
    : '(nothing yet)';
  const lessonBlock = lessons.length
    ? `
<how_recent_posts_did>
Real numbers from our own accounts. Work out what the best ones have in common (angle, first line, format, length, topic) and lean into it; avoid what the weakest ones have in common. Don't copy them.
${lessons
  .map((l) => `${l.platform}, best:\n${l.best.join('\n')}${l.worst.length ? `\n${l.platform}, weakest:\n${l.worst.join('\n')}` : ''}`)
  .join('\n\n')}
</how_recent_posts_did>
`
    : '';
  return `<facts>
${facts}
</facts>
${lessonBlock}
<already_written>
These were written or posted recently. Cover different ground: a different feature, angle or question.
${recentBlock}
</already_written>

<recent_hooks>
First lines of our last hooks. Don't open with any of these again, in any case or punctuation.
${hooks.length ? hooks.map((h) => `- ${h}`).join('\n') : '(none yet)'}
</recent_hooks>

Write:
- ${counts.xPosts} single X posts, each at most 270 characters (a link counts as 23), hook included.
- ${counts.xThreads} X thread(s) of 3 to 6 posts, each post at most 270 characters. The first post opens with the hook and should make sense on its own.
- ${counts.redditPosts} Reddit post(s) for Goldfelty's own profile: a clear title, and a body of 120 to 400 words in Markdown that helps the reader even if they never install anything.
- ${counts.videoScripts} YouTube Short script(s) of 12 to 14 seconds, for the maker to record as a screen recording: say what's on screen in [brackets], with the two-line hook as on-screen text at the top from frame 0, the first action within a second and the payoff by 5 seconds. Include a YouTube title (at most 90 characters, a stakes line), a description (2 to 4 sentences, ending with https://goldfelty.com; the comment question is added above it for you), and the comment question.
${focus ? `\nFocus this batch on: ${focus}\n` : ''}`;
}

export function makeClient(apiKey) {
  if (!apiKey) {
    throw new GenerationError(
      'No Anthropic API key. Set ANTHROPIC_API_KEY, or anthropicApiKey in config.json.',
    );
  }
  return new Anthropic({ apiKey });
}

export async function callClaude(client, { model, effort, system, prompt, schema = SCHEMA }) {
  let msg;
  try {
    msg = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      // If Claude's safety checks wrongly decline, the API retries the same
      // request on the model Anthropic recommends instead of failing.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort, format: { type: 'json_schema', schema } },
      system,
      messages: [{ role: 'user', content: prompt }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      throw new GenerationError('The Anthropic API key was refused. Check it and try again.');
    }
    if (err instanceof Anthropic.RateLimitError) {
      throw new GenerationError('Anthropic rate limit reached. Try again in a minute.');
    }
    if (err instanceof Anthropic.APIError) {
      throw new GenerationError(`Anthropic API error (${err.status ?? 'network'}): ${err.message}`);
    }
    throw err;
  }
  if (msg.stop_reason === 'refusal') {
    const why = msg.stop_details?.explanation ? ` ${msg.stop_details.explanation}` : '';
    throw new GenerationError(`Claude declined this request.${why}`);
  }
  if (msg.stop_reason === 'max_tokens') {
    throw new GenerationError('The batch was cut off. Ask for fewer items.');
  }
  const text = msg.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new GenerationError("Claude's reply wasn't valid JSON.");
  }
}

// Why an X post's opening can't be used: a hook of the wrong shape, or one
// whose first line was used in the last 10 X posts (or earlier in this batch).
export function hookIssue(text, usedFirstLines) {
  const hook = hookFromText(text);
  const issues = hookProblems(hook);
  if (issues.length) return issues.join(' ');
  if (isRepeatHook(hook, usedFirstLines)) return `the hook’s first line "${hook[0]}" repeats one of the last 10 posts or this batch`;
  return '';
}

// Turns Claude's reply into queue drafts. Drafts that break the rules or
// repeat recent posts are dropped and reported, not queued. `hooks` holds the
// first lines of recent hooks per platform (see recentHooks).
export function toDrafts(plan, { recent, redditTarget: target, counts, hooks = {} }) {
  const drafts = [];
  const dropped = [];
  const seen = [...recent];
  const xHooks = [...(hooks.x || [])];
  const consider = (item) => {
    const issues = problems(item);
    const text = itemText(item);
    const opening = item.platform === 'x' ? (item.kind === 'thread' ? item.content.tweets[0] : item.content.text) : null;
    const hookWhy = opening === null ? '' : hookIssue(opening || '', xHooks);
    if (issues.length) dropped.push({ item, reason: issues.join(' ') });
    else if (hookWhy) dropped.push({ item, reason: hookWhy });
    else if (isNearDuplicate(text, seen)) dropped.push({ item, reason: 'too close to a recent post' });
    else {
      seen.push(text);
      if (opening !== null) xHooks.push(hookFromText(opening)[0]);
      drafts.push(item);
    }
  };
  for (const p of (plan.x_posts || []).slice(0, counts.xPosts)) {
    // Keep only alternatives that would pass review themselves.
    const alternatives = (p.alternatives || [])
      .map((t) => t.trim())
      .filter((t) => t && t !== p.text.trim())
      .filter((t) => !problems({ platform: 'x', kind: 'post', content: { text: t } }).length)
      .filter((t) => !hookIssue(t, hooks.x || []))
      .slice(0, 2);
    consider({ platform: 'x', kind: 'post', content: { text: p.text.trim() }, alternatives, basis: p.basis });
  }
  for (const t of (plan.x_threads || []).slice(0, counts.xThreads)) {
    consider({
      platform: 'x',
      kind: 'thread',
      content: { tweets: t.tweets.map((s) => s.trim()).filter(Boolean) },
      basis: t.basis,
    });
  }
  for (const r of (plan.reddit_posts || []).slice(0, counts.redditPosts)) {
    consider({
      platform: 'reddit',
      kind: 'self',
      content: { subreddit: redditTarget(target), title: r.title.trim(), body: r.body.trim() },
      basis: r.basis,
    });
  }
  for (const v of (plan.video_scripts || []).slice(0, counts.videoScripts)) {
    // The comment question opens the description; the maker also posts and
    // pins it as the first comment, so the script says so.
    const question = String(v.comment_question || '').trim();
    const ok = question && !questionProblems(question).length;
    const script = v.script.trim() + (ok ? `\n\n[Post and pin as the first comment] ${question}` : '');
    const description = ok ? `${question}\n\n${v.description.trim()}` : v.description.trim();
    consider({
      platform: 'youtube',
      kind: 'script',
      content: { title: v.title.trim(), script, description },
      basis: v.basis,
    });
  }
  return { drafts, dropped };
}

export const DEFAULT_COUNTS = { xPosts: 6, xThreads: 1, redditPosts: 1, videoScripts: 1 };

export async function generate({ client, config, facts, queue, counts = DEFAULT_COUNTS, focus = '', redditUser }) {
  const recent = queue.items
    .filter((i) => i.status !== 'rejected')
    .slice(-40)
    .map(itemText);
  const hooks = { x: recentHooks(queue.items, 'x'), youtube: recentHooks(queue.items, 'youtube') };
  const plan = await callClaude(client, {
    model: config.model,
    effort: config.effort,
    system: SYSTEM,
    prompt: buildPrompt({ facts, recent, counts, focus, lessons: learnings(queue.items), hooks: [...hooks.x, ...hooks.youtube] }),
  });
  return toDrafts(plan, {
    recent,
    counts,
    hooks,
    redditTarget: redditUser ? `u_${redditUser}` : 'u_YOUR_USERNAME',
  });
}
