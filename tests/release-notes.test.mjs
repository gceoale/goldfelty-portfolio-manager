// The text of each GitHub release: one version's section of the notes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { releaseNotesFor } from '../scripts/release-notes.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const NOTES = `## Goldfelty 2.1.0

New in two-one.

**Bold.** More text.

## Goldfelty 2.0.0

Two-oh.

## What arrived in 1.9

The old style.
`

test('returns just that version’s section, without its heading', () => {
  assert.equal(releaseNotesFor(NOTES, '2.1.0'), 'New in two-one.\n\n**Bold.** More text.\n')
  assert.equal(releaseNotesFor(NOTES, '2.0.0'), 'Two-oh.\n')
})

test('reads the older “What arrived in” headings as x.y.0', () => {
  assert.equal(releaseNotesFor(NOTES, '1.9.0'), 'The old style.\n')
})

test('returns null for a version with no section, or an empty one', () => {
  assert.equal(releaseNotesFor(NOTES, '2.2.0'), null)
  assert.equal(releaseNotesFor(NOTES, '2.1'), null)
  assert.equal(releaseNotesFor('## Goldfelty 3.0.0\n\n', '3.0.0'), null)
})

test('the version in package.json has release notes', () => {
  const { version } = JSON.parse(read('package.json'))
  assert.ok(releaseNotesFor(read('.github/RELEASE_NOTES.md'), version), `no notes for ${version}`)
})

test('the release workflow publishes this version’s notes, not an empty body', () => {
  const yml = read('.github/workflows/release.yml')
  const publish = yml.slice(yml.indexOf('\n  publish:'))
  // The publish job needs the repository to read the notes, checked out
  // before the installers are downloaded (checkout empties the folder).
  const checkout = publish.indexOf('actions/checkout@')
  const download = publish.indexOf('actions/download-artifact@')
  assert.ok(checkout > 0 && checkout < download, 'publish job checks out the repo before downloading')
  assert.match(publish, /node scripts\/release-notes\.mjs "\$VERSION" notes\/release\.md/)
  assert.match(publish, /body_path: notes\/release\.md/)
  // And the long builds don't start for a version without notes.
  const testJob = yml.slice(yml.indexOf('\n  test:'), yml.indexOf('\n  build:'))
  assert.match(testJob, /node scripts\/release-notes\.mjs "\$VERSION"/)
})
