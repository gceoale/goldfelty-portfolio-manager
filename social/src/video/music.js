// The music: a track from the music folder, cut so its drop lands on the
// Short's payoff. The folder's tracks.json lists each track's drops
// (seconds where the bass comes back hard, best first) and its licence.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function loadTracks(dir) {
  if (!dir) return [];
  try {
    const { tracks = [] } = JSON.parse(fs.readFileSync(path.join(dir, 'tracks.json'), 'utf8'));
    return tracks
      .filter((t) => t.file && Array.isArray(t.drops) && t.drops.length && fs.existsSync(path.join(dir, t.file)))
      .map((t) => ({ ...t, path: path.join(dir, t.file) }));
  } catch {
    return [];
  }
}

// The same seed always gets the same track; tracks in `recent` (file names)
// are skipped while there are others.
export function pickTrack(tracks, seed, recent = []) {
  const fresh = tracks.filter((t) => !recent.includes(t.file));
  const pool = fresh.length ? fresh : tracks;
  if (!pool.length) return null;
  const h = crypto.createHash('sha256').update(String(seed)).digest().readUInt32BE(0);
  const track = pool[h % pool.length];
  return { file: track.path, name: track.file, drop: track.drops[0] };
}

// Where to start the track so the drop lands `dropAt` seconds into the video.
export function musicStart(drop, dropAt) {
  return Math.max(0, drop - dropAt);
}

// The music's level over time, lowered while someone is speaking.
export function duckExpression(lines, { level = 0.34, ducked = 0.11 } = {}) {
  if (!lines.length) return String(level);
  const during = lines.map((l) => `between(t,${l.start.toFixed(3)},${l.end.toFixed(3)})`).join('+');
  return `if(${during},${ducked},${level})`;
}
