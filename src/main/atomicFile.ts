import { closeSync, fchmodSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Replace `path` with `data` so that a crash or power cut leaves either the
 * old file or the new one, never a mix or an empty file.
 *
 * The data goes to a temporary file that only this user can read (0600, set
 * explicitly in case an old temporary file was left with looser modes), is
 * flushed to disk, and is then renamed over the target. The directory is
 * flushed too, so the rename itself survives a power cut. Windows has no
 * POSIX modes or directory fsync; the user data folder's ACLs cover access.
 */
export function writeFileAtomic(path: string, data: string | Buffer): void {
  const tmp = `${path}.tmp`
  const fd = openSync(tmp, 'w', 0o600)
  try {
    if (process.platform !== 'win32') fchmodSync(fd, 0o600)
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
    let written = 0
    while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written)
    fsyncSync(fd)
  } catch (error) {
    closeSync(fd)
    rmSync(tmp, { force: true })
    throw error
  }
  closeSync(fd)
  renameSync(tmp, path)
  syncDir(dirname(path))
}

function syncDir(dir: string): void {
  if (process.platform === 'win32') return
  let fd: number | null = null
  try {
    fd = openSync(dir, 'r')
    fsyncSync(fd)
  } catch {
    // Some file systems refuse fsync on a directory; the file itself is synced.
  } finally {
    if (fd !== null) closeSync(fd)
  }
}
