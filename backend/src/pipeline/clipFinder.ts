/**
 * Finds the best clips in a whole video.
 *
 *  1. every section of the transcript is read by the model (with frame hints), failures are retried and reported
 *  2. each candidate gets exact boundaries, then measured scores (pacing, opening, standalone, visual)
 *  3. a varied shortlist is chosen (no repeats of the same moment)
 *  4. an optional second model call re-reads each shortlisted clip in full, scores it critically and writes hooks
 *  5. an optional vision check looks at a few frames of the strongest clips
 *  6. the final varied set is chosen against the quality bar
 */
import { z } from 'zod';
import type { AnalysisSummary, ClipAnalysis, ClipScores } from '../../../shared/types.ts';
import { log } from '../log.ts';
import { extractJson } from '../ai/llm.ts';
import { findCandidates, refineBoundaries, type Candidate, type CompleteFn, type Refined } from './analyse.ts';
import { chooseHook } from './hooks.ts';
import { combineScores, type RawScores } from './scoring.ts';
import { selectDiverse } from './select.ts';
import { sentenceHints, summariseVisual, visualScore, visualStats, type VisualScan } from './visual.ts';
import type { Sentence, Word } from './sentences.ts';

export interface VisionResult {
  score: number;
  note: string;
}

export interface FinderInput {
  sentences: Sentence[];
  words: Word[];
  duration: number;
  language: string | null;
  visual: VisualScan;
  minScore: number;
  complete: CompleteFn;
  review: boolean;
  /** Optional frame check of one clip; absent when vision review is off. */
  vision?: (clip: Refined) => Promise<VisionResult | null>;
  visionMax?: number;
  onProgress?: (pct: number, detail: string) => void;
}

export interface FoundClip extends Refined {
  hook: string;
  analysis: ClipAnalysis;
}

export interface FinderResult {
  clips: FoundClip[];
  summary: AnalysisSummary;
}

const score = z.coerce.number().min(0).max(100);
const reviewSchema = z.object({
  id: z.coerce.number().int(),
  verdict: z.enum(['keep', 'drop']).default('keep'),
  scores: z.object({ opening: score, entertainment: score, clarity: score, standalone: score, pacing: score }).optional(),
  hook_options: z.array(z.string().max(200)).optional().default([]),
  reasons: z.array(z.string().max(200)).optional().default([]),
  title: z.string().max(200).optional(),
});
export type ReviewItem = z.infer<typeof reviewSchema>;

const REVIEW_SYSTEM = `You are the senior editor of a short-form video team. A junior picked candidate clips from a long video. You now see each candidate's FULL text. Judge each one as a stranger scrolling a feed would.

For every candidate decide:
- verdict "keep" only if you would genuinely post it: it makes sense alone, opens strongly, has a payoff or a clear point, and does not drag. Otherwise "drop". Dropping is normal and good; quality beats quantity.
- scores 0-100 (be critical: 90+ is rare, 60-75 is decent): opening (first 3 seconds), entertainment, clarity, standalone (needs no other context), pacing.
- hook_options: 3 different on-screen opening lines for the clip (max 60 characters, same language as the clip): a curiosity gap about its real subject, a plain statement of what it shows or teaches, a contrast/stake/question.
  STRICT: use only what the clip itself says. NEVER write a quotation or use quotation marks. Never put words in the speaker's mouth. No facts, names or numbers that are not in the clip. No always/never/everyone/best unless the clip says so. Never say someone admits, confesses or reveals. No empty clickbait ("you won't believe", "insane", "watch this"). Specific beats generic.
- reasons: up to 2 short phrases on why it works or what is weak.
- title: only if the junior's title is misleading or dull; a truthful descriptive title (max 80 chars).

Answer with ONLY JSON: {"reviews":[{"id":0,"verdict":"keep","scores":{"opening":0,"entertainment":0,"clarity":0,"standalone":0,"pacing":0},"hook_options":["","",""],"reasons":[""],"title":""}]}`;

function reviewPrompt(items: { id: number; title: string; seconds: number; text: string }[], language: string | null): string {
  return `Video language: ${language ?? 'unknown'}.\n\n` + items.map((i) => `CANDIDATE ${i.id} (${Math.round(i.seconds)}s) junior's title: ${i.title}\nTEXT: ${i.text}`).join('\n\n');
}

export function parseReviews(raw: string): ReviewItem[] {
  const parsed = extractJson(raw) as { reviews?: unknown };
  if (!Array.isArray(parsed.reviews)) throw new Error('The review answer had no "reviews" list.');
  const out: ReviewItem[] = [];
  for (const r of parsed.reviews) {
    const p = reviewSchema.safeParse(r);
    if (p.success) out.push(p.data);
  }
  return out;
}

const rawOf = (s: ClipScores): RawScores => ({ opening: s.opening, entertainment: s.entertainment, clarity: s.clarity, standalone: s.standalone, pacing: s.pacing });
const modelRaw = (c: Candidate): RawScores => c.modelScores ?? rawOf(c.scores);

/** Score a refined candidate: model opinion + measurements + frames. */
function scoreRefined(r: Refined, words: Word[], visual: VisualScan, rawLlm: RawScores, visualOverride?: number): { refined: Refined; flags: string[] } {
  const st = visualStats(visual, r.start, r.end);
  const vis = visualOverride ?? (st ? visualScore(st, visual.facesAvailable) : undefined);
  const c = combineScores(rawLlm, { words, start: r.start, end: r.end, text: r.text, ...(vis !== undefined ? { visual: vis } : {}) });
  return { refined: { ...r, candidate: { ...r.candidate, scores: c.scores } }, flags: c.flags };
}

export async function findBestClips(input: FinderInput): Promise<FinderResult> {
  const { sentences, words, duration, visual } = input;
  const warnings: string[] = [];
  const progress = (pct: number, detail: string) => input.onProgress?.(Math.round(pct), detail);

  // ---- 1. read every section ---------------------------------------------------------------------------
  progress(0, 'Reading the whole transcript');
  const found = await findCandidates(sentences, input.language, (p) => progress(p * 0.5, `Analysing the transcript (${p}%)`), {
    complete: input.complete,
    hints: visual.available ? sentenceHints(sentences, visual) : undefined,
  });
  if (found.failedWindows.length > 0) {
    warnings.push(`${found.failedWindows.length} of ${found.windowsTotal} sections of the video could not be analysed by the AI, so some moments may be missing. Retry processing to cover them.`);
  }
  if (!visual.available) warnings.push('Frame analysis was not available, so clips were chosen from the transcript alone.');

  // ---- 2. exact boundaries + measured scores -----------------------------------------------------------
  const flagsByStart = new Map<number, string[]>();
  const refined: Refined[] = [];
  for (const c of found.candidates) {
    const r = refineBoundaries(c, sentences, words, duration);
    if (!r) continue;
    const { refined: scored, flags } = scoreRefined(r, words, visual, modelRaw(c));
    flagsByStart.set(scored.start, flags);
    refined.push(scored);
  }
  const floor = input.minScore;

  // ---- 3. varied shortlist (slightly lower bar, the review decides) -----------------------------------------
  let pool = selectDiverse(refined, { minScore: floor - 6, duration, maxClips: 400 });
  progress(52, `${pool.length} promising moments found`);

  // ---- 4. second read of each shortlisted clip ----------------------------------------------------------
  let reviewed = false;
  const hookPool = new Map<Refined, string[]>();
  for (const r of pool) hookPool.set(r, r.candidate.hookOptions ?? (r.candidate.hook ? [r.candidate.hook] : []));
  if (input.review && pool.length > 0) {
    const batchSize = 6;
    const batches: Refined[][] = [];
    for (let i = 0; i < pool.length; i += batchSize) batches.push(pool.slice(i, i + batchSize));
    const next: Refined[] = [];
    let done = 0;
    let failed = 0;
    const handle = async (batch: Refined[]) => {
      try {
        const items = batch.map((r, i) => ({ id: i, title: r.candidate.title, seconds: r.end - r.start, text: r.text }));
        const out = parseReviews(await input.complete(REVIEW_SYSTEM, reviewPrompt(items, input.language), 4000));
        for (let i = 0; i < batch.length; i++) {
          const r = batch[i]!;
          const rev = out.find((o) => o.id === i);
          if (!rev) {
            next.push(r); // not reviewed: keep the first-pass result
            continue;
          }
          if (rev.verdict === 'drop') continue;
          let updated = r;
          if (rev.scores) {
            // The full-text read is better informed than the first skim, so it carries more weight.
            const a = modelRaw(r.candidate);
            const b = rev.scores;
            const mix: RawScores = {
              opening: a.opening * 0.4 + b.opening * 0.6,
              entertainment: a.entertainment * 0.4 + b.entertainment * 0.6,
              clarity: a.clarity * 0.4 + b.clarity * 0.6,
              standalone: a.standalone * 0.4 + b.standalone * 0.6,
              pacing: a.pacing * 0.4 + b.pacing * 0.6,
            };
            updated = scoreRefined({ ...r, candidate: { ...r.candidate, modelScores: mix } }, words, visual, mix, r.candidate.scores.visual).refined;
          }
          if (rev.title && rev.title.trim()) updated = { ...updated, candidate: { ...updated.candidate, title: rev.title.trim() } };
          if (rev.reasons.length) updated = { ...updated, candidate: { ...updated.candidate, reasons: rev.reasons.slice(0, 3) } };
          hookPool.set(updated, [...rev.hook_options, ...(hookPool.get(r) ?? [])]);
          next.push(updated);
        }
      } catch (e) {
        failed++;
        log.warn(`Review batch failed, keeping first-pass scores: ${(e as Error).message}`);
        next.push(...batch);
      }
      done++;
      progress(52 + (done / batches.length) * 28, `Reviewing the best moments (${done}/${batches.length})`);
    };
    let cursor = 0;
    await Promise.all(
      Array.from({ length: Math.min(2, batches.length) }, async () => {
        while (cursor < batches.length) await handle(batches[cursor++]!);
      }),
    );
    reviewed = failed < batches.length;
    if (failed > 0) warnings.push(`The AI review step failed for ${failed} of ${batches.length} groups of clips; those clips use the first-pass scores.`);
    pool = next;
  }

  // ---- 5. optional frame check for the strongest clips -------------------------------------------------------
  let visionDone = false;
  if (input.vision) {
    const top = [...pool].sort((a, b) => b.candidate.scores.overall - a.candidate.scores.overall).slice(0, input.visionMax ?? 30);
    const notes = new Map<Refined, string>();
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(3, top.length) }, async () => {
        while (i < top.length) {
          const r = top[i++]!;
          try {
            const v = await input.vision!(r);
            if (!v) continue;
            const st = visualStats(visual, r.start, r.end);
            const measured = st ? visualScore(st, visual.facesAvailable) : v.score;
            const blended = Math.round(measured * 0.5 + v.score * 0.5);
            r.candidate = scoreRefined(r, words, visual, modelRaw(r.candidate), blended).refined.candidate;
            notes.set(r, v.note);
            visionDone = true;
          } catch (e) {
            log.warn(`Vision check failed for one clip: ${(e as Error).message}`);
          }
        }
      }),
    );
    for (const [r, note] of notes) r.candidate.reasons = [...(r.candidate.reasons ?? []), `Frames: ${note}`].slice(0, 4);
  }

  // ---- 6. final varied selection against the quality bar ---------------------------------------------------------------
  const chosen = selectDiverse(pool, { minScore: floor, duration });
  progress(90, `${chosen.length} clips selected`);

  const ranked = [...chosen].sort((a, b) => b.candidate.scores.overall - a.candidate.scores.overall);
  const rankOf = new Map(ranked.map((r, i) => [r, i + 1]));
  const clips: FoundClip[] = chosen.map((r) => {
    const choice = chooseHook(hookPool.get(r) ?? [], r.candidate.title, r.text);
    const vis = summariseVisual(visual, r.start, r.end);
    const flags = [...(flagsByStart.get(r.start) ?? [])];
    if (r.openingTrimmed) flags.push('opening_trimmed');
    if (choice.fromTitle) flags.push('hook_from_title');
    if (!choice.hook) flags.push('no_safe_hook');
    const analysis: ClipAnalysis = {
      hook_options: choice.options,
      topic: r.candidate.topic || undefined,
      reasons: (r.candidate.reasons ?? []).slice(0, 4),
      ...(vis ? { visual: vis } : {}),
      rank: rankOf.get(r),
      flags,
    };
    return { ...r, hook: choice.hook, analysis };
  });

  const summary: AnalysisSummary = {
    windows_total: found.windowsTotal,
    windows_analysed: found.windowsAnalysed,
    candidates: found.candidates.length,
    after_quality_filter: refined.filter((r) => r.candidate.scores.overall >= floor).length,
    selected: clips.length,
    visual_scan: visual.available,
    ai_review: reviewed,
    vision_review: visionDone,
    coverage: found.coverage,
    warnings,
    complete: found.failedWindows.length === 0,
  };
  return { clips, summary };
}
