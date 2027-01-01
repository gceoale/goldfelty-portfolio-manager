#!/usr/bin/env node
// Captures the real app's screens for the Short maker's scenes
// (src/video/demos.js), so they can be re-taken after a UI change.
//
//   node social/scripts/capture-screens.mjs            build the app, run the e2e, save
//   node social/scripts/capture-screens.mjs --no-build  reuse the last build
//
// It runs the repository's end-to-end test (scripts/e2e.cjs) at twice the
// pixel density with notification toasts hidden. That test uses fake wallets
// and a mock price feed, so every balance on screen is demo data, never
// anyone's real holdings. The chosen screenshots are saved as JPEGs in
// social/assets/screens, and boxes.json (where buttons sit in the 1240×800
// layout) is printed for the scenes' click targets.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SOCIAL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(SOCIAL, '..');
const SCREENS = path.join(SOCIAL, 'assets', 'screens');

// e2e screenshot name -> screen name used by demos.js.
export const CAPTURES = {
  '07b-overview-chart': 'overview-chart',
  '07d-palette-results': 'palette',
  '09b-send-review-tiered': 'send-review-big',
  '09c-lookalike-form': 'lookalike-form',
  '09d-lookalike-warning': 'lookalike-warning',
  '13h-send-btc-review': 'send-btc-review',
  '13i-sent-btc': 'sent-btc',
  '15-send-dark': 'send-dark',
  '16-locked': 'locked',
  '17-connect-dark': 'connect-dark',
  '17b-connect-ledger': 'connect-ledger',
};

function main() {
  const build = !process.argv.includes('--no-build');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'goldfelty-screens-'));
  if (build) execFileSync('npx', ['electron-vite', 'build'], { cwd: ROOT, stdio: 'inherit' });
  execFileSync('node', ['scripts/e2e.cjs'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, E2E_SCALE: '2', E2E_CLEAN: '1', SHOT_DIR: out },
  });
  fs.mkdirSync(SCREENS, { recursive: true });
  for (const [shot, name] of Object.entries(CAPTURES)) {
    const png = path.join(out, `${shot}.png`);
    if (!fs.existsSync(png)) throw new Error(`The e2e run took no ${shot}.png`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-q:v', '3', path.join(SCREENS, `${name}.jpg`)]);
    console.log(`saved ${name}.jpg`);
  }
  const boxes = path.join(out, 'boxes.json');
  if (fs.existsSync(boxes)) console.log(`\nWhere things are (x, y, width, height in the 1240×800 layout):\n${fs.readFileSync(boxes, 'utf8')}`);
  fs.rmSync(out, { recursive: true, force: true });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
