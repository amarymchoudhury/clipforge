/** Shared helpers for building subtitle lines and SRT. Pure functions (no dependencies). */
import type { AspectRatio, SubtitleSegment, SubtitleStyle, SubtitleWord } from './types.ts';

/**
 * Average advance width per character, in em, for the bold weight the renderer uses: [mixed-case text, ALL CAPS].
 * Measured from the installed font files (Montserrat, Open Sans, Roboto, DejaVu, Liberation) on a sample of English text.
 * Noto Sans is not measured; it is close to Open Sans, so it uses that with a small margin.
 */
export const FONT_EM: Record<string, [number, number]> = {
  Montserrat: [0.543, 0.652],
  'Open Sans': [0.516, 0.6],
  'Noto Sans': [0.53, 0.62],
  Roboto: [0.458, 0.566],
  'DejaVu Sans': [0.586, 0.683],
  'DejaVu Serif': [0.577, 0.728],
  'Liberation Sans': [0.488, 0.613],
};

/** Estimated width in reference pixels (1080 short side) of `text` set in `style`, including outline or box padding. */
export function estimateLineWidth(text: string, style: Pick<SubtitleStyle, 'font_family' | 'font_size' | 'uppercase' | 'background_color' | 'outline_width'>): number {
  const [lo, up] = FONT_EM[style.font_family] ?? [0.6, 0.7];
  let em = 0;
  for (const ch of text) em += style.uppercase || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') ? up : lo;
  const pad = style.background_color ? 0.56 * style.font_size : style.outline_width * 1.2;
  return em * style.font_size * 1.04 + pad; // 4% safety margin
}

/** Widest a caption line may be, in reference pixels, keeping a 6% margin each side. */
export function maxCaptionWidth(aspect: AspectRatio): number {
  return (aspect === '16:9' ? 1920 : 1080) * 0.88;
}

export interface LineFit {
  maxWidth: number;
  measure: (text: string) => number;
}

/** Group words into display lines of at most `perLine` words, breaking early on sentence ends and long pauses. When `fit` is given, a line also breaks before it would get wider than `fit.maxWidth`. */
export function groupWordsIntoLines(words: SubtitleWord[], perLine: number, fit?: LineFit): SubtitleSegment[] {
  const n = Math.max(1, Math.floor(perLine));
  const lines: SubtitleSegment[] = [];
  let cur: SubtitleWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    lines.push({
      start: cur[0]!.start,
      end: cur[cur.length - 1]!.end,
      text: cur.map((w) => w.text).join(' '),
      words: cur,
    });
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const prev = cur[cur.length - 1];
    if (prev && w.start - prev.end > 0.8) flush();
    if (fit && cur.length > 0 && fit.measure(`${cur.map((x) => x.text).join(' ')} ${w.text}`) > fit.maxWidth) flush();
    cur.push(w);
    const sentenceEnd = /[.!?…]["')\]]?$/.test(w.text);
    if (cur.length >= n || sentenceEnd) flush();
  }
  flush();
  return lines;
}

export function secondsToSrtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (v: number, l = 2) => String(v).padStart(l, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

/** Build SRT text from segments (times relative to the clip start). */
export function segmentsToSrt(segments: SubtitleSegment[]): string {
  return (
    segments
      .map((seg, i) => `${i + 1}\n${secondsToSrtTime(seg.start)} --> ${secondsToSrtTime(seg.end)}\n${seg.text.trim()}\n`)
      .join('\n')
  );
}

/**
 * Rebuild a segment's word timings after its text was edited.
 * Words keep their original timing where the text is unchanged; otherwise the
 * new words are spread evenly across the segment duration.
 */
export function retimeSegment(seg: SubtitleSegment, newText: string): SubtitleSegment {
  const tokens = newText.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { ...seg, text: '', words: [] };
  if (tokens.length === seg.words.length) {
    return { ...seg, text: tokens.join(' '), words: seg.words.map((w, i) => ({ ...w, text: tokens[i]! })) };
  }
  const dur = Math.max(0.1, seg.end - seg.start);
  const per = dur / tokens.length;
  const words = tokens.map((t, i) => ({
    text: t,
    start: round3(seg.start + i * per),
    end: round3(seg.start + (i + 1) * per),
  }));
  return { ...seg, text: tokens.join(' '), words };
}

/** Shift or rescale segment (and word) timings, clamped to [0, duration]. */
export function shiftSegment(seg: SubtitleSegment, newStart: number, newEnd: number): SubtitleSegment {
  const oldDur = Math.max(0.05, seg.end - seg.start);
  const newDur = Math.max(0.1, newEnd - newStart);
  const f = (t: number) => round3(newStart + ((t - seg.start) / oldDur) * newDur);
  return {
    ...seg,
    start: round3(newStart),
    end: round3(newEnd),
    words: seg.words.map((w) => ({ ...w, start: f(w.start), end: f(w.end) })),
  };
}

/**
 * Vertical anchor of the caption block as a fraction of frame height (0 = top).
 * Bottom anchors sit above platform UI (TikTok/Reels buttons, captions, progress bar).
 * top => anchor is the text's top edge, middle => its centre, bottom => its bottom edge.
 */
export function captionAnchorY(
  position: 'top' | 'middle' | 'bottom',
  aspect: '9:16' | '1:1' | '16:9',
  offsetY: number,
): number {
  const base =
    position === 'top' ? 0.12 : position === 'middle' ? 0.5 : aspect === '9:16' ? 0.78 : aspect === '1:1' ? 0.88 : 0.9;
  return Math.min(0.95, Math.max(0.05, base + offsetY));
}

export function frameSize(aspect: '9:16' | '1:1' | '16:9', height = 1080): { w: number; h: number } {
  // Output dimensions for a given "short side" (height for 16:9, width for the others).
  const even = (n: number) => Math.round(n / 2) * 2;
  if (aspect === '9:16') return { w: even(height), h: even((height * 16) / 9) };
  if (aspect === '1:1') return { w: even(height), h: even(height) };
  return { w: even((height * 16) / 9), h: even(height) };
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
