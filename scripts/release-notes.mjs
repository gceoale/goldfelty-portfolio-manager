#!/usr/bin/env node
// Writes one version's section of .github/RELEASE_NOTES.md: the text of its
// GitHub release.
//
//   node scripts/release-notes.mjs 1.4.0             print it
//   node scripts/release-notes.mjs 1.4.0 notes.md    write it to notes.md
//
// Exits 1 when the notes have no section for that version, so a release is
// never published with empty or someone else's notes.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseReleaseNotes } from './build-site-pages.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The notes for one version (no heading), or null when there are none. */
export function releaseNotesFor(md, version) {
  const release = parseReleaseNotes(md).find((r) => r.version === version)
  return release && release.body ? `${release.body}\n` : null
}

function main() {
  const [version, out] = process.argv.slice(2)
  if (!version) {
    console.error('Usage: node scripts/release-notes.mjs <version> [file]')
    process.exit(2)
  }
  const notes = releaseNotesFor(readFileSync(join(ROOT, '.github/RELEASE_NOTES.md'), 'utf8'), version)
  if (!notes) {
    console.error(`.github/RELEASE_NOTES.md has no "## Goldfelty ${version}" section. Add one before releasing.`)
    process.exit(1)
  }
  if (out) writeFileSync(out, notes)
  else process.stdout.write(notes)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
