// Real moments in the Goldfelty app that a Short can show: a screen, an
// optional click, and the screen it leads to. The screens come from the
// app's own end-to-end run (`node social/scripts/capture-screens.mjs` runs it
// at 2x), so the wallets and balances are test data; the video marks them
// "demo wallets".
//
// Every rectangle is [x, y, width, height] and every point [x, y], in the
// app's 1240x800 layout; the images themselves are drawn at 2x.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS = fileURLToPath(new URL('../../assets/', import.meta.url));

export const DEMOS = {
  connect: {
    about: 'Connecting a wallet: Rabby Wallet is picked from a list of 30+ wallets, and it is connected.',
    from: 'connect-sheet',
    to: 'connected',
    focus: [270, 80, 470, 300],
    click: [390, 230],
    after: [250, 60, 560, 220],
  },
  'one-total': {
    about: 'The overview going from one wallet ($8,800) to four wallets (Ethereum, Solana, Bitcoin, and Exodus tracked read-only) adding up to one total ($22,322).',
    from: 'overview-one',
    to: 'overview',
    focus: [235, 70, 470, 70],
    click: null,
    after: [8, 60, 520, 230],
  },
  send: {
    about: 'Sending ETH: the review lists the network fee and Goldfelty’s fee (0.5%, less on big sends, max $150) before anything is sent; click Send; it’s on its way.',
    from: 'send-review',
    to: 'sent',
    focus: [920, 60, 310, 440],
    click: [1078, 470],
    after: [380, 50, 480, 240],
  },
  exodus: {
    about: 'Tracking Exodus, which can’t connect to other apps: paste its address, click Track, and its balances count, read-only.',
    from: 'track-exodus',
    to: 'exodus-wallet',
    focus: [380, 50, 480, 400],
    click: [800, 416],
    after: [8, 50, 960, 190],
  },
  dark: {
    about: 'The overview switching from light to dark mode.',
    from: 'overview',
    to: 'overview-dark',
    focus: [0, 0, 1240, 640],
    click: null,
    after: [0, 0, 1240, 640],
  },
  // From here on: captured by scripts/capture-screens.mjs.
  lookalike: {
    about: 'A send to an address that looks like one used before (same start and end, 0x1111…1111): after Review, a red warning says it’s a different address and that scammers create lookalikes to catch copy and paste, and the Send button stays off until the user ticks “I’ve checked the address character by character”. Nothing is sent.',
    from: 'lookalike-form',
    to: 'lookalike-warning',
    focus: [360, 350, 520, 170],
    click: [833, 500],
    after: [930, 425, 295, 300],
  },
  search: {
    about: 'Cmd+K search: clicking Search opens a box; typing “send” lists the Send page and Send ETH, POL and USDC with their balances.',
    from: 'overview-chart',
    to: 'palette',
    focus: [0, 60, 480, 120],
    click: [111, 97],
    after: [330, 86, 580, 320],
  },
  'big-send': {
    about: 'The review of a 4 ETH ($12,000) send: the Goldfelty fee is 0.47%, because it’s 0.5% of the first $10,000 and 0.3% above that. The network fee and the total are shown before anything is sent.',
    from: 'send-review-big',
    to: 'send-review-big',
    focus: [920, 60, 310, 440],
    click: null,
    after: [920, 290, 310, 190],
  },
  bitcoin: {
    about: 'Sending 0.02 BTC from UniSat: click “Send with UniSat”, and it says Sent; the Goldfelty fee was part of the same transaction.',
    from: 'send-btc-review',
    to: 'sent-btc',
    focus: [920, 70, 310, 470],
    click: [1078, 511],
    after: [390, 56, 460, 265],
  },
  ledger: {
    about: 'Connecting a Ledger over USB: click Ledger, and the steps appear (plug it in, unlock it with its PIN, open the Ethereum app). Goldfelty reads addresses from the Ledger and asks it to sign each transfer, confirmed on its screen; the keys never leave it. With nothing plugged in, it asks you to plug it in and try again. Dark mode.',
    from: 'connect-dark',
    to: 'connect-ledger',
    focus: [560, 150, 560, 170],
    click: [842, 205],
    after: [390, 56, 460, 295],
  },
  lock: {
    about: 'Clicking Lock: the app locks to a password screen (“Goldfelty is locked. Enter your password to continue.”), which notes that Goldfelty never holds your keys and the password only opens its data on this computer. Dark mode.',
    from: 'send-dark',
    to: 'locked',
    focus: [0, 690, 440, 110],
    click: [111, 756],
    after: [430, 200, 380, 360],
  },
  wallets: {
    about: 'The wallet list: Rabby Wallet, Exodus (read-only), Solflare and UniSat, each with its balance.',
    from: 'overview',
    to: 'overview',
    focus: [0, 0, 1240, 640],
    click: null,
    after: [8, 150, 215, 125],
  },
};

export const DEMO_NAMES = Object.keys(DEMOS);

export function demosForPrompt() {
  return Object.entries(DEMOS)
    .map(([name, d]) => `- ${name}: ${d.about}`)
    .join('\n');
}

function dataUrl(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const type = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', woff2: 'font/woff2' }[ext];
  return `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
}

// Screens, fonts and logo as data URLs for the renderer.
export function loadAssets(demoNames) {
  const screens = {};
  for (const name of demoNames) {
    const d = DEMOS[name];
    if (!d) continue;
    for (const s of [d.from, d.to]) {
      if (!screens[s]) screens[s] = dataUrl(path.join(ASSETS, 'screens', `${s}.jpg`));
    }
  }
  return {
    screens,
    demos: Object.fromEntries(demoNames.filter((n) => DEMOS[n]).map((n) => [n, DEMOS[n]])),
    logo: dataUrl(path.join(ASSETS, 'logo.png')),
    serif: dataUrl(path.join(ASSETS, 'fonts', 'instrument-serif.woff2')),
    serifItalic: dataUrl(path.join(ASSETS, 'fonts', 'instrument-serif-italic.woff2')),
  };
}
