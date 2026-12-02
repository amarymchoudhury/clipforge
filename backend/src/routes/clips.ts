import { Router } from 'express';
import { z } from 'zod';
import { query } from '../supabase.ts';
import { removeObjects } from '../storage.ts';
import { UserError } from '../log.ts';
import { uid } from '../auth.ts';
import { SUBTITLE_FONTS, SUBTITLE_THEMES } from '../../../shared/subtitleThemes.ts';
import { estimateLineWidth, groupWordsIntoLines, maxCaptionWidth, round3, segmentsToSrt } from '../../../shared/subtitleUtils.ts';
import { buildClipSegments } from '../pipeline/subtitles.ts';
import type { Word } from '../pipeline/sentences.ts';
import type { SubtitleSegment, SubtitleStyle } from '../../../shared/types.ts';
import { MAX_CLIP_SECONDS } from '../../../shared/types.ts';

export const clipsRouter = Router();

const idList = z.object({ clip_ids: z.array(z.string().uuid()).min(1).max(200) });

clipsRouter.post('/delete', async (req, res) => {
  const { clip_ids } = idList.parse(req.body);
  const rows = await query<{ storage_path: string | null; thumbnail_path: string | null }>(
    'delete from public.generated_clips where id = any($1::uuid[]) and user_id = $2 returning storage_path, thumbnail_path',
    [clip_ids, uid(req)],
  );
  await removeObjects('clips', rows.flatMap((r) => [r.storage_path ?? '', r.thumbnail_path ?? '']));
  res.json({ ok: true, deleted: rows.length });
});

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const styleSchema = z.object({
  theme: z.string().refine((t) => SUBTITLE_THEMES.some((x) => x.id === t), 'Unknown theme'),
  // Only fonts installed in the Docker image; also keeps characters that could break the ASS file out of the style line.
  font_family: z.string().refine((f) => (SUBTITLE_FONTS as readonly string[]).includes(f), 'Unknown font'),
  font_size: z.number().min(20).max(200),
  text_color: hex,
  highlight_color: hex,
  outline_color: hex,
  outline_width: z.number().min(0).max(30),
  shadow: z.boolean(),
  background_color: hex.nullable(),
  background_opacity: z.number().min(0).max(1),
  position: z.enum(['top', 'middle', 'bottom']),
  offset_y: z.number().min(-0.5).max(0.5),
  animation: z.enum(['none', 'fade', 'pop', 'slide_up', 'word_highlight', 'word_by_word', 'glow', 'karaoke']),
  uppercase: z.boolean(),
  words_per_line: z.number().int().min(1).max(10),
});

const segmentSchema = z.object({
  start: z.number().min(0),
  end: z.number().min(0),
  text: z.string().max(400),
  words: z.array(z.object({ text: z.string().max(80), start: z.number(), end: z.number(), emphasis: z.boolean().optional() })).max(80),
});

const rerenderSchema = z.object({
  title: z.string().trim().min(1).max(200),
  start_seconds: z.number().min(0),
  end_seconds: z.number().min(0),
  aspect_ratio: z.enum(['9:16', '1:1', '16:9']),
  crop: z.object({
    mode: z.enum(['auto', 'manual', 'blur_fill', 'follow', 'split']),
    center_x: z.number().min(0).max(1),
    center_y: z.number().min(0).max(1),
    zoom: z.number().min(1).max(3),
    // follow: camera path (time in seconds from the clip start, x as 0..1 of the source width)
    path: z.array(z.object({ t: z.number().min(0).max(3700), x: z.number().min(0).max(1) })).min(2).max(80).optional(),
    split: z.object({ top_x: z.number().min(0).max(1), bottom_x: z.number().min(0).max(1) }).optional(),
  }),
  hook_text: z.string().trim().max(120).nullable(),
  subtitle_theme: z.string(),
  subtitle_style: styleSchema,
  regenerate_subtitles: z.boolean(),
  subtitle_segments: z.array(segmentSchema).max(600).optional(),
  subtitle_delta: z.number().min(-3600).max(3600).default(0),
  language: z.string().max(10).default('en'),
});

/** Save editor changes and queue a re-render. */
clipsRouter.post('/:id/rerender', async (req, res) => {
  const userId = uid(req);
  const clipId = z.string().uuid().parse(req.params.id);
  const b = rerenderSchema.parse(req.body);

  const clip = (await query<{ id: string; project_id: string; keywords: string[] }>('select id, project_id, keywords from public.generated_clips where id = $1 and user_id = $2', [clipId, userId]))[0];
  if (!clip) throw new UserError('Clip not found.', 404);

  const dur = b.end_seconds - b.start_seconds;
  if (dur < 3) throw new UserError('Clips must be at least 3 seconds long.');
  if (dur > MAX_CLIP_SECONDS + 30) throw new UserError(`Clips can be at most ${MAX_CLIP_SECONDS + 30} seconds long.`);

  const orig = (await query<{ duration_seconds: string | null }>('select duration_seconds from public.original_videos where project_id = $1', [clip.project_id]))[0];
  if (orig?.duration_seconds && b.end_seconds > Number(orig.duration_seconds) + 0.05) throw new UserError('The end time is beyond the end of the source video.');

  const style = b.subtitle_style as SubtitleStyle;
  let segments: SubtitleSegment[];
  if (b.regenerate_subtitles || !b.subtitle_segments) {
    const tr = (await query<{ words: Word[] }>('select words from public.transcripts where project_id = $1', [clip.project_id]))[0];
    segments = tr ? buildClipSegments(tr.words, b.start_seconds, b.end_seconds, style, clip.keywords, b.aspect_ratio) : [];
  } else {
    // Keep the user's edited lines: shift by the trim delta and clip to the new duration.
    segments = b.subtitle_segments
      .map((s) => ({
        start: round3(s.start + b.subtitle_delta),
        end: round3(s.end + b.subtitle_delta),
        text: s.text,
        words: s.words.map((w) => ({ ...w, start: round3(w.start + b.subtitle_delta), end: round3(w.end + b.subtitle_delta) })),
      }))
      .filter((s) => s.end > 0.05 && s.start < dur && s.text.trim())
      .map((s) => ({ ...s, start: Math.max(0, s.start), end: Math.min(dur, s.end) }))
      .map((s) => ({ ...s, words: s.words.filter((w) => w.end > 0 && w.start < dur) }));
    // Re-group if the user changed words-per-line only (lines keep their own words otherwise).
    const flat = segments.flatMap((s) => s.words);
    if (flat.length && segments.some((s) => s.words.length > style.words_per_line)) segments = groupWordsIntoLines(flat, style.words_per_line, { maxWidth: maxCaptionWidth(b.aspect_ratio), measure: (t) => estimateLineWidth(style.uppercase ? t.toUpperCase() : t, style) });
  }

  await query(
    `update public.generated_clips set title = $2, start_seconds = $3, end_seconds = $4, aspect_ratio = $5, crop = $6::jsonb,
        hook_text = $7, subtitle_theme = $8, subtitle_style = $9::jsonb, render_status = 'pending', render_error = null
      where id = $1`,
    [clipId, b.title, b.start_seconds, b.end_seconds, b.aspect_ratio, JSON.stringify(b.crop), b.hook_text || null, style.theme, JSON.stringify(style)],
  );
  await query(
    `insert into public.subtitles (clip_id, user_id, language, segments, srt, edited) values ($1,$2,$3,$4::jsonb,$5,$6)
     on conflict (clip_id) do update set segments = excluded.segments, srt = excluded.srt, language = excluded.language, edited = excluded.edited`,
    [clipId, userId, b.language, JSON.stringify(segments), segmentsToSrt(segments), !b.regenerate_subtitles],
  );
  res.json({ ok: true });
});

/** Try again after a failed render (keeps every setting; only the status changes). */
clipsRouter.post('/:id/render', async (req, res) => {
  const clipId = z.string().uuid().parse(req.params.id);
  const rows = await query<{ id: string }>(
    `update public.generated_clips set render_status = 'pending', render_error = null
      where id = $1 and user_id = $2 and render_status = 'failed' returning id`,
    [clipId, uid(req)],
  );
  if (rows.length === 0) throw new UserError('This clip is not in a failed state, or it does not exist.', 409);
  res.json({ ok: true });
});
