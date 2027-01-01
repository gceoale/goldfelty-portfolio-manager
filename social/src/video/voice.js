// The voice-over: each beat's `say` line, spoken by a Fish Audio voice.
// Lines are cached by their text and voice, so re-rendering costs nothing.
//
// The key comes from FISH_API_KEY, or a FISH_API_KEY= line in
// ~/.goldfelty-social/.env. It's never logged.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dataPath } from '../store.js';

const run = promisify(execFile);

export const VOICE = {
  model: 's2.1-pro-free',
  // "Adrian": a clear, grounded narrator (the owner's documentary voice).
  voiceId: 'bf322df2096a46f18c579d0baa36f41d',
  // Shorts talk fast. The free model refuses prosody.speed, so the tempo
  // is changed here, pitch kept.
  speed: 1.22,
};

export function fishKey(env = process.env, file = dataPath('.env')) {
  if (env.FISH_API_KEY) return env.FISH_API_KEY.trim();
  try {
    const line = fs.readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith('FISH_API_KEY='));
    return line ? line.slice('FISH_API_KEY='.length).trim() : '';
  } catch {
    return '';
  }
}

export function voiceCacheKey(text, { voiceId, model, speed }) {
  return crypto.createHash('sha1').update(`${text}|${voiceId}|${model}|${speed}`).digest('hex').slice(0, 16);
}

// Seconds of audio in a file, from ffmpeg's own report.
export async function mediaSeconds(ffmpeg, file) {
  let err = '';
  try {
    await run(ffmpeg, ['-hide_banner', '-i', file]);
  } catch (e) {
    err = String(e.stderr);
  }
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(err);
  if (!m) throw new Error(`Couldn't read the length of ${path.basename(file)}.`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// How each line is finished: trimmed (keeping a breath), sped up with the
// pitch kept, and brought to a loud, even level so it sits on top of the
// music. Bump the version when this changes; the raw takes stay cached.
export const VOICE_FINISH = 'v2';
export function finishFilter(speed) {
  const trim = 'silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.06';
  return `${trim},areverse,${trim},areverse,atempo=${speed},loudnorm=I=-14:TP=-1.5:LRA=7`;
}

// One line -> { file, seconds }.
export async function speak(text, { key, ffmpeg, cacheDir = dataPath('cache/voice'), voice = VOICE, fetchImpl = fetch }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const id = voiceCacheKey(text, voice);
  const raw = path.join(cacheDir, `${id}.raw.wav`);
  const out = path.join(cacheDir, `${id}.${VOICE_FINISH}.wav`);
  if (!fs.existsSync(raw)) {
    if (!key) throw new Error('The voice-over needs a Fish Audio key: set FISH_API_KEY or put FISH_API_KEY=… in ~/.goldfelty-social/.env.');
    const res = await fetchImpl('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', model: voice.model },
      body: JSON.stringify({
        text,
        reference_id: voice.voiceId,
        format: 'wav',
        sample_rate: 44100,
        latency: 'normal',
        normalize: true,
        temperature: 0.7,
        top_p: 0.7,
        prosody: { volume: 0 },
      }),
    });
    if (!res.ok) throw new Error(`Fish Audio refused the voice-over (${res.status}).`);
    fs.writeFileSync(raw, Buffer.from(await res.arrayBuffer()));
  }
  if (!fs.existsSync(out)) {
    await run(ffmpeg, ['-v', 'error', '-y', '-i', raw, '-af', finishFilter(voice.speed), '-ar', '48000', '-ac', '1', out]);
  }
  return { file: out, seconds: await mediaSeconds(ffmpeg, out) };
}
