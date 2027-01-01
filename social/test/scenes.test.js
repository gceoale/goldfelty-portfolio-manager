// The Short maker's scenes: real screens of the app, and where to look.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMOS } from '../src/video/demos.js';
import { CAPTURES } from '../scripts/capture-screens.mjs';

const SCREENS = fileURLToPath(new URL('../assets/screens/', import.meta.url));
const inLayout = ([x, y, w, h]) => x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1240 && y + h <= 800;

test('every scene’s rectangles and click sit inside the 1240×800 app window', () => {
  for (const [name, d] of Object.entries(DEMOS)) {
    assert.ok(inLayout(d.focus), `${name}: focus ${d.focus}`);
    assert.ok(inLayout(d.after), `${name}: after ${d.after}`);
    if (d.click) assert.ok(inLayout([d.click[0], d.click[1], 1, 1]), `${name}: click ${d.click}`);
  }
});

test('every captured screen is used by a scene, and exists at 2x', () => {
  const used = new Set(Object.values(DEMOS).flatMap((d) => [d.from, d.to]));
  for (const screen of Object.values(CAPTURES)) {
    assert.ok(used.has(screen), `${screen} is captured but no scene uses it`);
    const file = path.join(SCREENS, `${screen}.jpg`);
    assert.ok(fs.existsSync(file), `${screen}.jpg is missing`);
    // JPEG size from the SOF0/SOF2 marker: drawn at twice the 1240×800 layout.
    const buf = fs.readFileSync(file);
    let i = 2;
    while (i < buf.length && !(buf[i] === 0xff && (buf[i + 1] === 0xc0 || buf[i + 1] === 0xc2))) i += 2 + buf.readUInt16BE(i + 2);
    assert.deepEqual([buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)], [2480, 1600], `${screen}.jpg size`);
  }
});

test('the lookalike scene can open a Short: its first action is a click', () => {
  assert.ok(DEMOS.lookalike.click);
  assert.notEqual(DEMOS.lookalike.from, DEMOS.lookalike.to);
});
