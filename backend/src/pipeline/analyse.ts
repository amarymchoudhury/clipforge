import { z } from 'zod';
import { completeJson, extractJson } from '../ai/llm.ts';
import { MAX_CLIP_SECONDS, MIN_CLIP_SECONDS } from '../../../shared/types.ts';
import type { ClipScores } from '../../../shared/types.ts';
import type { Sentence, Word } from './sentences.ts';
import { log } from '../log.ts';
import { contentWords, sanitiseHook } from './hooks.ts';
import { overallScore, type RawScores } from './scoring.ts';

export { contentWords, sanitiseHook, overallScore };

export const CATEGORIES = ['funny', 'educational', 'motivational', 'podcast', 'debate', 'storytelling', 'interesting_facts', 'reactions', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

/** The model call, injectable so the analysis can be tested without a real provider. */
export type CompleteFn = (system: string, user: string, maxTokens?: number) => Promise<string>;

const score = z.coerce.number().min(0).max(100);

const candidateSchema = z.object({
  start_index: z.coerce.number().int(),
  end_index: z.coerce.number().int(),
  title: z.string().min(1).max(200),
  hook: z.string().max(200).optional().default(''),
  hook_options: z.array(z.string().max(200)).optional().default([]),
  description: z.string().max(600).optional().default(''),
  category: z.string().optional().default('other'),
  topic: z.string().max(80).optional().default(''),
  reasons: z.array(z.string().max(200)).optional().default([]),
  scores: z.object({ opening: score, entertainment: score, clarity: score, standalone: score, pacing: score }),
  title_suggestions: z.array(z.string()).optional().default([]),
  hashtags: z.array(z.string()).optional().default([]),
  keywords: z.array(z.string()).optional().default([]),
});

export interface Candidate {
  startSentence: number;
  endSentence: number;
  title: string;
  hook: string;
  hookOptions?: string[];
  description: string;
  category: Category;
  topic?: string;
  reasons?: string[];
  /** The model's own sub-scores, kept untouched so they can be re-blended with measurements. */
  modelScores?: RawScores;
  scores: ClipScores;
  titleSuggestions: string[];
  hashtags: string[];
  keywords: string[];
}

function mmss(t: number): string {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface Window {
  from: number; // sentence index (inclusive)
  to: number;
}

/** Split sentences into overlapping windows of roughly `windowSeconds`. */
export function planWindows(sentences: Sentence[], windowSeconds = 720, overlapSeconds = 90): Window[] {
  if (sentences.length === 0) return [];
  const windows: Window[] = [];
  let from = 0;
  while (from < sentences.length) {
    const t0 = sentences[from]!.start;
    let to = from;
    while (to + 1 < sentences.length && sentences[to + 1]!.end - t0 <= windowSeconds) to++;
    windows.push({ from, to });
    if (to >= sentences.length - 1) break;
    // next window starts ~overlapSeconds before the end of this one
    let next = to;
    while (next > from && sentences[to]!.end - sentences[next - 1]!.start <= overlapSeconds) next--;
    from = Math.max(from + 1, next);
  }
  return windows;
}

const SYSTEM = `You are an expert short-form video editor. You find the moments in long videos that people actually watch to the end on TikTok, Instagram Reels and YouTube Shorts.

You receive a numbered transcript of ONE SECTION of a longer video. Each line is "[index] m:ss sentence". Some lines end with "[visual: ...]": facts measured from the video frames (scene changes, faces, movement). Treat them as supporting evidence about what is on screen, never as proof that something funny or emotional happened.

JOB
Read the WHOLE section from its first line to its last and return every distinct moment that is genuinely worth posting. Do not stop after the first few good moments, and do not cluster your picks in one stretch: look at the beginning, middle and end of the section.

WHAT MAKES A GOOD CLIP
- A complete thought, story, joke, argument, answer or revelation that makes sense with NO other context.
- It opens strongly: the first sentence states something, asks something or sets up a clear stake. Never open on "and so", "but", "like I said", "yeah", a pronoun with no antecedent, or a reply to something not included.
- It ends when the thought lands (punchline, conclusion, emotional beat), never mid-point.
- Between ${MIN_CLIP_SECONDS} and ${MAX_CLIP_SECONDS} seconds. Short punchy moments can be ${MIN_CLIP_SECONDS}-25s; stories and explanations 30-${MAX_CLIP_SECONDS}s. Do not pad.
- Worth finding: funny moments, surprising statements, strong opinions, emotional moments, sharp disagreements, memorable explanations, revelations, stories with a payoff, tight Q&A, reactions, sudden changes in tone.
- Reject filler, greetings, housekeeping, sponsor reads, rambling, small talk, repeated points and anything that needs earlier context.

DIVERSITY
- Every clip must be about a DIFFERENT moment or subject. Never return two clips from the same exchange, story or argument; if one stretch holds several good lines, return only the best framing of it.
- Clips must not overlap.

SCORING (0-100, be critical: 90+ is rare, a decent clip is 60-75, anything you would not post is below 50)
opening = strength of the first 3 seconds; entertainment = how much a stranger would enjoy it; clarity = easy to follow; standalone = makes sense alone; pacing = no dead air or tangents.

HOOKS
"hook_options" are 3 different on-screen opening lines for THIS clip (max 60 characters each, same language as the transcript), shown as a text overlay in the first seconds. Write them as a viewer-facing teaser of what the clip is about:
  1. a curiosity gap about the actual subject, 2. a plain statement of what the viewer will see or learn, 3. a contrast, stake or question.
STRICT: derive everything from the clip's own words. NEVER write a quotation or use quotation marks, never put words in the speaker's mouth, never state facts, names or numbers the clip does not contain, never use words like always/never/everyone/best unless the clip does, never claim someone "admits", "confesses" or "reveals". No empty clickbait ("you won't believe", "insane", "watch this"). Specific beats generic.
"hook" is your single best option.

OTHER FIELDS
"title" is a clear, truthful name (max 80 chars). "description" is 1-2 sentences. "title_suggestions" are 3 engaging, truthful social titles. "hashtags" are 5-8 tags without #, based on the content. "keywords" are up to 6 words spoken in the clip that carry its meaning. "topic" is a 2-5 word label of what the clip is about. "reasons" are up to 2 short phrases saying why it works. "category" is one of: ${CATEGORIES.join(', ')}.

RULES
- Use ONLY the sentence indices given. start_index and end_index are inclusive and must cover whole sentences.
- Quality over quantity. Return only clips you would genuinely post. Returning none is fine.

Answer with ONLY a JSON object, no commentary:
{"clips":[{"start_index":0,"end_index":0,"title":"","hook":"","hook_options":["","",""],"description":"","category":"other","topic":"","reasons":[""],"scores":{"opening":0,"entertainment":0,"clarity":0,"standalone":0,"pacing":0},"title_suggestions":["","",""],"hashtags":[""],"keywords":[""]}]}`;

function windowPrompt(sentences: Sentence[], w: Window, total: number, language: string | null, hints: (string | undefined)[] | undefined, exclude: [number, number][]): string {
  const lines: string[] = [];
  for (let i = w.from; i <= w.to; i++) {
    const s = sentences[i]!;
    const pause = s.gapBefore >= 1.5 ? ` (pause ${s.gapBefore.toFixed(1)}s)` : '';
    const hint = hints?.[i] ? ` [visual: ${hints[i]}]` : '';
    lines.push(`[${s.index}] ${mmss(s.start)}${pause} ${s.text}${hint}`);
  }
  const mins = Math.max(1, Math.round((sentences[w.to]!.end - sentences[w.from]!.start) / 60));
  const max = Math.min(20, Math.max(2, Math.ceil(mins / 1.0)));
  const rescue = exclude.length
    ? `\nSECOND LOOK: these sentence ranges are already chosen, do not return them or anything overlapping or about the same moment: ${exclude.map(([a, b]) => `${a}-${b}`).join(', ')}. Return only ADDITIONAL, clearly different moments that are just as good. If there are none, return {"clips":[]}.\n`
    : '';
  return `Video language: ${language ?? 'unknown'}. Full video length: ${mmss(sentences[total - 1]!.end)}. This section covers ${mmss(sentences[w.from]!.start)} to ${mmss(sentences[w.to]!.end)}.
Return at most ${max} clips for this section.${rescue}

TRANSCRIPT
${lines.join('\n')}`;
}

function parseCandidates(raw: string, sentences: Sentence[], w: Window): Candidate[] {
  const parsed = extractJson(raw);
  const list = (parsed as { clips?: unknown }).clips;
  if (!Array.isArray(list)) throw new Error('The AI answer had no "clips" list.');
  const out: Candidate[] = [];
  for (const item of list) {
    const r = candidateSchema.safeParse(item);
    if (!r.success) continue;
    const c = r.data;
    let a = Math.min(c.start_index, c.end_index);
    let b = Math.max(c.start_index, c.end_index);
    a = Math.max(w.from, a);
    b = Math.min(w.to, b);
    if (a > b || !sentences[a] || !sentences[b]) continue;
    const category = (CATEGORIES as readonly string[]).includes(c.category) ? (c.category as Category) : 'other';
    const raw5 = c.scores;
    const hookOptions = [c.hook, ...c.hook_options].map((h) => h.trim()).filter(Boolean);
    out.push({
      startSentence: a,
      endSentence: b,
      title: c.title.trim(),
      hook: c.hook.trim(),
      hookOptions,
      description: c.description.trim(),
      category,
      topic: c.topic.trim().toLowerCase(),
      reasons: c.reasons.map((x) => x.trim()).filter(Boolean).slice(0, 3),
      modelScores: { ...raw5 },
      scores: { ...raw5, overall: overallScore(raw5) },
      titleSuggestions: c.title_suggestions.map((t) => t.trim()).filter(Boolean).slice(0, 5),
      hashtags: c.hashtags.map((h) => h.replace(/^#+/, '').replace(/\s+/g, '').trim()).filter(Boolean).slice(0, 10),
      keywords: c.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 8),
    });
  }
  return out;
}

async function askWindow(complete: CompleteFn, sentences: Sentence[], w: Window, language: string | null, hints: (string | undefined)[] | undefined, exclude: [number, number][]): Promise<Candidate[]> {
  let lastError: unknown;
  // One extra try for malformed answers (the HTTP layer already retries rate limits and 5xx).
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await complete(SYSTEM, windowPrompt(sentences, w, sentences.length, language, hints, exclude), 8000);
      return parseCandidates(raw, sentences, w);
    } catch (e) {
      lastError = e;
      log.warn(`Window ${w.from}-${w.to} attempt ${attempt + 1} failed: ${(e as Error).message}`);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Window analysis failed');
}

export interface FindOptions {
  complete?: CompleteFn;
  /** One short description of the frames per sentence (same indexing as `sentences`). */
  hints?: (string | undefined)[];
  windowSeconds?: number;
  overlapSeconds?: number;
  concurrency?: number;
  /** A section yielding fewer than one clip per this many minutes gets a second look. */
  rescueMinutesPerClip?: number;
}

export interface FindResult {
  candidates: Candidate[];
  windowsTotal: number;
  windowsAnalysed: number;
  failedWindows: Window[];
  rescued: number;
  /** Fraction of the video's speech time inside successfully analysed windows. */
  coverage: number;
}

const overlaps = (a: [number, number], b: Candidate) => a[0] <= b.endSentence && b.startSentence <= a[1];

/**
 * Run every window (a few in parallel) and collect candidate clips from the WHOLE video.
 * - A window that fails is retried; if it still fails it is reported (never silently skipped).
 * - A window that found suspiciously little gets a "second look" asking only for additional, different moments.
 */
export async function findCandidates(
  sentences: Sentence[],
  language: string | null,
  onProgress: (pct: number) => void,
  opts: FindOptions = {},
): Promise<FindResult> {
  const complete = opts.complete ?? completeJson;
  const windows = planWindows(sentences, opts.windowSeconds ?? 720, opts.overlapSeconds ?? 90);
  const results: Candidate[][] = windows.map(() => []);
  const failedIdx: number[] = [];
  let done = 0;
  let next = 0;
  let rescued = 0;
  const perClip = (opts.rescueMinutesPerClip ?? 6) * 60;

  const worker = async () => {
    while (next < windows.length) {
      const i = next++;
      const w = windows[i]!;
      try {
        let found = await askWindow(complete, sentences, w, language, opts.hints, []);
        const span = sentences[w.to]!.end - sentences[w.from]!.start;
        if (span >= 240 && found.length < Math.floor(span / perClip)) {
          try {
            const more = await askWindow(complete, sentences, w, language, opts.hints, found.map((c) => [c.startSentence, c.endSentence] as [number, number]));
            const fresh = more.filter((m) => !found.some((f) => overlaps([f.startSentence, f.endSentence], m)));
            rescued += fresh.length;
            found = [...found, ...fresh];
          } catch (e) {
            log.warn(`Second look failed for window ${i + 1}/${windows.length}: ${(e as Error).message}`);
          }
        }
        results[i] = found;
      } catch (e) {
        failedIdx.push(i);
        log.warn(`AI analysis failed for window ${i + 1}/${windows.length}:`, (e as Error).message);
      }
      done++;
      onProgress(Math.round((done / windows.length) * 100));
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 3, windows.length) }, worker));

  if (windows.length > 0 && failedIdx.length === windows.length) throw new Error('The AI analysis failed for every part of the video. Check the AI provider configuration and try again.');
  const failedWindows = failedIdx.sort((a, b) => a - b).map((i) => windows[i]!);

  // Coverage by time: union of successful windows over total speech span.
  const total = sentences.length ? sentences[sentences.length - 1]!.end - sentences[0]!.start : 0;
  const ok = windows.filter((_, i) => !failedIdx.includes(i));
  let covered = 0;
  let cursorEnd = -Infinity;
  for (const w of ok) {
    const s = sentences[w.from]!.start;
    const e = sentences[w.to]!.end;
    covered += Math.max(0, e - Math.max(s, cursorEnd));
    cursorEnd = Math.max(cursorEnd, e);
  }
  return {
    candidates: results.flat(),
    windowsTotal: windows.length,
    windowsAnalysed: windows.length - failedIdx.length,
    failedWindows,
    rescued,
    coverage: total > 0 ? Math.min(1, Math.round((covered / total) * 1000) / 1000) : 1,
  };
}

export interface Refined {
  candidate: Candidate;
  start: number;
  end: number;
  firstWord: number;
  lastWord: number;
  text: string;
  /** Leading filler words (um, so, and...) were cut so the clip opens on content. */
  openingTrimmed?: boolean;
}

const OPENING_FILLER = new Set(['um', 'uh', 'er', 'erm', 'hmm', 'yeah', 'okay', 'ok', 'anyway', 'so', 'and', 'but', 'well', 'right']);
const normTok = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Turn sentence ranges into exact times, enforcing duration limits on sentence boundaries,
 * trimming leading filler and dead air. Candidates that cannot satisfy the rules are dropped.
 */
export function refineBoundaries(c: Candidate, sentences: Sentence[], words: Word[], duration: number): Refined | null {
  let a = c.startSentence;
  let b = c.endSentence;
  const timeOf = (x: number, y: number) => words[sentences[y]!.lastWord]!.end - words[sentences[x]!.firstWord]!.start;

  // Too long: drop trailing sentences until it fits.
  while (b > a && timeOf(a, b) > MAX_CLIP_SECONDS - 0.7) b--;
  if (timeOf(a, b) > MAX_CLIP_SECONDS - 0.7) return null; // a single sentence longer than a minute
  // Too short: extend forward while the speech continues, then backward.
  while (timeOf(a, b) < MIN_CLIP_SECONDS && b + 1 < sentences.length && sentences[b + 1]!.gapBefore < 1.5 && timeOf(a, b + 1) <= MAX_CLIP_SECONDS - 0.7) b++;
  while (timeOf(a, b) < MIN_CLIP_SECONDS && a > 0 && sentences[a]!.gapBefore < 1.5 && timeOf(a - 1, b) <= MAX_CLIP_SECONDS - 0.7) a--;
  if (timeOf(a, b) < MIN_CLIP_SECONDS - 1) return null;

  let fw = sentences[a]!.firstWord;
  const lw = sentences[b]!.lastWord;
  // Open on content: skip up to two filler words at the start of the first sentence, if enough of it remains
  // and the clip stays long enough.
  let trimmed = false;
  for (let k = 0; k < 2; k++) {
    const w = words[fw]!;
    const rest = lw - fw;
    if (OPENING_FILLER.has(normTok(w.text)) && rest >= 5 && words[lw]!.end - words[fw + 1]!.start >= MIN_CLIP_SECONDS) {
      fw++;
      trimmed = true;
    } else break;
  }
  const first = words[fw]!;
  const last = words[lw]!;
  const prev = words[fw - 1];
  const nxt = words[lw + 1];

  // Natural padding: a little air before the first word and after the last, never into a neighbouring word.
  let start = first.start - 0.25;
  if (prev) start = Math.max(start, (prev.end + first.start) / 2);
  let end = last.end + 0.45;
  if (nxt) end = Math.min(end, (last.end + nxt.start) / 2 + 0.05);
  start = Math.max(0, start);
  end = Math.min(duration, Math.max(end, last.end + 0.1));
  if (end - start > MAX_CLIP_SECONDS) end = start + MAX_CLIP_SECONDS;

  const text = words
    .slice(fw, lw + 1)
    .map((w) => w.text)
    .join(' ');
  return { candidate: c, start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000, firstWord: fw, lastWord: lw, text, ...(trimmed ? { openingTrimmed: true } : {}) };
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** Simple de-duplication (time overlap or near-identical text). The pipeline uses selectDiverse in select.ts. */
export function dedupe(list: Refined[]): Refined[] {
  const sorted = [...list].sort((x, y) => y.candidate.scores.overall - x.candidate.scores.overall);
  const kept: Refined[] = [];
  const kw = new Map<Refined, Set<string>>();
  for (const r of sorted) {
    const words = new Set(contentWords(r.text));
    kw.set(r, words);
    let dup = false;
    for (const k of kept) {
      const overlap = Math.min(r.end, k.end) - Math.max(r.start, k.start);
      if (overlap > 0) {
        const shorter = Math.min(r.end - r.start, k.end - k.start);
        if (overlap / shorter > 0.4) {
          dup = true;
          break;
        }
      }
      if (jaccard(words, kw.get(k)!) > 0.6) {
        dup = true;
        break;
      }
    }
    if (!dup) kept.push(r);
  }
  return kept.sort((x, y) => x.start - y.start);
}
