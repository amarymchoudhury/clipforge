/**
 * Visual analysis of the source video, used next to the transcript.
 *
 * What it measures (OpenCV, CPU, see scripts/vision.py): scene changes, movement relative to the rest of the
 * video, how often people are on screen, and a weak smile signal. These are signals about what is visible.
 * They are not emotion recognition. They nudge scores and are shown to the language model as hints.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './ffmpeg.ts';
import { config } from '../config.ts';
import { log } from '../log.ts';
import type { ClipAnalysis } from '../../../shared/types.ts';
import type { Sentence } from './sentences.ts';

export const VISION_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/vision.py');

export interface VisualSample {
  t: number;
  motion: number;
  cut: boolean;
  faces: number;
  face_area: number;
  smiles: number;
  luma: number;
}

export interface VisualScan {
  available: boolean;
  facesAvailable: boolean;
  step: number;
  samples: VisualSample[];
  /** Median motion of the whole video; clip motion is judged relative to it. */
  baselineMotion: number;
}

export const NO_VISUAL: VisualScan = { available: false, facesAvailable: false, step: 2, samples: [], baselineMotion: 0.02 };

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** Build a scan object from raw script output (also used by tests). */
export function buildScan(raw: { step?: number; faces_available?: boolean; samples?: VisualSample[] }): VisualScan {
  const samples = (raw.samples ?? []).filter((s) => Number.isFinite(s.t));
  return {
    available: samples.length > 0,
    facesAvailable: !!raw.faces_available,
    step: raw.step ?? 2,
    samples,
    baselineMotion: Math.max(0.004, median(samples.map((s) => s.motion).filter((m) => m > 0))),
  };
}

/** Scan the whole video once. Returns NO_VISUAL if Python/OpenCV is unavailable, so analysis continues with the transcript alone. */
export async function scanVideo(video: string, dir: string, onProgress: (pct: number) => void, durationSeconds: number): Promise<VisualScan> {
  const out = path.join(dir, 'visual_scan.json');
  // Keep the sample count bounded for very long videos (about 4000 samples at most).
  const step = Math.min(6, Math.max(2, Math.ceil(durationSeconds / 4000)));
  try {
    const r = await run(config.PYTHON_PATH, [VISION_SCRIPT, 'scan', video, '--out', out, '--step', String(step)], {
      timeoutMs: 2 * 60 * 60 * 1000,
      captureStdout: false,
      onStderrLine: (line) => {
        const m = /^PROGRESS (\d+)/.exec(line);
        if (m) onProgress(Number(m[1]));
      },
    });
    if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').pop() || `exit ${r.code}`);
    return buildScan(JSON.parse(fs.readFileSync(out, 'utf8')));
  } catch (e) {
    log.warn('Visual scan unavailable, continuing with the transcript only:', (e as Error).message);
    return NO_VISUAL;
  } finally {
    fs.rmSync(out, { force: true });
  }
}

export interface VisualStats {
  samples: number;
  meanMotionRel: number;
  peakMotionRel: number;
  sceneCuts: number;
  faceRatio: number;
  smileRatio: number;
  faceChanges: number;
  maxFaceArea: number;
}

/** Aggregate samples inside [start, end]. Returns null if the scan has no samples there. */
export function visualStats(scan: VisualScan, start: number, end: number): VisualStats | null {
  if (!scan.available) return null;
  const inRange = scan.samples.filter((s) => s.t >= start - scan.step / 2 && s.t <= end + scan.step / 2);
  if (inRange.length < 2) return null;
  const base = scan.baselineMotion;
  const motions = inRange.map((s) => s.motion / base);
  let changes = 0;
  for (let i = 1; i < inRange.length; i++) if (inRange[i]!.faces !== inRange[i - 1]!.faces) changes++;
  return {
    samples: inRange.length,
    meanMotionRel: motions.reduce((a, b) => a + b, 0) / motions.length,
    peakMotionRel: Math.max(...motions),
    // The first sample's cut flag refers to the time before the clip, so ignore it.
    sceneCuts: inRange.slice(1).filter((s) => s.cut).length,
    faceRatio: inRange.filter((s) => s.faces > 0).length / inRange.length,
    smileRatio: inRange.filter((s) => s.smiles > 0).length / inRange.length,
    faceChanges: changes,
    maxFaceArea: Math.max(...inRange.map((s) => s.face_area)),
  };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** 0..100 visual interest. A heuristic over measurable things; it never decides a clip on its own (10% of the overall score). */
export function visualScore(st: VisualStats, facesAvailable: boolean): number {
  let s = 45;
  s += clamp((st.meanMotionRel - 1) * 12, -10, 15); // livelier than the rest of the video
  s += clamp((st.peakMotionRel - 2) * 4, 0, 8); // a burst of movement
  s += Math.min(12, st.sceneCuts * 4); // visual variety
  if (facesAvailable) {
    s += st.faceRatio * 12 - (st.faceRatio < 0.2 ? 8 : 0); // people on screen hold attention
    s += Math.min(10, st.smileRatio * 20);
    s += Math.min(5, st.faceChanges * 2);
  }
  return Math.round(clamp(s, 0, 100));
}

export function visualTags(st: VisualStats, facesAvailable: boolean): string[] {
  const tags: string[] = [];
  if (st.sceneCuts >= 1) tags.push(st.sceneCuts === 1 ? 'scene change' : 'scene changes');
  if (st.meanMotionRel >= 1.6 || st.peakMotionRel >= 4) tags.push('lively movement');
  if (st.meanMotionRel <= 0.5 && st.sceneCuts === 0) tags.push('static shot');
  if (facesAvailable) {
    if (st.faceRatio >= 0.7) tags.push('people on screen');
    if (st.faceRatio < 0.2) tags.push('no clear face');
    if (st.smileRatio >= 0.25) tags.push('smiling');
    if (st.maxFaceArea >= 0.08) tags.push('close-up');
  }
  return tags;
}

export function summariseVisual(scan: VisualScan, start: number, end: number): NonNullable<ClipAnalysis['visual']> | null {
  const st = visualStats(scan, start, end);
  if (!st) return null;
  return {
    energy: visualScore(st, scan.facesAvailable),
    scene_cuts: st.sceneCuts,
    face_ratio: Math.round(st.faceRatio * 100) / 100,
    smile_ratio: Math.round(st.smileRatio * 100) / 100,
    peak_motion: Math.round(st.peakMotionRel * 10) / 10,
    tags: visualTags(st, scan.facesAvailable),
  };
}

/**
 * One short phrase per sentence describing what the frames show, only where something is notable.
 * These go into the transcript the model reads, so it can tell a visual beat from a talking-head stretch.
 */
export function sentenceHints(sentences: Sentence[], scan: VisualScan): (string | undefined)[] {
  if (!scan.available) return sentences.map(() => undefined);
  // Samples are sorted by time; walk them with a moving pointer.
  const hints: (string | undefined)[] = [];
  let lo = 0;
  for (const s of sentences) {
    const a = s.start - scan.step / 2;
    const b = s.end + scan.step / 2;
    while (lo < scan.samples.length && scan.samples[lo]!.t < a) lo++;
    let hi = lo;
    while (hi < scan.samples.length && scan.samples[hi]!.t <= b) hi++;
    const slice = scan.samples.slice(lo, hi);
    if (!slice.length) {
      hints.push(undefined);
      continue;
    }
    const parts: string[] = [];
    if (slice.some((x, i) => i > 0 && x.cut)) parts.push('scene change');
    const peak = Math.max(...slice.map((x) => x.motion / scan.baselineMotion));
    if (peak >= 4) parts.push('sudden movement');
    if (scan.facesAvailable) {
      const maxFaces = Math.max(...slice.map((x) => x.faces));
      if (maxFaces >= 2) parts.push(`${maxFaces} people visible`);
      if (slice.some((x) => x.smiles > 0)) parts.push('someone smiling');
    }
    hints.push(parts.length ? parts.join(', ') : undefined);
  }
  return hints;
}
