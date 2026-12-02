/**
 * Vertical framing for clips (pure planning, unit tested).
 *
 * Input: face samples over the clip (from scripts/vision.py track), each face with a tracking id and a
 * mouth-activity value. Output: a CropSettings describing how to turn the wide source into the target frame.
 *
 *  - nobody found                    -> centred crop
 *  - everyone fits in the crop       -> one static crop that keeps everybody in frame
 *  - two people far apart (9:16)     -> split: the two speakers stacked top and bottom
 *  - several people far apart        -> follow: the crop moves to whoever is speaking (mouth activity,
 *                                       with hysteresis so it does not jump around); blurred fill if no
 *                                       reliable speaker signal exists
 */
import type { AspectRatio, CropKeyframe, CropSettings } from '../../../shared/types.ts';

export interface TrackedFace {
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Mouth activity since the previous sample, 0.. (about 0.3+ when talking). */
  mouth: number;
  id: number;
}

export interface FaceSample {
  t: number;
  faces: TrackedFace[];
}

/** Raw rows as printed by vision.py: [cx, cy, w, h, mouth?, id?]. */
export function parseSamples(raw: { t: number; faces: number[][] }[]): FaceSample[] {
  return raw.map((s) => ({
    t: s.t,
    faces: s.faces.map((f, i) => ({ cx: f[0]!, cy: f[1]!, w: f[2]!, h: f[3]!, mouth: f[4] ?? 0, id: f[5] ?? i + 1 })),
  }));
}

export const DEFAULT_CROP: CropSettings = { mode: 'auto', center_x: 0.5, center_y: 0.42, zoom: 1 };

export function cropWindowFraction(srcW: number, srcH: number, target: AspectRatio): number {
  const t = target === '9:16' ? 9 / 16 : target === '1:1' ? 1 : 16 / 9;
  const s = srcW / srcH;
  return s <= t ? 1 : t / s;
}

/** Fraction of the source width that one split panel (aspect 9:8) shows. */
export function splitWindowFraction(srcW: number, srcH: number): number {
  const p = 9 / 8;
  const s = srcW / srcH;
  return s <= p ? 1 : p / s;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0.5;
};
const r3 = (n: number) => Math.round(n * 1000) / 1000;

interface Track {
  id: number;
  seen: { t: number; face: TrackedFace }[];
  presence: number;
  x: number;
  y: number;
}

/** Group faces by tracking id and keep only faces that persist (this drops brief false detections). */
export function persistentTracks(samples: FaceSample[], minPresence = 0.25): Track[] {
  const byId = new Map<number, { t: number; face: TrackedFace }[]>();
  for (const s of samples) for (const f of s.faces) (byId.get(f.id) ?? byId.set(f.id, []).get(f.id)!).push({ t: s.t, face: f });
  const tracks: Track[] = [];
  for (const [id, seen] of byId) {
    const presence = seen.length / Math.max(1, samples.length);
    if (seen.length < 3 || presence < minPresence) continue;
    tracks.push({ id, seen, presence, x: median(seen.map((s) => s.face.cx)), y: median(seen.map((s) => s.face.cy)) });
  }
  // A track that continues another (same person lost and re-found with a new id) sits at nearly the same place: merge them.
  tracks.sort((a, b) => a.x - b.x);
  const merged: Track[] = [];
  for (const t of tracks) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.x - t.x) < 0.08) {
      const seen = [...prev.seen, ...t.seen].sort((a, b) => a.t - b.t);
      merged[merged.length - 1] = { id: prev.id, seen, presence: Math.min(1, prev.presence + t.presence), x: median(seen.map((s) => s.face.cx)), y: median(seen.map((s) => s.face.cy)) };
    } else merged.push(t);
  }
  return merged;
}

export interface SpeakerSegment {
  from: number;
  to: number;
  track: number;
}

/**
 * Who is speaking when. Per track, mouth activity is smoothed over time; a different person only takes over
 * once they have been clearly more active for `switchSeconds`, and every segment lasts at least `minSegment`.
 */
export function speakerSegments(tracks: Track[], samples: FaceSample[], duration: number, opts: { switchSeconds?: number; minSegment?: number; ratio?: number } = {}): SpeakerSegment[] {
  const switchSeconds = opts.switchSeconds ?? 0.8;
  const minSegment = opts.minSegment ?? 1.6;
  const ratio = opts.ratio ?? 1.35;
  if (tracks.length === 0 || samples.length === 0) return [];

  const ema = new Map<number, number>(tracks.map((t) => [t.id, 0]));
  const trackOf = new Map<number, number>();
  for (const t of tracks) for (const s of t.seen) trackOf.set(s.face.id, t.id); // merged ids -> track id
  const step = samples.length > 1 ? (samples[samples.length - 1]!.t - samples[0]!.t) / (samples.length - 1) : 0.2;
  const need = Math.max(1, Math.round(switchSeconds / Math.max(0.05, step)));

  let current = tracks.reduce((best, t) => (t.presence > best.presence ? t : best), tracks[0]!).id;
  let challenger: number | null = null;
  let streak = 0;
  const segs: SpeakerSegment[] = [{ from: 0, to: duration, track: current }];

  for (const s of samples) {
    const seenNow = new Set<number>();
    for (const f of s.faces) {
      const tid = trackOf.get(f.id);
      if (tid === undefined) continue;
      seenNow.add(tid);
      ema.set(tid, (ema.get(tid) ?? 0) * 0.55 + f.mouth * 0.45);
    }
    for (const t of tracks) if (!seenNow.has(t.id)) ema.set(t.id, (ema.get(t.id) ?? 0) * 0.8);

    let best = current;
    for (const t of tracks) if ((ema.get(t.id) ?? 0) > (ema.get(best) ?? 0)) best = t.id;
    const lead = (ema.get(best) ?? 0) > (ema.get(current) ?? 0) * ratio + 0.02;
    if (best !== current && lead) {
      if (challenger === best) streak++;
      else {
        challenger = best;
        streak = 1;
      }
      const lastSeg = segs[segs.length - 1]!;
      if (streak >= need && s.t - lastSeg.from >= minSegment) {
        // The switch happened when the challenger started leading, a moment ago.
        const at = Math.max(lastSeg.from + minSegment, s.t - (need - 1) * step);
        lastSeg.to = at;
        current = best;
        segs.push({ from: at, to: duration, track: current });
        challenger = null;
        streak = 0;
      }
    } else {
      challenger = null;
      streak = 0;
    }
  }
  return segs;
}

/** True if the mouth signal is strong enough to trust (some face clearly moved its mouth). */
function hasSpeechSignal(samples: FaceSample[]): boolean {
  let hot = 0;
  for (const s of samples) for (const f of s.faces) if (f.mouth > 0.12) hot++;
  return hot >= 4;
}

export interface Framing {
  crop: CropSettings;
  reason: string;
}

export function planFraming(samples: FaceSample[], srcW: number, srcH: number, target: AspectRatio, duration: number): Framing {
  if (srcW <= 0 || srcH <= 0) return { crop: { ...DEFAULT_CROP }, reason: 'unknown_size' };
  const win = cropWindowFraction(srcW, srcH, target);
  if (win >= 0.999) return { crop: { ...DEFAULT_CROP, center_x: 0.5, center_y: 0.5 }, reason: 'no_crop_needed' };

  const tracks = persistentTracks(samples);
  if (tracks.length === 0) return { crop: { ...DEFAULT_CROP }, reason: 'no_faces' };

  const cy = clamp(median(tracks.flatMap((t) => t.seen.map((s) => s.face.cy))), 0.3, 0.75);
  const half = win / 2;
  const xs = tracks.map((t) => t.x);
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);

  // Everybody fits in one window: a single static crop centred on the group.
  if (hi - lo <= win * 0.8) {
    return { crop: { mode: 'auto', center_x: r3(clamp((lo + hi) / 2, half, 1 - half)), center_y: r3(cy), zoom: 1 }, reason: tracks.length === 1 ? 'single_subject' : 'group_fits' };
  }

  // Two people far apart in a vertical video: show both, stacked.
  if (tracks.length === 2 && target === '9:16') {
    const [a, b] = tracks as [Track, Track];
    const sw = splitWindowFraction(srcW, srcH) / 2;
    return {
      crop: { mode: 'split', center_x: r3(clamp((lo + hi) / 2, half, 1 - half)), center_y: r3(cy), zoom: 1, split: { top_x: r3(clamp(a.x, sw, 1 - sw)), bottom_x: r3(clamp(b.x, sw, 1 - sw)) } },
      reason: 'two_speakers_split',
    };
  }

  // Several people far apart (or two in a non-vertical target): follow the speaker if we can tell who it is.
  if (hasSpeechSignal(samples)) {
    const segs = speakerSegments(tracks, samples, duration);
    const used = new Set(segs.map((s) => s.track));
    const xOf = (id: number, from: number, to: number) => {
      const t = tracks.find((k) => k.id === id)!;
      const inSeg = t.seen.filter((s) => s.t >= from && s.t <= to).map((s) => s.face.cx);
      return clamp(median(inSeg.length ? inSeg : [t.x]), half, 1 - half);
    };
    if (used.size >= 2) {
      const path: CropKeyframe[] = [];
      const FLIGHT = 0.12; // seconds either side of a cut: a quick pan rather than a jump
      segs.forEach((s, i) => {
        const x = r3(xOf(s.track, s.from, s.to));
        if (i === 0) path.push({ t: 0, x });
        else path.push({ t: r3(Math.max(0, s.from - FLIGHT)), x: path[path.length - 1]!.x }, { t: r3(s.from + FLIGHT), x });
        if (i === segs.length - 1) path.push({ t: r3(duration), x });
      });
      return { crop: { mode: 'follow', center_x: path[0]!.x, center_y: r3(cy), zoom: 1, path: path.slice(0, 80) }, reason: 'follow_speaker' };
    }
    // One person does all the talking: stay on them.
    const only = segs[0]!.track;
    return { crop: { mode: 'auto', center_x: r3(xOf(only, 0, duration)), center_y: r3(cy), zoom: 1 }, reason: 'single_speaker' };
  }

  // Spread-out people and no way to tell who speaks: show the whole frame.
  return { crop: { mode: 'blur_fill', center_x: 0.5, center_y: 0.5, zoom: 1 }, reason: 'spread_no_speaker_signal' };
}
