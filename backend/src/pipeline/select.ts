/**
 * Choose a varied, high-quality set of clips.
 *
 * Clips are considered best-first. A clip is rejected when it is "the same moment" as one already chosen:
 *  - it overlaps in time,
 *  - it starts within SAME_MOMENT_GAP seconds of another chosen clip (the same exchange),
 *  - its wording is too similar (shared content words),
 *  - it has the same topic label as a chosen clip within a few minutes.
 * Clips in a crowded part of the video must clear a higher bar, so picks spread across the whole video
 * instead of piling up around one conversation.
 */
import type { Refined } from './analyse.ts';
import { contentWords } from './hooks.ts';

export const SAME_MOMENT_GAP = 30; // seconds
const TOPIC_WINDOW = 300; // seconds
const CROWD_RADIUS = 150; // seconds
const CROWD_PENALTY = 10; // points per neighbour, up to 2 neighbours

const GENERIC_TOPICS = new Set(['', 'general', 'other', 'misc', 'conversation', 'discussion', 'talk', 'chat']);

export interface SelectOptions {
  /** Minimum adjusted score for a clip to be kept. */
  minScore: number;
  /** Hard cap; defaults to roughly one clip per 80 seconds of source (never fewer than 3). */
  maxClips?: number;
  /** Source duration in seconds, used for the default cap. */
  duration?: number;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

const topicKey = (r: Refined) => (r.candidate.topic ?? '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();

/** Gap in seconds between two clips (negative = they overlap). */
function gapBetween(a: Refined, b: Refined): number {
  return Math.max(a.start, b.start) - Math.min(a.end, b.end);
}

export interface Rejection {
  clip: Refined;
  reason: 'overlap' | 'same_moment' | 'similar_text' | 'same_topic' | 'crowded' | 'below_minimum' | 'cap';
}

export function selectDiverse(list: Refined[], opts: SelectOptions, rejected?: Rejection[]): Refined[] {
  const cap = opts.maxClips ?? Math.max(3, Math.min(150, Math.ceil((opts.duration ?? 3600) / 80)));
  const sorted = [...list].sort((x, y) => y.candidate.scores.overall - x.candidate.scores.overall);
  const kept: Refined[] = [];
  const bag = new Map<Refined, Set<string>>();
  const reject = (clip: Refined, reason: Rejection['reason']) => rejected?.push({ clip, reason });

  for (const r of sorted) {
    if (r.candidate.scores.overall < opts.minScore) {
      reject(r, 'below_minimum');
      continue;
    }
    if (kept.length >= cap) {
      reject(r, 'cap');
      continue;
    }
    const words = new Set(contentWords(r.text));
    bag.set(r, words);
    const topic = topicKey(r);
    let verdict: Rejection['reason'] | null = null;
    let neighbours = 0;

    for (const k of kept) {
      const gap = gapBetween(r, k);
      if (gap < 0) {
        const shorter = Math.min(r.end - r.start, k.end - k.start);
        if (-gap / shorter > 0.2) {
          verdict = 'overlap';
          break;
        }
      }
      if (gap < SAME_MOMENT_GAP) {
        verdict = 'same_moment';
        break;
      }
      if (jaccard(words, bag.get(k)!) >= 0.4) {
        verdict = 'similar_text';
        break;
      }
      if (!GENERIC_TOPICS.has(topic) && topic === topicKey(k) && gap < TOPIC_WINDOW) {
        verdict = 'same_topic';
        break;
      }
      if (gap < CROWD_RADIUS) neighbours++;
    }
    if (verdict) {
      reject(r, verdict);
      continue;
    }
    const adjusted = r.candidate.scores.overall - CROWD_PENALTY * Math.min(2, neighbours);
    if (adjusted < opts.minScore) {
      reject(r, 'crowded');
      continue;
    }
    kept.push(r);
  }
  return kept.sort((x, y) => x.start - y.start);
}

/** Share of the video's timeline (in `buckets` equal parts) that contains at least one clip. 1 = spread across everything. */
export function spreadScore(clips: { start: number; end: number }[], duration: number, buckets = 10): number {
  if (duration <= 0 || clips.length === 0) return 0;
  const hit = new Set<number>();
  for (const c of clips) {
    const mid = (c.start + c.end) / 2;
    hit.add(Math.min(buckets - 1, Math.floor((mid / duration) * buckets)));
  }
  return hit.size / buckets;
}
