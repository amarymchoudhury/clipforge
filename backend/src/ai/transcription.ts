import { config } from '../config.ts';

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscriptionResult {
  language: string | null;
  words: TranscriptWord[];
  segments: TranscriptSegment[];
}

/** Speech-to-text provider interface. Add another provider by implementing this and wiring it in transcribe.ts. */
export interface TranscriptionProvider {
  transcribe(audioFile: string, language: string | null): Promise<TranscriptionResult>;
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

/**
 * OpenAI-compatible /audio/transcriptions endpoint (OpenAI whisper-1, or Groq / self-hosted
 * Whisper servers via OPENAI_BASE_URL). Requests word-level timestamps, required for subtitles.
 */
export class OpenAiTranscription implements TranscriptionProvider {
  async transcribe(audioFile: string, language: string | null): Promise<TranscriptionResult> {
    if (!config.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is not configured on the backend, so speech-to-text is unavailable.');
    const fs = await import('node:fs');
    const bytes = fs.readFileSync(audioFile);

    for (let attempt = 0; attempt < 4; attempt++) {
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: 'audio/mpeg' }), 'audio.mp3');
      form.append('model', config.TRANSCRIPTION_MODEL);
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      form.append('timestamp_granularities[]', 'segment');
      if (language) form.append('language', language);

      const res = await fetch(`${config.OPENAI_BASE_URL}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.OPENAI_API_KEY}` },
        body: form,
      });
      if (res.ok) {
        const j = (await res.json()) as {
          language?: string;
          words?: { word: string; start: number; end: number }[];
          segments?: { start: number; end: number; text: string }[];
        };
        return {
          language: j.language ?? language,
          words: (j.words ?? []).map((w) => ({ text: w.word.trim(), start: w.start, end: w.end })).filter((w) => w.text),
          segments: (j.segments ?? []).map((s) => ({ start: s.start, end: s.end, text: s.text.trim() })),
        };
      }
      const body = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      if (res.status === 401) throw new Error('The transcription API key was rejected (401). Check OPENAI_API_KEY.');
      throw new Error(`Transcription failed (${res.status}): ${body.slice(0, 300)}`);
    }
    throw new Error('Transcription failed after several attempts.');
  }
}

export function getTranscriptionProvider(): TranscriptionProvider {
  return new OpenAiTranscription();
}
