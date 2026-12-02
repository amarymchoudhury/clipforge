/** Camera-path helpers shared by the editor preview and the tests. Pure functions. */
import type { CropKeyframe } from './types.ts';

/** Horizontal camera position (0..1) at time `t`: linear between keyframes, constant before the first and after the last. */
export function interpolatePath(path: CropKeyframe[], t: number): number {
  if (path.length === 0) return 0.5;
  if (t <= path[0]!.t) return path[0]!.x;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    if (t <= b.t) return b.t === a.t ? b.x : a.x + ((b.x - a.x) * (t - a.t)) / (b.t - a.t);
  }
  return path[path.length - 1]!.x;
}

/**
 * Keep a camera path aligned with the speech after the clip start moved by `delta` seconds
 * (positive = start later). Times are relative to the clip start, so they shift by -delta.
 * Returns at least two keyframes covering 0..duration.
 */
export function shiftPath(path: CropKeyframe[], delta: number, duration: number): CropKeyframe[] {
  const x0 = interpolatePath(path, delta);
  const shifted = path.map((p) => ({ t: Math.round((p.t - delta) * 1000) / 1000, x: p.x })).filter((p) => p.t > 0 && p.t < duration);
  return [{ t: 0, x: x0 }, ...shifted, { t: Math.round(duration * 1000) / 1000, x: interpolatePath(path, delta + duration) }];
}
