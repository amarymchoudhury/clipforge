/**
 * Optional frame check by a vision-capable language model (VISION_REVIEW=true).
 *
 * Three frames of a candidate clip are sent to the model, which rates how visually engaging the clip looks
 * (visible reaction, expression, action, something interesting on screen) and describes what is visible in
 * a few words. The model is told not to identify people. It only adjusts the visual score (10% of the overall).
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { completeJson, extractJson, type ImageInput } from '../ai/llm.ts';
import { config } from '../config.ts';
import { run } from './ffmpeg.ts';
import { tempDir } from './workspace.ts';
import type { Refined } from './analyse.ts';
import type { VisionResult } from './clipFinder.ts';

const answer = z.object({ visual: z.coerce.number().min(0).max(100), note: z.string().max(200).optional().default('') });

const SYSTEM = `You help choose short-form video clips. You see 3 frames (start, middle, end) from one candidate clip plus its title. Rate from 0 to 100 how visually engaging the clip looks to a viewer: visible reactions or expressions, action, a clear subject, something interesting on screen. A static, dull or unclear picture scores low (30-45); a good talking-head shot with a clear, expressive face is around 55-65; a striking visual or clear reaction is 75+. Do NOT identify anyone and do not guess who people are. Describe what is visible in at most 12 words.
Answer with ONLY JSON: {"visual": 0, "note": ""}`;

export function parseVisionAnswer(raw: string): VisionResult {
  const a = answer.parse(extractJson(raw));
  return { score: Math.round(a.visual), note: a.note.trim() };
}

async function frameAt(source: string, t: number, out: string): Promise<ImageInput | null> {
  const r = await run(config.FFMPEG_PATH, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', t.toFixed(2), '-i', source, '-frames:v', '1', '-vf', 'scale=512:-2', '-q:v', '5', out], { timeoutMs: 60_000, captureStdout: false });
  if (r.code !== 0 || !fs.existsSync(out)) return null;
  return { jpegBase64: fs.readFileSync(out).toString('base64') };
}

/** Build the per-clip vision check for the finder. `source` is the local working copy of the video. */
export function makeVisionCheck(source: string): (clip: Refined) => Promise<VisionResult | null> {
  return async (clip) => {
    const dir = tempDir('vision');
    try {
      const d = clip.end - clip.start;
      const times = [clip.start + d * 0.1, clip.start + d * 0.5, clip.start + d * 0.9];
      const frames: ImageInput[] = [];
      for (let i = 0; i < times.length; i++) {
        const f = await frameAt(source, times[i]!, path.join(dir, `f${i}.jpg`));
        if (f) frames.push(f);
      }
      if (frames.length < 2) return null;
      return parseVisionAnswer(await completeJson(SYSTEM, `Clip title: ${clip.candidate.title}`, 400, frames));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}
