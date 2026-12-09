import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  INK_DARK,
  INK_LIGHT,
  MIN_LIGHT_INK_CONTRAST,
  FOCUSABLE,
  addIdRef,
  assetMark,
  assetMarkSize,
  contrast,
  luminance,
  parseColor,
  readableInk,
  removeIdRef,
  rovingIndex,
  trapIndex
} from '../src/renderer/src/components/uiKit.ts'
import { WALLET_REGISTRY, TRACK_ONLY_WALLETS } from '../src/shared/walletRegistry.ts'
import { CHAINS, TOKENS } from '../src/shared/chains.ts'

test('parseColor reads hex and rgb() and rejects the rest', () => {
  assert.deepEqual(parseColor('#fff'), [255, 255, 255])
  assert.deepEqual(parseColor('#F6851B'), [246, 133, 27])
  assert.deepEqual(parseColor('#f6851bcc'), [246, 133, 27])
  assert.deepEqual(parseColor(' rgb(10, 20, 30) '), [10, 20, 30])
  assert.deepEqual(parseColor('rgba(10 20 30 / 0.5)'), [10, 20, 30])
  assert.equal(parseColor('rgb(300, 0, 0)'), null)
  assert.equal(parseColor('var(--accent)'), null)
  assert.equal(parseColor('#ggg'), null)
  assert.equal(parseColor(''), null)
  assert.equal(parseColor(null), null)
  assert.equal(parseColor(undefined), null)
})

test('luminance and contrast follow WCAG', () => {
  assert.equal(luminance([0, 0, 0]), 0)
  assert.equal(luminance([255, 255, 255]), 1)
  assert.equal(contrast(1, 0), 21)
  assert.equal(contrast(0, 1), 21)
  assert.equal(contrast(0.5, 0.5), 1)
})

test('readableInk keeps white on strong colours and switches to dark on light ones', () => {
  for (const c of ['#f6851b', '#0052ff', '#121212', '#e33e3f', '#627eea', '#f7931a']) assert.equal(readableInk(c), INK_LIGHT, c)
  for (const c of ['#d5ff5c', '#00f0ff', '#80ef6e', '#ffffff', '#f0b90b']) assert.equal(readableInk(c), INK_DARK, c)
  assert.equal(readableInk(''), INK_LIGHT)
  assert.equal(readableInk('var(--x)'), INK_LIGHT)
})

test('every wallet, network and token colour gets ink that stands out from it', () => {
  const colours = [
    ...[...WALLET_REGISTRY, ...TRACK_ONLY_WALLETS].map((w) => [w.name, w.color]),
    ...CHAINS.map((c) => [c.name, c.color]),
    ...TOKENS.filter((t) => t.color).map((t) => [t.symbol, t.color])
  ]
  assert.ok(colours.length > 50)
  for (const [name, colour] of colours) {
    const bg = luminance(parseColor(colour))
    const ink = luminance(parseColor(readableInk(colour)))
    assert.ok(contrast(bg, ink) >= MIN_LIGHT_INK_CONTRAST, `${name} (${colour})`)
  }
})

test('assetMark shows up to three letters or digits of a symbol', () => {
  assert.equal(assetMark('ETH'), 'ETH')
  assert.equal(assetMark('USDC.e'), 'USD')
  assert.equal(assetMark('wBTC'), 'wBT')
  assert.equal(assetMark('OP'), 'OP')
  assert.equal(assetMark('$WIF'), '$WI')
  assert.equal(assetMark('...'), '...')
  assert.equal(assetMark(''), '?')
})

test('assetMarkSize gives short marks a larger face and never goes below 7px', () => {
  assert.ok(assetMarkSize('S', 22) > assetMarkSize('OP', 22))
  assert.ok(assetMarkSize('OP', 22) > assetMarkSize('ETH', 22))
  assert.equal(assetMarkSize('ETH', 10), 7)
})

test('rovingIndex moves with arrows, wraps, and jumps with Home/End', () => {
  assert.equal(rovingIndex('ArrowRight', 0, 3), 1)
  assert.equal(rovingIndex('ArrowDown', 2, 3), 0)
  assert.equal(rovingIndex('ArrowLeft', 0, 3), 2)
  assert.equal(rovingIndex('ArrowUp', 1, 3), 0)
  assert.equal(rovingIndex('Home', 2, 3), 0)
  assert.equal(rovingIndex('End', 0, 3), 2)
  assert.equal(rovingIndex('ArrowRight', -1, 3), 1)
  assert.equal(rovingIndex('Enter', 0, 3), null)
  assert.equal(rovingIndex('ArrowRight', 0, 0), null)
})

test('trapIndex wraps Tab at both ends of a dialog and leaves the middle alone', () => {
  assert.equal(trapIndex(2, 3, false), 0)
  assert.equal(trapIndex(0, 3, true), 2)
  assert.equal(trapIndex(1, 3, false), null)
  assert.equal(trapIndex(1, 3, true), null)
  assert.equal(trapIndex(-1, 3, false), 0)
  assert.equal(trapIndex(-1, 3, true), 2)
  assert.equal(trapIndex(-1, 0, false), -1)
  assert.equal(trapIndex(0, 1, false), 0)
})

test('addIdRef and removeIdRef edit an id list without duplicates', () => {
  assert.equal(addIdRef(null, 'a'), 'a')
  assert.equal(addIdRef('a b', 'a'), 'a b')
  assert.equal(addIdRef(' a  b ', 'c'), 'a b c')
  assert.equal(removeIdRef('a b c', 'b'), 'a c')
  assert.equal(removeIdRef('b', 'b'), '')
  assert.equal(removeIdRef(undefined, 'b'), '')
})

test('FOCUSABLE skips disabled and hidden controls', () => {
  assert.match(FOCUSABLE, /button:not\(\[disabled\]\)/)
  assert.match(FOCUSABLE, /input:not\(\[disabled\]\):not\(\[type="hidden"\]\)/)
  assert.match(FOCUSABLE, /\[tabindex\]:not\(\[tabindex="-1"\]\)/)
})
