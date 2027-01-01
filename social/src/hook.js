// The two-line hook that opens X posts and Shorts ("5 WALLETS. / 1 SCREEN."),
// the comment question that goes with them, and the rule that neither a
// hook's first line nor a title's first phrase is reused within a platform's
// last 10 posts. All pure functions.
import { hasMention } from './text.js';

export const RECENT_HOOKS = 10;
export const HOOK_MAX_WORDS = 5;
export const HOOK_MAX_CHARS = 28;
const OUT = new Set(['posted', 'posting', 'approved']);

// What two hook lines are compared by: "Take the pawn.." -> "take the pawn".
export function hookKey(line) {
  return String(line || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// An X post's hook is its first two non-empty lines.
export function hookFromText(text) {
  return String(text || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2);
}

export function hookOf(item) {
  const c = item?.content || {};
  if (item?.platform === 'x' && item.kind === 'post') return hookFromText(c.text);
  if (item?.platform === 'x' && item.kind === 'thread') return hookFromText(c.tweets?.[0]);
  if (item?.platform === 'youtube' && Array.isArray(c.hook)) return c.hook.map((s) => String(s).trim()).filter(Boolean);
  return [];
}

// `pick(item)` for the last `n` items on `platform` that went out or are
// about to (posted, posting or approved), oldest first, leaving out blanks.
function lastOut(items, platform, n, pick) {
  const when = (i) => i.postedAt || i.approvedAt || i.createdAt || '';
  return items
    .filter((i) => i.platform === platform && OUT.has(i.status))
    .map((i) => ({ at: when(i), value: pick(i) }))
    .filter((x) => x.value)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .slice(-n)
    .map((x) => x.value);
}

// First lines of the hooks of the last `n` posts on `platform`.
export function recentHooks(items, platform, n = RECENT_HOOKS) {
  return lastOut(items, platform, n, (i) => hookOf(i)[0]);
}

// Titles of the last `n` posts on `platform` that have one.
export function recentTitles(items, platform, n = RECENT_HOOKS) {
  return lastOut(items, platform, n, (i) => String(i.content?.title || '').trim());
}

// True if the hook's first line matches any of `recentFirstLines`, ignoring
// case and punctuation.
export function isRepeatHook(hook, recentFirstLines) {
  const key = hookKey(Array.isArray(hook) ? hook[0] : hook);
  if (!key) return false;
  return recentFirstLines.some((line) => hookKey(line) === key);
}

// A title's first phrase: up to the first stop, comma or dash, without
// hashtags. "This address looks like yours.. #Shorts" -> "this address looks like yours".
export function titlePhrase(title) {
  const text = String(title || '').replace(/#[\p{L}\p{N}_]+/gu, ' ');
  const first = text.split(/[.?!,:;…—–]|\s-\s/).map(hookKey).find(Boolean);
  return first || '';
}

// True if the title's first phrase matches that of any of `recent` titles.
export function isRepeatTitle(title, recent) {
  const key = titlePhrase(title);
  if (!key) return false;
  return recent.some((t) => titlePhrase(t) === key);
}

// Problems with a hook's shape. An empty list means it's fine.
export function hookProblems(hook) {
  const lines = (hook || []).map((s) => String(s || '').trim());
  if (lines.length !== 2 || lines.some((l) => !l)) return ['The hook needs two short lines.'];
  const out = [];
  lines.forEach((l, i) => {
    const label = `Hook line ${i + 1}`;
    if (/\p{Ll}/u.test(l)) out.push(`${label} isn't in capitals.`);
    if (!/[\p{L}\p{N}]/u.test(l)) out.push(`${label} has no words.`);
    if (l.split(/\s+/).length > HOOK_MAX_WORDS) out.push(`${label} is over ${HOOK_MAX_WORDS} words.`);
    if (l.length > HOOK_MAX_CHARS) out.push(`${label} is over ${HOOK_MAX_CHARS} characters.`);
  });
  if (hookKey(lines[0]) && hookKey(lines[0]) === hookKey(lines[1])) out.push('The two hook lines say the same thing.');
  return out;
}

// Problems with the question a post ends on (posted as a comment on Shorts).
export function questionProblems(question) {
  const q = String(question || '').trim();
  if (!q) return ['No comment question.'];
  const out = [];
  if (!q.includes('?')) out.push('The comment question has no question mark.');
  if (q.length > 200) out.push('The comment question is over 200 characters.');
  if (hasMention(q)) out.push('The comment question mentions someone (@).');
  if (/https?:\/\/|www\./i.test(q)) out.push('The comment question has a link.');
  return out;
}
