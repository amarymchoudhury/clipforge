import 'dotenv/config';
import { z } from 'zod';

const boolDefaultTrue = z
  .string()
  .optional()
  .default('true')
  .transform((v) => v.toLowerCase() !== 'false');

const schema = z.object({
  PORT: z.coerce.number().default(8080),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  DATABASE_URL: z.string().min(10),

  BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),

  TRANSCRIPTION_PROVIDER: z.enum(['openai']).default('openai'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  TRANSCRIPTION_MODEL: z.string().default('whisper-1'),

  LLM_PROVIDER: z.enum(['anthropic', 'openai']).default('anthropic'),
  ANTHROPIC_API_KEY: z.string().optional(),
  LLM_OPENAI_API_KEY: z.string().optional(),
  LLM_OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  LLM_MODEL: z.string().min(1, 'LLM_MODEL is required'),

  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  PYTHON_PATH: z.string().default('python3'),
  WORK_DIR: z.string().default('/tmp/clipforge'),
  MAX_UPLOAD_GB: z.coerce.number().default(20),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  MIN_CLIP_SCORE: z.coerce.number().min(0).max(100).default(55),
  RUN_WORKER: boolDefaultTrue,

  /** Measure scene changes, movement and faces over the whole video (needs python3 + OpenCV; skipped if unavailable). */
  VISUAL_ANALYSIS: boolDefaultTrue,
  /** Second, full-text read of the shortlisted clips by the language model (better scores and hooks, more API calls). */
  AI_REVIEW: boolDefaultTrue,
  /** Let a vision-capable model look at a few frames of the strongest clips. Off by default (extra cost, needs a vision model). */
  VISION_REVIEW: z.string().optional().default('false').transform((v) => v.toLowerCase() === 'true'),
  VISION_REVIEW_MAX: z.coerce.number().int().min(1).max(100).default(30),
  /** Clips rendered at the same time. Each FFmpeg uses several cores, so keep this low. */
  RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),

  YTDLP_PATH: z.string().default('yt-dlp'),
  URL_IMPORT_ENABLED: boolDefaultTrue,
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Invalid backend configuration. Check your environment variables:\n${lines}`);
  process.exit(1);
}

const e = parsed.data;

export const config = {
  ...e,
  corsOrigins: e.CORS_ORIGINS.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean),
  maxUploadBytes: e.MAX_UPLOAD_GB * 1024 ** 3,
  urlImportEnabled: e.URL_IMPORT_ENABLED,
};

export type Config = typeof config;
