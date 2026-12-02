import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from './ffmpeg.ts';
import { config } from '../config.ts';
import { log } from '../log.ts';
import { cropWindowFraction, DEFAULT_CROP, parseSamples, planFraming, type Framing } from './framing.ts';
import { VISION_SCRIPT } from './visual.ts';
import type { AspectRatio, CropSettings } from '../../../shared/types.ts';

export { cropWindowFraction, DEFAULT_CROP };

interface Sample {
  t: number;
  faces: number[][];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0.5;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[i]!;
}

/**
 * Decide framing from face samples (pure function, unit tested):
 * - no faces            -> centred crop slightly above middle
 * - faces in one area   -> centre on the dominant speaker
 * - faces spread wider than the crop window (several speakers apart) -> blurred fill so nobody is cut off
 */
export function decideCrop(samples: Sample[], srcW: number, srcH: number, target: AspectRatio): CropSettings {
  if (srcW <= 0 || srcH <= 0) return { ...DEFAULT_CROP };
  const windowFrac = cropWindowFraction(srcW, srcH, target);
  if (windowFrac >= 0.999) return { ...DEFAULT_CROP, center_x: 0.5, center_y: 0.5 };

  // The largest face in each sample is the most likely speaker / main subject.
  const mains: { x: number; y: number; area: number }[] = [];
  const all: number[] = [];
  for (const s of samples) {
    if (s.faces.length === 0) continue;
    const f = [...s.faces].sort((a, b) => b[2]! * b[3]! - a[2]! * a[3]!)[0]!;
    mains.push({ x: f[0]!, y: f[1]!, area: f[2]! * f[3]! });
    for (const g of s.faces) all.push(g[0]!);
  }
  if (mains.length < Math.max(2, samples.length * 0.15)) return { ...DEFAULT_CROP };

  const xs = mains.map((m) => m.x).sort((a, b) => a - b);
  const ys = mains.map((m) => m.y).sort((a, b) => a - b);
  const spread = percentile(xs, 0.9) - percentile(xs, 0.1);
  const allSorted = [...all].sort((a, b) => a - b);
  const allSpread = percentile(allSorted, 0.95) - percentile(allSorted, 0.05);

  if (spread > windowFrac * 0.8 || allSpread > windowFrac * 1.15) {
    return { mode: 'blur_fill', center_x: 0.5, center_y: 0.5, zoom: 1 };
  }
  const cx = percentile(xs, 0.5);
  const cy = percentile(ys, 0.5);
  // keep the window inside the frame
  const half = windowFrac / 2;
  return { mode: 'auto', center_x: Math.min(1 - half, Math.max(half, cx)), center_y: Math.min(0.75, Math.max(0.3, cy)), zoom: 1 };
}

/**
 * Sample one clip at 5 frames per second, track faces and mouth movement, and plan the framing.
 * Falls back to a centred crop if Python/OpenCV is unavailable or fails.
 */
export async function detectFraming(video: string, start: number, end: number, srcW: number, srcH: number, target: AspectRatio): Promise<Framing> {
  if (cropWindowFraction(srcW, srcH, target) >= 0.999) return { crop: { ...DEFAULT_CROP, center_x: 0.5, center_y: 0.5 }, reason: 'no_crop_needed' };
  const out = path.join(os.tmpdir(), `clipforge-track-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  try {
    const r = await run(config.PYTHON_PATH, [VISION_SCRIPT, 'track', video, '--start', start.toFixed(2), '--end', end.toFixed(2), '--out', out, '--fps', '5'], { timeoutMs: 240_000, captureStdout: false });
    if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').pop() || `exit ${r.code}`);
    const t = JSON.parse(fs.readFileSync(out, 'utf8')) as { width: number; height: number; samples: { t: number; faces: number[][] }[] };
    return planFraming(parseSamples(t.samples), t.width || srcW, t.height || srcH, target, end - start);
  } catch (e) {
    log.warn('Face detection unavailable, using a centred crop:', (e as Error).message);
    return { crop: { ...DEFAULT_CROP }, reason: 'detector_unavailable' };
  } finally {
    fs.rmSync(out, { force: true });
  }
}
