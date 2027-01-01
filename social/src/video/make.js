// Script -> timing -> sound -> frames -> MP4.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPath, appendLog } from '../store.js';
import { loadFacts } from '../generate.js';
import { loadQueue } from '../queue.js';
import { score } from '../metrics.js';
import { recentHooks, recentTitles } from '../hook.js';
import { writeVideo, normalizeSpec, MAX_SECONDS } from './script.js';
import { buildTimeline } from './timeline.js';
import { speak, fishKey } from './voice.js';
import { loadTracks, pickTrack, musicStart } from './music.js';
import { STORY_MAX_SECONDS } from './story.js';
import { DEMOS, loadAssets } from './demos.js';
import { findFfmpeg, makeSfx, makeBed, mixAudio, playerHtml, renderFrames } from './render.js';

export const SAMPLE = fileURLToPath(new URL('./sample.json', import.meta.url));

export function slug(s) {
  return String(s).toLowerCase().replace(/#\w+/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'video';
}

// What earlier videos were about, and how they did, so the next one differs
// and leans toward what worked.
export function videoHistory(items) {
  const videos = items.filter((i) => i.kind === 'video' && i.content.premise);
  const recentPremises = videos.slice(-15).map((i) => i.content.premise);
  const measured = videos.filter((i) => i.status === 'posted' && i.metrics).sort((a, b) => score(b.metrics) - score(a.metrics));
  const lessons = measured.length >= 3
    ? measured
      .map((i) => `- ${i.metrics.views} views, ${i.metrics.likes} likes, ${i.metrics.replies} comments: ${i.content.premise}`)
      .slice(0, 6)
      .join('\n')
    : '';
  return { recentPremises, recentHooks: recentHooks(items, 'youtube'), recentTitles: recentTitles(items, 'youtube'), lessons };
}

// How far past the usual length a spoken Short may run.
export const VOICE_SLACK = 2.5;

export async function makeVideo(deps, { client, spec, format = '', log = deps.log, outDir = dataPath('videos/made'), musicDir = dataPath('music'), recentTracks = [] } = {}) {
  const config = deps.config;
  let finalSpec = spec ? normalizeSpec(spec) : null;
  let review = null;
  if (!finalSpec) {
    const history = videoHistory(loadQueue().items);
    ({ spec: finalSpec, review } = await writeVideo(client, { config, facts: loadFacts(), ...history, format, log }));
  }
  const ffmpeg = await findFfmpeg(config);
  // The voice-over first: spoken lines can stretch their beats.
  let voice = [];
  if (finalSpec.beats.some((b) => b.say)) {
    const key = fishKey();
    for (const b of finalSpec.beats) voice.push(b.say ? await speak(b.say, { key, ffmpeg }) : null);
  }
  const timeline = buildTimeline(finalSpec, DEMOS, { voice });
  const spoken = timeline.beats.filter((b) => b.kind !== 'founding').at(-1).end;
  const cap = finalSpec.format === 'story' ? STORY_MAX_SECONDS + VOICE_SLACK + 1.5 : MAX_SECONDS + VOICE_SLACK;
  if (spoken > cap) {
    throw new Error(`With the voice-over the Short runs ${spoken.toFixed(1)} seconds; keep it under ${cap}. Shorten the spoken lines.`);
  }
  // A track cut so its drop lands on the payoff.
  const picked = pickTrack(loadTracks(musicDir), finalSpec.title, recentTracks);
  const track = picked ? { file: picked.file, start: musicStart(picked.drop, timeline.dropAt) } : null;

  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date(deps.now()).toISOString().slice(0, 10);
  const base = path.join(outDir, `${stamp}-${slug(finalSpec.title)}`);
  const audio = `${base}.m4a`;
  const cache = dataPath('cache/sfx');
  const sfxFiles = await makeSfx(ffmpeg, cache);
  const bed = await makeBed(ffmpeg, timeline.duration, path.join(cache, `bed-${timeline.duration.toFixed(2)}.wav`));
  const { music } = await mixAudio({
    ffmpeg,
    lines: timeline.lines,
    track,
    sfxEvents: timeline.sfx,
    sfxFiles,
    duration: timeline.duration,
    musicDir,
    seed: finalSpec.title,
    output: audio,
    bed,
  });
  if (music) log(`Music: ${path.basename(music)}`);

  const html = playerHtml({ timeline, assets: loadAssets([...new Set(finalSpec.beats.map((b) => b.demo))]) });
  const file = `${base}.mp4`;
  const started = Date.now();
  let lastPct = -1;
  await renderFrames({
    ffmpeg,
    html,
    audio,
    output: file,
    onProgress: (p) => {
      const pct = Math.floor(p * 10) * 10;
      if (pct !== lastPct) {
        lastPct = pct;
        log(`Rendering… ${pct}%`);
      }
    },
  });
  fs.rmSync(audio, { force: true });
  fs.writeFileSync(`${base}.json`, JSON.stringify({ spec: finalSpec, review, music: picked?.name ?? null, duration: timeline.duration }, null, 2));
  appendLog(`made video ${path.basename(file)} (${timeline.duration.toFixed(1)}s, ${Math.round((Date.now() - started) / 1000)}s to render)`);
  return { file, spec: finalSpec, review, duration: timeline.duration };
}
