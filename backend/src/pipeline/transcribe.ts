import path from 'node:path';
import { encodeMp3Chunk, extractWav, detectSilences, type Silence, safeUnlink } from './ffmpeg.ts';
import { getTranscriptionProvider, type TranscriptSegment, type TranscriptWord } from '../ai/transcription.ts';

export interface Chunk {
  start: number;
  end: number;
}

/**
 * Split the audio into chunks of about `target` seconds, cutting in the middle of a silence near each
 * boundary so words are not cut in half. Pure function (unit tested).
 */
export function planChunks(duration: number, silences: Silence[], target = 600, window = 45): Chunk[] {
  const chunks: Chunk[] = [];
  let start = 0;
  while (duration - start > target + window) {
    const ideal = start + target;
    let cut = ideal;
    let best = Infinity;
    for (const s of silences) {
      const mid = (s.start + s.end) / 2;
      if (mid < ideal - window || mid > ideal + window || mid <= start + 60) continue;
      const d = Math.abs(mid - ideal);
      if (d < best) {
        best = d;
        cut = mid;
      }
    }
    chunks.push({ start, end: cut });
    start = cut;
  }
  chunks.push({ start, end: duration });
  return chunks;
}

export interface FullTranscript {
  language: string | null;
  words: TranscriptWord[];
  segments: TranscriptSegment[];
  silences: Silence[];
}

export async function transcribeVideo(
  normalisedVideo: string,
  workDir: string,
  duration: number,
  requestedLanguage: string | null,
  onProgress: (pct: number) => void,
): Promise<FullTranscript> {
  const wav = path.join(workDir, 'audio.wav');
  await extractWav(normalisedVideo, wav);
  const silences = await detectSilences(wav);
  const chunks = planChunks(duration, silences);
  const provider = getTranscriptionProvider();

  const words: TranscriptWord[] = [];
  const segments: TranscriptSegment[] = [];
  let language = requestedLanguage;

  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!;
    const mp3 = path.join(workDir, `chunk_${String(i).padStart(3, '0')}.mp3`);
    await encodeMp3Chunk(wav, mp3, c.start, c.end - c.start);
    const r = await provider.transcribe(mp3, language);
    safeUnlink(mp3);
    if (!language && r.language) language = r.language;
    for (const w of r.words) words.push({ text: w.text, start: w.start + c.start, end: w.end + c.start });
    for (const s of r.segments) segments.push({ text: s.text, start: s.start + c.start, end: s.end + c.start });
    onProgress(Math.round(((i + 1) / chunks.length) * 100));
  }
  safeUnlink(wav);

  words.sort((a, b) => a.start - b.start);
  // Repair impossible timings (end before start, overlaps)
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w.end <= w.start) w.end = w.start + 0.05;
    const next = words[i + 1];
    if (next && w.end > next.start) w.end = Math.max(w.start + 0.02, next.start);
  }
  return { language, words, segments, silences };
}
