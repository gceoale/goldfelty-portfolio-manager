// Checks on the design tokens in the global stylesheet: both themes are
// complete and in step, every token used is defined, and the text and focus
// colours stay readable on the surfaces they sit on.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The custom properties declared in the first block that follows `marker`. */
function tokens(marker) {
  const at = css.indexOf(marker)
  assert.notEqual(at, -1, `missing block: ${marker}`)
  const open = css.indexOf('{', at + marker.length - 1)
  const body = css.slice(open + 1, css.indexOf('}', open))
  const out = new Map()
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim())
  return out
}

const light = tokens(':root {')
const darkMedia = tokens(":root:not([data-theme='light'])")
const darkForced = tokens(":root[data-theme='dark']")

// Tokens that are not colours, so they are the same in both themes.
const THEMELESS = /^--(font|serif|mono|fs-|lh|weight-|space-|radius|ease|dur)/

test('both dark blocks declare exactly the same tokens and values', () => {
  assert.deepEqual([...darkMedia], [...darkForced])
})

test('every colour token has a dark value, and dark declares nothing light lacks', () => {
  for (const name of light.keys()) {
    if (THEMELESS.test(name) || light.get(name).startsWith('var(')) continue
    assert.ok(darkMedia.has(name), `${name} has no dark value`)
  }
  for (const name of darkMedia.keys()) assert.ok(light.has(name), `${name} is only defined in dark`)
})

test('every token the stylesheet uses is defined', () => {
  for (const m of css.matchAll(/var\((--[a-z0-9-]+)/g)) assert.ok(light.has(m[1]), `${m[1]} is used but not defined`)
})

function rgb(hex) {
  const h = hex.replace('#', '')
  assert.equal(h.length, 6, `expected a 6-digit hex colour, got ${hex}`)
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
}

function luminance(hex) {
  const [r, g, b] = rgb(hex).map((c) => {
    c /= 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

for (const [theme, t] of [
  ['light', light],
  ['dark', new Map([...light, ...darkMedia])]
]) {
  test(`${theme}: text colours meet WCAG AA (4.5:1) on the surfaces they sit on`, () => {
    for (const fg of ['--text', '--text-2', '--text-3', '--gold-text', '--up', '--down']) {
      for (const bg of ['--bg', '--bg-sidebar', '--bg-raised']) {
        const ratio = contrast(t.get(fg), t.get(bg))
        assert.ok(ratio >= 4.5, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`)
      }
    }
    const onAccent = contrast(t.get('--accent-text'), t.get('--accent'))
    assert.ok(onAccent >= 4.5, `--accent-text on --accent is ${onAccent.toFixed(2)}:1`)
  })

  test(`${theme}: the focus ring is solid and stands out (3:1) on every surface`, () => {
    assert.match(t.get('--focus'), /^#[0-9a-f]{6}$/i, 'the focus colour must be opaque')
    for (const bg of ['--bg', '--bg-sidebar', '--bg-raised', '--bg-subtle', '--bg-field']) {
      const ratio = contrast(t.get('--focus'), t.get(bg))
      assert.ok(ratio >= 3, `--focus on ${bg} is ${ratio.toFixed(2)}:1`)
    }
  })
}

test('reduced motion switches off entrances, pulses and shimmer', () => {
  const at = css.indexOf('@media (prefers-reduced-motion: reduce)')
  assert.notEqual(at, -1)
  const block = css.slice(at)
  for (const sel of ['.page-body', '.skeleton', '.chart-now-ring', '.toast', '.sheet']) assert.ok(block.includes(sel), `${sel} still animates`)
  assert.match(block, /transition-duration:\s*0\.01ms !important/)
})

test('one visible focus ring for keyboard users', () => {
  assert.match(css, /:focus-visible\s*\{\s*outline:\s*2px solid var\(--focus\)/)
  assert.doesNotMatch(css, /:focus-visible\s*\{[^}]*outline:\s*(none|0)/, 'a focus ring is switched off')
})
