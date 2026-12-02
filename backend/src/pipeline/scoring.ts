/**
 * Clip scoring.
 *
 * The language model gives opinions (opening, entertainment, clarity, standalone, pacing). We do not take
 * them at face value: pacing is measured from the word timings, the opening and standalone scores are
 * checked with text heuristics, an optional visual score comes from the frame scan, and the overall score is
 * always computed here from fixed weights.
 */
import type { ClipScores } from '../../../shared/types.ts';
import type { Word } from './sentences.ts';

const clamp = (n: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));
const r1 = (n: number) => Math.round(n * 10) / 10;

export interface RawScores {
  opening: number;
  entertainment: number;
  clarity: number;
  standalone: number;
  pacing: number;
}

export const WEIGHTS_NO_VISUAL = { opening: 0.24, entertainment: 0.28, standalone: 0.2, pacing: 0.14, clarity: 0.14 } as const;
export const WEIGHTS_VISUAL = { opening: 0.22, entertainment: 0.26, standalone: 0.18, pacing: 0.13, clarity: 0.11, visual: 0.1 } as const;

/** Weighted overall score (0..100). Computed server-side; the model's own total is ignored. */
export function overallScore(s: RawScores & { visual?: number }): number {
  if (typeof s.visual === 'number') {
    const w = WEIGHTS_VISUAL;
    return r1(s.opening * w.opening + s.entertainment * w.entertainment + s.standalone * w.standalone + s.pacing * w.pacing + s.clarity * w.clarity + s.visual * w.visual);
  }
  const w = WEIGHTS_NO_VISUAL;
  return r1(s.opening * w.opening + s.entertainment * w.entertainment + s.standalone * w.standalone + s.pacing * w.pacing + s.clarity * w.clarity);
}

export interface PacingMeasure {
  score: number;
  wordsPerSecond: number;
  longestPause: number;
  leadingSilence: number;
  trailingSilence: number;
}

/**
 * Pacing measured from word timings inside [start, end]:
 * speech rate near a natural 2-3.6 words/s is best, long pauses and dead air at the edges cost points.
 */
export function measuredPacing(words: Word[], start: number, end: number): PacingMeasure {
  const dur = Math.max(0.1, end - start);
  const inside = words.filter((w) => w.end > start && w.start < end);
  if (inside.length < 3) return { score: 0, wordsPerSecond: 0, longestPause: dur, leadingSilence: dur, trailingSilence: dur };
  const first = inside[0]!;
  const last = inside[inside.length - 1]!;
  const leading = Math.max(0, first.start - start);
  const trailing = Math.max(0, end - last.end);
  let longest = 0;
  let pauseTotal = 0;
  for (let i = 1; i < inside.length; i++) {
    const gap = inside[i]!.start - inside[i - 1]!.end;
    if (gap > 0.5) pauseTotal += gap;
    if (gap > longest) longest = gap;
  }
  const spoken = Math.max(0.5, last.end - first.start);
  const wps = inside.length / spoken;

  let score = 100;
  if (wps < 2.0) score -= (2.0 - wps) * 28; // slow, dragging
  if (wps > 3.8) score -= (wps - 3.8) * 18; // rushed, hard to read along
  score -= Math.min(30, (pauseTotal / dur) * 120); // share of the clip spent in pauses
  if (longest > 1.5) score -= Math.min(20, (longest - 1.5) * 12);
  if (leading > 0.7) score -= Math.min(12, (leading - 0.7) * 10);
  if (trailing > 1.0) score -= Math.min(10, (trailing - 1.0) * 8);
  return { score: Math.round(clamp(score)), wordsPerSecond: r1(wps), longestPause: r1(longest), leadingSilence: r1(leading), trailingSilence: r1(trailing) };
}

const CONJUNCTION_START = new Set(['and', 'but', 'so', 'because', 'which', 'or', 'also', 'then', 'plus', 'cause', 'cuz', 'though', 'although', 'whereas']);
const FILLER_START = new Set(['um', 'uh', 'er', 'erm', 'hmm', 'okay', 'ok', 'yeah', 'yes', 'right', 'well', 'like', 'anyway', 'anyways', 'basically', 'honestly']);
const PRONOUN_START = new Set(['he', 'she', 'they', 'it', 'that', 'those', 'these', 'him', 'her', 'them', 'his', 'their']);
const BACKREF = /\b(as i (?:said|mentioned)|like i (?:said|mentioned)|as we (?:said|discussed|saw)|earlier|a moment ago|a minute ago|we talked about|you just (?:heard|saw)|back to what)\b/i;

const words1 = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []);

export interface OpeningCheck {
  score: number;
  flags: string[];
  /** Upper bound to apply to the model's opening score. */
  cap: number | null;
}

/** Judges only the first sentence of the clip: does it stand on its own and grab attention? */
export function openingHeuristic(clipText: string): OpeningCheck {
  const first = (clipText.match(/^[^.!?…]+[.!?…]?/)?.[0] ?? clipText).trim();
  const ws = words1(first);
  const flags: string[] = [];
  let score = 68;
  let cap: number | null = null;
  const w0 = ws[0] ?? '';
  if (CONJUNCTION_START.has(w0)) {
    score -= 28;
    cap = 62;
    flags.push('starts_mid_thought');
  } else if (FILLER_START.has(w0)) {
    score -= 14;
    flags.push('starts_with_filler');
  } else if (PRONOUN_START.has(w0)) {
    score -= 12;
    flags.push('unclear_reference');
  }
  if (/\?\s*$/.test(first)) score += 10;
  if (/\d/.test(first)) score += 6;
  if (ws.length >= 5 && ws.length <= 18) score += 6;
  if (ws.length > 28) score -= 10;
  if (/\b(never|nobody|actually|mistake|secret|truth|wrong|problem|biggest|first|why|how)\b/i.test(first)) score += 6;
  return { score: Math.round(clamp(score)), flags, cap };
}

export interface StandaloneCheck {
  penalty: number;
  flags: string[];
}

/** Text-level reasons a clip would not make sense by itself. */
export function standaloneCheck(clipText: string): StandaloneCheck {
  const flags: string[] = [];
  let penalty = 0;
  const lead = words1(clipText).slice(0, 14).join(' ');
  if (BACKREF.test(clipText)) {
    penalty += 12;
    flags.push('refers_to_earlier_content');
  }
  const w0 = words1(clipText)[0] ?? '';
  if (CONJUNCTION_START.has(w0)) {
    penalty += 8;
    flags.push('needs_previous_sentence');
  }
  if (/^(it|that|this|they|he|she|those|these)\s+(is|was|are|were|has|had|did|does)\b/.test(lead)) {
    penalty += 8;
    flags.push('unclear_subject');
  }
  if (!/[.!?…]["')\]]*$/.test(clipText.trim())) {
    penalty += 6;
    flags.push('ends_without_closure');
  }
  return { penalty, flags };
}

export interface ScoreContext {
  words: Word[];
  start: number;
  end: number;
  text: string;
  /** 0..100 visual interest from the frame scan, when available. */
  visual?: number;
}

export interface Combined {
  scores: ClipScores;
  pacing: PacingMeasure;
  flags: string[];
}

/** Blend the model's opinions with measurements into the final sub-scores and overall score. */
export function combineScores(llm: RawScores, ctx: ScoreContext): Combined {
  const pacing = measuredPacing(ctx.words, ctx.start, ctx.end);
  const opening = openingHeuristic(ctx.text);
  const stand = standaloneCheck(ctx.text);

  let openingScore = llm.opening * 0.75 + opening.score * 0.25;
  if (opening.cap !== null) openingScore = Math.min(openingScore, opening.cap);
  const standalone = llm.standalone - stand.penalty;
  const pacingScore = pacing.score > 0 ? llm.pacing * 0.5 + pacing.score * 0.5 : llm.pacing * 0.5;

  const base: RawScores = {
    opening: Math.round(clamp(openingScore)),
    entertainment: Math.round(clamp(llm.entertainment)),
    clarity: Math.round(clamp(llm.clarity)),
    standalone: Math.round(clamp(standalone)),
    pacing: Math.round(clamp(pacingScore)),
  };
  const visual = typeof ctx.visual === 'number' ? Math.round(clamp(ctx.visual)) : undefined;
  const scores: ClipScores = { ...base, ...(visual !== undefined ? { visual } : {}), overall: overallScore({ ...base, ...(visual !== undefined ? { visual } : {}) }) };
  return { scores, pacing, flags: [...opening.flags, ...stand.flags] };
}
