import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hookKey,
  hookFromText,
  hookOf,
  hookProblems,
  isRepeatHook,
  isRepeatTitle,
  questionProblems,
  recentHooks,
  recentTitles,
  titlePhrase,
  RECENT_HOOKS,
} from '../src/hook.js';

test('hook lines compare without case or punctuation', () => {
  assert.equal(hookKey('TAKE THE PAWN.'), 'take the pawn');
  assert.equal(hookKey('Take   the pawn..'), 'take the pawn');
  assert.equal(hookKey('WRONG NETWORK?'), 'wrong network');
  assert.equal(hookKey('YOUR KEYS—NEVER OURS'), 'your keys never ours');
  assert.equal(hookKey('…'), '');
});

test('a repeat is the same first line, however it is punctuated', () => {
  const recent = ['5 WALLETS.', 'YOUR KEYS.'];
  assert.equal(isRepeatHook(['5 wallets!!', '2 SCREENS.'], recent), true);
  assert.equal(isRepeatHook('Your keys', recent), true);
  assert.equal(isRepeatHook(['5 WALLETS AND MORE.', '1 SCREEN.'], recent), false);
  assert.equal(isRepeatHook(['1 SCREEN.', '5 WALLETS.'], recent), false, 'only the first line counts');
  assert.equal(isRepeatHook(['...', 'X'], recent), false);
  assert.equal(isRepeatHook(['5 WALLETS.'], []), false);
});

test('an X post’s hook is its first two lines', () => {
  assert.deepEqual(hookFromText('5 WALLETS.\n1 SCREEN.\n\nThe rest.'), ['5 WALLETS.', '1 SCREEN.']);
  assert.deepEqual(hookFromText('\n  5 WALLETS.  \n\n1 SCREEN.'), ['5 WALLETS.', '1 SCREEN.']);
  assert.deepEqual(hookFromText('One line only.'), ['One line only.']);
  assert.deepEqual(hookOf({ platform: 'x', kind: 'thread', content: { tweets: ['A.\nB.\n\nc', 'd'] } }), ['A.', 'B.']);
  assert.deepEqual(hookOf({ platform: 'youtube', kind: 'video', content: { hook: ['A.', 'B.'] } }), ['A.', 'B.']);
  assert.deepEqual(hookOf({ platform: 'reddit', kind: 'self', content: { title: 'T' } }), []);
});

test('hooks are two short lines in capitals that differ', () => {
  assert.deepEqual(hookProblems(['5 WALLETS.', '1 SCREEN.']), []);
  assert.deepEqual(hookProblems(['SEND TO THIS ADDRESS.', 'I DARE YOU..']), []);
  assert.deepEqual(hookProblems(['WRONG NETWORK?', 'IT SWITCHES FIRST..']), []);
  assert.deepEqual(hookProblems(['125 NETWORKS.', 'ONE TOTAL.']), []);
  assert.match(hookProblems(['5 WALLETS.']).join(), /two short lines/);
  assert.match(hookProblems(['5 WALLETS.', '']).join(), /two short lines/);
  assert.match(hookProblems(['5 wallets.', '1 SCREEN.']).join(), /line 1 isn't in capitals/);
  assert.match(hookProblems(['ONE TWO THREE FOUR FIVE SIX.', 'X.']).join(), /over 5 words/);
  assert.match(hookProblems(['ABCDEFGHIJKLMNOPQRSTUVWXYZABC', 'X.']).join(), /over 28 characters/);
  assert.match(hookProblems(['SAME LINE.', 'same line!']).join(), /same thing/);
  assert.match(hookProblems(['...', 'X.']).join(), /no words/);
});

test('recent hooks: the last 10 that went out on that platform, oldest first', () => {
  const items = [];
  for (let i = 0; i < 13; i++) {
    items.push({
      platform: 'x',
      kind: 'post',
      status: 'posted',
      postedAt: `2026-12-${String(i + 1).padStart(2, '0')}T09:00:00Z`,
      content: { text: `HOOK ${i}.\nLINE TWO.\n\nBody.` },
    });
  }
  // Out of order in the file, a rejected one, one on another platform, an
  // approved one waiting, and one without a hook.
  items.reverse();
  items.push({ platform: 'x', kind: 'post', status: 'rejected', createdAt: '2026-12-30T00:00:00Z', content: { text: 'NOPE.\nNO.\n\nx' } });
  items.push({ platform: 'youtube', kind: 'video', status: 'posted', postedAt: '2026-12-30T00:00:00Z', content: { hook: ['SHORT.', 'HOOK.'] } });
  items.push({ platform: 'x', kind: 'post', status: 'approved', approvedAt: '2026-12-31T00:00:00Z', content: { text: 'NEXT UP.\nSOON.\n\nx' } });
  items.push({ platform: 'x', kind: 'post', status: 'posted', postedAt: '2026-12-31T01:00:00Z', content: { text: '' } });
  const out = recentHooks(items, 'x');
  assert.equal(out.length, RECENT_HOOKS);
  assert.equal(out[0], 'HOOK 4.');
  assert.equal(out.at(-1), 'NEXT UP.');
  assert.ok(!out.includes('NOPE.') && !out.includes('SHORT.') && !out.includes('HOOK 3.'));
  assert.deepEqual(recentHooks(items, 'youtube'), ['SHORT.']);
  assert.deepEqual(recentHooks(items, 'x', 2), ['HOOK 12.', 'NEXT UP.']);
});

test('a title’s first phrase is compared, ignoring case, punctuation and hashtags', () => {
  assert.equal(titlePhrase('This address looks like yours.. #Shorts'), 'this address looks like yours');
  assert.equal(titlePhrase('#Shorts Wrong network? It switches first'), 'wrong network');
  assert.equal(titlePhrase('5 wallets, 1 number'), '5 wallets');
  assert.equal(titlePhrase('Fees first - then send'), 'fees first');
  assert.equal(titlePhrase('#Shorts'), '');
  const recent = ['This address looks like yours.. #Shorts', 'Wrong network? It switches first #Shorts'];
  assert.equal(isRepeatTitle('THIS ADDRESS LOOKS LIKE YOURS! Look again #Shorts', recent), true);
  assert.equal(isRepeatTitle('Wrong network, again #Shorts', recent), true);
  assert.equal(isRepeatTitle('This address is not yours #Shorts', recent), false);
  assert.equal(isRepeatTitle('#Shorts', recent), false);
  const items = [
    { platform: 'youtube', kind: 'video', status: 'posted', postedAt: '2026-12-01', content: { title: 'A.. #Shorts' } },
    { platform: 'youtube', kind: 'video', status: 'failed', postedAt: '2026-12-02', content: { title: 'B #Shorts' } },
    { platform: 'x', kind: 'post', status: 'posted', postedAt: '2026-12-03', content: { text: 'x' } },
  ];
  assert.deepEqual(recentTitles(items, 'youtube'), ['A.. #Shorts']);
});

test('comment questions are real questions without links or mentions', () => {
  assert.deepEqual(questionProblems('Would you have taken the queen? Comment YES or NO'), []);
  assert.match(questionProblems('').join(), /No comment question/);
  assert.match(questionProblems('Comment below').join(), /question mark/);
  assert.match(questionProblems('Which wallet next? Tell @goldfelty').join(), /mentions/);
  assert.match(questionProblems('Which wallet next? https://goldfelty.com').join(), /link/);
  assert.match(questionProblems(`${'Why '.repeat(60)}?`).join(), /over 200/);
});
