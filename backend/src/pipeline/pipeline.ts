import path from 'node:path';
import fs from 'node:fs';
import { config } from '../config.ts';
import { log, UserError } from '../log.ts';
import { notify, query } from '../supabase.ts';
import { downloadToFile, removeObjects, uploadFile } from '../storage.ts';
import { downloadUrl } from '../ytdlp.ts';
import { normalise, probe, safeUnlink } from './ffmpeg.ts';
import { projectDir } from './workspace.ts';
import { transcribeVideo } from './transcribe.ts';
import { alignPunctuation, buildSentences, type Word } from './sentences.ts';
import { findBestClips, type FoundClip } from './clipFinder.ts';
import { completeJson } from '../ai/llm.ts';
import { NO_VISUAL, scanVideo, type VisualScan } from './visual.ts';
import { makeVisionCheck } from './visionReview.ts';
import { DEFAULT_CROP } from './faces.ts';
import { mapLimit, resumePlan, type ExistingClip } from './resume.ts';
import { detectFraming } from './faces.ts';
import { buildClipSegments } from './subtitles.ts';
import { renderStoredClip } from './clipRender.ts';
import { getTheme } from '../../../shared/subtitleThemes.ts';
import { segmentsToSrt } from '../../../shared/subtitleUtils.ts';
import type { AnalysisSummary, AspectRatio, CropSettings, ProjectStatus } from '../../../shared/types.ts';

export interface JobRow {
  id: string;
  project_id: string;
  user_id: string;
  attempts: number;
  max_attempts: number;
  options: { aspect_ratio?: AspectRatio; subtitle_theme?: string; language?: string };
}

interface OriginalRow {
  id: string;
  source_type: 'upload' | 'url';
  source_url: string | null;
  storage_path: string | null;
  normalised_path: string | null;
  duration_seconds: string | null;
  width: number | null;
  height: number | null;
  fps: string | null;
}

class Stage {
  job: JobRow;
  constructor(job: JobRow) {
    this.job = job;
  }
  private last = { status: '', detail: '' as string | null, progress: -1 };
  /** Update the stage, percentage and a short human-readable detail ("Reviewing the best moments (2/5)"). */
  async set(status: ProjectStatus, progress: number, detail: string | null = null) {
    const p = Math.max(0, Math.min(99, Math.round(progress)));
    // Many callers report every percent; only write when something visible changed.
    if (this.last.status === status && this.last.progress === p && this.last.detail === detail) return;
    this.last = { status, detail, progress: p };
    await query(`update public.projects set status = $2, progress = $3, progress_detail = $4, error_message = null where id = $1`, [this.job.project_id, status, p, detail]);
    await query(`update public.processing_jobs set stage = $2, progress = $3, detail = $4 where id = $1`, [this.job.id, status, p, detail]);
  }
}

async function projectExists(id: string): Promise<boolean> {
  return (await query('select 1 from public.projects where id = $1', [id])).length > 0;
}

/** Stage 1: get a standard H.264/AAC working copy of the video into storage. */
async function ingest(job: JobRow, stage: Stage, dir: string): Promise<{ localPath: string; duration: number; width: number; height: number; fps: number }> {
  const orig = (await query<OriginalRow>('select * from public.original_videos where project_id = $1', [job.project_id]))[0];
  if (!orig) throw new UserError('The video record could not be found.');
  const local = path.join(dir, 'normalised.mp4');

  // Resume: the working copy already exists from an earlier attempt.
  if (orig.normalised_path && orig.duration_seconds && orig.width && orig.height) {
    if (!fs.existsSync(local) || fs.statSync(local).size === 0) {
      await stage.set('analysing', 5);
      await downloadToFile('originals', orig.normalised_path, local);
    }
    return { localPath: local, duration: Number(orig.duration_seconds), width: orig.width, height: orig.height, fps: Number(orig.fps) || 30 };
  }

  await stage.set('analysing', 2);
  let source: string;
  if (orig.source_type === 'url') {
    if (!orig.source_url) throw new UserError('The video link is missing.');
    source = await downloadUrl(orig.source_url, dir, (pct) => void stage.set('analysing', 2 + pct * 0.05).catch(() => undefined));
  } else {
    if (!orig.storage_path) throw new UserError('The uploaded file is missing.');
    source = path.join(dir, `source${path.extname(orig.storage_path) || '.bin'}`);
    await downloadToFile('originals', orig.storage_path, source);
  }
  await stage.set('analysing', 8);

  const info = await probe(source);
  if (info.duration < 15) throw new UserError('This video is too short to clip (it needs to be at least 15 seconds long).', 422);
  if (!info.audio) throw new UserError('This video has no audio track, so there is no speech to transcribe and analyse.', 422);

  let lastPct = -1;
  const how = await normalise(source, local, info, (pct) => {
    if (pct !== lastPct && pct % 5 === 0) {
      lastPct = pct;
      void stage.set('analysing', 8 + pct * 0.07).catch(() => undefined);
    }
  });
  log.info(`Project ${job.project_id}: ${info.formatName} ${info.video?.codec_name}/${info.audio.codec_name} ${info.width}x${info.height} -> ${how}`);
  safeUnlink(source);

  const norm = await probe(local);
  const objectPath = `${job.user_id}/${job.project_id}/normalised.mp4`;
  await stage.set('analysing', 15);
  await uploadFile('originals', objectPath, local, 'video/mp4');
  await query(
    `update public.original_videos set normalised_path = $2, duration_seconds = $3, width = $4, height = $5, fps = $6,
       video_codec = $7, audio_codec = $8, container = $9, size_bytes = coalesce(size_bytes, $10) where id = $1`,
    [orig.id, objectPath, norm.duration, norm.width, norm.height, norm.fps, info.video?.codec_name ?? null, info.audio.codec_name ?? null, info.formatName.split(',')[0] ?? null, info.sizeBytes || null],
  );
  return { localPath: local, duration: norm.duration, width: norm.width, height: norm.height, fps: norm.fps };
}

async function loadOrCreateTranscript(job: JobRow, stage: Stage, dir: string, localPath: string, duration: number): Promise<Word[]> {
  const existing = (await query<{ words: Word[] }>('select words from public.transcripts where project_id = $1', [job.project_id]))[0];
  if (existing && Array.isArray(existing.words) && existing.words.length > 0) return existing.words;

  await stage.set('transcribing', 16);
  const language = job.options.language && job.options.language !== 'auto' ? job.options.language : null;
  const t = await transcribeVideo(localPath, dir, duration, language, (pct) => void stage.set('transcribing', 16 + pct * 0.24).catch(() => undefined));
  if (t.words.length < 15) throw new UserError('No clear speech was found in this video, so there is nothing to clip. Videos need spoken dialogue.', 422);

  const words = alignPunctuation(t.words, t.segments);
  await query(
    `insert into public.transcripts (project_id, user_id, language, full_text, segments, words)
     values ($1,$2,$3,$4,$5::jsonb,$6::jsonb)
     on conflict (project_id) do update set language = excluded.language, full_text = excluded.full_text, segments = excluded.segments, words = excluded.words`,
    [job.project_id, job.user_id, t.language, words.map((w) => w.text).join(' '), JSON.stringify(t.segments), JSON.stringify(words)],
  );
  return words;
}

/** Render a clip; retry once, and if the fancy framing (follow/split) is the problem, fall back to a plain centred crop. */
async function renderWithRetry(clipId: string): Promise<void> {
  try {
    await renderStoredClip(clipId);
  } catch (first) {
    const row = (await query<{ crop: CropSettings }>('select crop from public.generated_clips where id = $1', [clipId]))[0];
    if (row && (row.crop.mode === 'follow' || row.crop.mode === 'split')) {
      log.warn(`Clip ${clipId}: ${row.crop.mode} framing failed (${(first as Error).message}); retrying with a centred crop`);
      await query('update public.generated_clips set crop = $2::jsonb where id = $1', [clipId, JSON.stringify({ ...DEFAULT_CROP })]);
    } else {
      log.warn(`Clip ${clipId}: render failed (${(first as Error).message}); retrying once`);
    }
    await renderStoredClip(clipId);
  }
}

export async function runPipeline(job: JobRow): Promise<void> {
  const stage = new Stage(job);
  const dir = projectDir(job.project_id);
  const aspect: AspectRatio = job.options.aspect_ratio ?? '9:16';
  const themeId = getTheme(job.options.subtitle_theme).id;
  const style = getTheme(themeId).style;

  const src = await ingest(job, stage, dir);
  if (!(await projectExists(job.project_id))) return;

  // ---- Resume: analysis already done, only rendering is left ---------------------------------------
  const prior = (await query<{ analysis_summary: AnalysisSummary | null }>('select analysis_summary from public.projects where id = $1', [job.project_id]))[0]?.analysis_summary ?? null;
  const existing = await query<ExistingClip>('select id, render_status from public.generated_clips where project_id = $1', [job.project_id]);
  const plan = resumePlan(prior, existing);
  let ids: string[];
  if (plan.resume) {
    log.info(`Project ${job.project_id}: resuming, ${plan.toRender.length} of ${existing.length} clips still need rendering`);
    ids = plan.toRender;
  } else {
    ids = await analyse(job, stage, dir, src, aspect, themeId, style);
  }

  // ---- Render (subtitles are burned in during rendering), a few clips at a time -----------------------
  let failed = 0;
  let lastError = '';
  let done = 0;
  await mapLimit(ids, config.RENDER_CONCURRENCY, async (id) => {
    if (!(await projectExists(job.project_id))) return;
    try {
      await renderWithRetry(id);
    } catch (e) {
      failed++;
      lastError = (e as Error).message;
      log.warn(`Clip ${id} failed to render:`, lastError);
    }
    done++;
    await stage.set('adding_subtitles', 65 + (done / Math.max(1, ids.length)) * 33, `Rendering clips with subtitles (${done}/${ids.length})`).catch(() => undefined);
  });
  if (!(await projectExists(job.project_id))) return;
  if (ids.length > 0 && failed === ids.length) throw new Error(`Every clip failed to render. Last error: ${lastError}`);

  const total = (await query<{ n: string }>(`select count(*)::text as n from public.generated_clips where project_id = $1`, [job.project_id]))[0]?.n ?? '0';
  const ready = (await query<{ n: string }>(`select count(*)::text as n from public.generated_clips where project_id = $1 and render_status = 'ready'`, [job.project_id]))[0]?.n ?? '0';
  await query(`update public.projects set status = 'completed', progress = 100, progress_detail = null, error_message = null where id = $1`, [job.project_id]);
  await query(`update public.processing_jobs set stage = 'completed', progress = 100, detail = null where id = $1`, [job.id]);

  const name = (await query<{ title: string }>('select title from public.projects where id = $1', [job.project_id]))[0]?.title ?? 'Your video';
  const made = Number(ready);
  await notify(
    job.user_id,
    'clips_ready',
    made > 0 ? `${made} clip${made === 1 ? '' : 's'} ready` : 'Processing finished',
    made > 0
      ? `"${name}" has been analysed${Number(total) > made ? ` (${Number(total) - made} clip${Number(total) - made === 1 ? '' : 's'} could not be rendered; open the project to retry)` : ''} and your clips are ready to review.`
      : `"${name}" was analysed but no moments were strong enough to clip.`,
    job.project_id,
  );
}

/** Find the best clips, store them (with subtitles), and return the ids that need rendering. */
async function analyse(job: JobRow, stage: Stage, dir: string, src: { localPath: string; duration: number; width: number; height: number }, aspect: AspectRatio, themeId: string, style: ReturnType<typeof getTheme>['style']): Promise<string[]> {
  const words = await loadOrCreateTranscript(job, stage, dir, src.localPath, src.duration);
  const language = (await query<{ language: string | null }>('select language from public.transcripts where project_id = $1', [job.project_id]))[0]?.language ?? null;
  await query('update public.projects set analysis_summary = null where id = $1', [job.project_id]);

  const sentences = buildSentences(words);
  if (sentences.length < 3) throw new UserError('Not enough speech was found to find clips.', 422);

  // ---- Look at the frames (whole video, one pass) -----------------------------------------------------
  let visual: VisualScan = NO_VISUAL;
  if (config.VISUAL_ANALYSIS) {
    await stage.set('finding_clips', 40, 'Looking at the video frames');
    visual = await scanVideo(src.localPath, dir, (pct) => void stage.set('finding_clips', 40 + pct * 0.06, `Looking at the video frames (${pct}%)`).catch(() => undefined), src.duration);
  }

  // ---- Find clips across the whole video --------------------------------------------------------------
  await stage.set('finding_clips', 46, 'Reading the whole transcript');
  const found = await findBestClips({
    sentences,
    words,
    duration: src.duration,
    language,
    visual,
    minScore: config.MIN_CLIP_SCORE,
    complete: completeJson,
    review: config.AI_REVIEW,
    ...(config.VISION_REVIEW ? { vision: makeVisionCheck(src.localPath), visionMax: config.VISION_REVIEW_MAX } : {}),
    onProgress: (pct, detail) => void stage.set('finding_clips', 46 + pct * 0.09, detail).catch(() => undefined),
  });
  const clips: FoundClip[] = found.clips;
  log.info(`Project ${job.project_id}: ${found.summary.candidates} candidates -> ${found.summary.after_quality_filter} above the bar -> ${clips.length} selected (coverage ${Math.round(found.summary.coverage * 100)}%)`);

  // ---- Framing (who is on screen and who speaks), two clips at a time --------------------------------
  await stage.set('generating_clips', 56, 'Framing the clips');
  let framed = 0;
  const framings = await mapLimit(clips, 2, async (r) => {
    const f = await detectFraming(src.localPath, r.start, r.end, src.width, src.height, aspect);
    framed++;
    await stage.set('generating_clips', 56 + (framed / Math.max(1, clips.length)) * 8, `Framing the clips (${framed}/${clips.length})`).catch(() => undefined);
    return f;
  });

  // ---- Replace old clips with the new set -----------------------------------------------------------
  const old = await query<{ storage_path: string | null; thumbnail_path: string | null }>('delete from public.generated_clips where project_id = $1 returning storage_path, thumbnail_path', [job.project_id]);
  await removeObjects('clips', old.flatMap((o) => [o.storage_path ?? '', o.thumbnail_path ?? '']));

  const ids: string[] = [];
  for (let i = 0; i < clips.length; i++) {
    const r = clips[i]!;
    const c = r.candidate;
    const framing = framings[i]!;
    const segments = buildClipSegments(words, r.start, r.end, style, c.keywords, aspect);
    const analysis = { ...r.analysis, flags: [...(r.analysis.flags ?? []), `framing:${framing.reason}`] };
    const rows = await query<{ id: string }>(
      `insert into public.generated_clips
         (project_id, user_id, title, description, hook_text, start_seconds, end_seconds, score_overall, score_breakdown,
          category, title_suggestions, hashtags, aspect_ratio, crop, subtitle_theme, keywords, analysis, render_status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14::jsonb,$15,$16,$17::jsonb,'rendering') returning id`,
      [
        job.project_id, job.user_id, c.title.slice(0, 200), c.description || null, r.hook || null, r.start, r.end, c.scores.overall,
        JSON.stringify(c.scores), c.category, c.titleSuggestions, c.hashtags, aspect, JSON.stringify(framing.crop), themeId, c.keywords,
        JSON.stringify(analysis),
      ],
    );
    const id = rows[0]!.id;
    ids.push(id);
    await query(
      `insert into public.subtitles (clip_id, user_id, language, segments, srt) values ($1,$2,$3,$4::jsonb,$5)`,
      [id, job.user_id, language ?? 'en', JSON.stringify(segments), segmentsToSrt(segments)],
    );
  }
  // Saved last: its presence means "analysis finished, only rendering can be left to do".
  await query('update public.projects set analysis_summary = $2::jsonb where id = $1', [job.project_id, JSON.stringify(found.summary)]);
  return ids;
}
