import type { TranscriptSegment, TranscriptWord } from '../ai/transcription.ts';

export interface Word extends TranscriptWord {
  /** True when this word closes a Whisper segment. */
  segEnd?: boolean;
}

export interface Sentence {
  index: number;
  start: number;
  end: number;
  text: string;
  /** Index range into the words array (inclusive). */
  firstWord: number;
  lastWord: number;
  /** Silence in seconds between the previous sentence and this one. */
  gapBefore: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const TERMINAL = /[.!?…。！？]["'”’)\]]*$/;

/**
 * Whisper word timestamps carry no punctuation, but segment text does. Copy punctuation and casing from
 * the segment tokens onto the words where the tokens line up, so subtitles read properly.
 */
export function alignPunctuation(words: TranscriptWord[], segments: TranscriptSegment[]): Word[] {
  const out: Word[] = words.map((w) => ({ ...w }));
  let wi = 0;
  for (const seg of segments) {
    const tokens = seg.text.split(/\s+/).filter(Boolean);
    // first word that starts inside this segment
    while (wi < out.length && out[wi]!.start < seg.start - 0.15) wi++;
    let first = wi;
    let last = first;
    while (last < out.length && out[last]!.start < seg.end - 0.01) last++;
    last -= 1;
    if (last < first) continue;
    let ti = 0;
    for (let k = first; k <= last && ti < tokens.length; k++) {
      const w = out[k]!;
      // try to match the next few tokens (handles tokens Whisper split or merged)
      for (let look = 0; look < 3 && ti + look < tokens.length; look++) {
        const t = tokens[ti + look]!;
        if (norm(t) && norm(t) === norm(w.text)) {
          w.text = t;
          ti += look + 1;
          break;
        }
      }
    }
    out[last]!.segEnd = true;
    // make sure the last word carries the segment's terminal punctuation
    const lastTok = tokens[tokens.length - 1];
    if (lastTok && TERMINAL.test(lastTok) && !TERMINAL.test(out[last]!.text) && norm(lastTok) === norm(out[last]!.text)) {
      out[last]!.text = lastTok;
    }
    wi = last + 1;
    first = wi;
  }
  return out;
}

/** Split the word stream into sentences (terminal punctuation, long pauses, or overlong runs). */
export function buildSentences(words: Word[]): Sentence[] {
  const sentences: Sentence[] = [];
  let first = 0;
  const push = (from: number, to: number) => {
    if (to < from) return;
    const prevEnd = sentences.length ? sentences[sentences.length - 1]!.end : 0;
    sentences.push({
      index: sentences.length,
      start: words[from]!.start,
      end: words[to]!.end,
      text: words
        .slice(from, to + 1)
        .map((w) => w.text)
        .join(' '),
      firstWord: from,
      lastWord: to,
      gapBefore: Math.max(0, words[from]!.start - prevEnd),
    });
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = words[i + 1];
    const len = i - first + 1;
    const terminal = TERMINAL.test(w.text);
    const longPause = !!next && next.start - w.end > 1.2;
    const segmentBreakNoPunct = !!w.segEnd && !!next && next.start - w.end > 0.5 && len >= 4;
    if (!next || terminal || longPause || segmentBreakNoPunct || len >= 45) {
      push(first, i);
      first = i + 1;
    }
  }
  // Merge dangling one/two-word fragments (e.g. "Right." "Yeah.") into the following sentence if they are adjacent.
  const merged: Sentence[] = [];
  for (const s of sentences) {
    const prev = merged[merged.length - 1];
    const tiny = prev && prev.lastWord - prev.firstWord + 1 <= 2 && s.gapBefore < 0.6 && s.lastWord - prev.firstWord < 45;
    if (tiny && prev) {
      prev.lastWord = s.lastWord;
      prev.end = s.end;
      prev.text = `${prev.text} ${s.text}`;
    } else merged.push({ ...s });
  }
  merged.forEach((s, i) => (s.index = i));
  return merged;
}
