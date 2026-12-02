import path from 'node:path';
import fs from 'node:fs';
import { query } from '../supabase.ts';
import { removeObjects, uploadFile } from '../storage.ts';
import { makeThumbnail } from './ffmpeg.ts';
import { renderClip } from './render.ts';
import { ensureLocalSource, tempDir } from './workspace.ts';
import { resolveStyle } from '../../../shared/subtitleThemes.ts';
import type { AspectRatio, CropSettings, SubtitleSegment, SubtitleStyle } from '../../../shared/types.ts';

interface ClipRow {
  id: string;
  project_id: string;
  user_id: string;
  start_seconds: string;
  end_seconds: string;
  aspect_ratio: AspectRatio;
  crop: CropSettings;
  hook_text: string | null;
  subtitle_theme: string;
  subtitle_style: SubtitleStyle | null;
  storage_path: string | null;
  thumbnail_path: string | null;
}

/** Render one stored clip (with subtitles from the database) and upload it. Updates render_status. */
export async function renderStoredClip(clipId: string): Promise<void> {
  const rows = await query<ClipRow>('select * from public.generated_clips where id = $1', [clipId]);
  const clip = rows[0];
  if (!clip) return;
  const work = tempDir('clip');
  try {
    const orig = (await query<{ normalised_path: string | null; width: number; height: number; fps: string }>('select normalised_path, width, height, fps from public.original_videos where project_id = $1', [clip.project_id]))[0];
    if (!orig?.normalised_path) throw new Error('The working copy of the source video is missing. Re-run processing for this project.');
    const subs = (await query<{ segments: SubtitleSegment[] }>('select segments from public.subtitles where clip_id = $1', [clip.id]))[0];
    const source = await ensureLocalSource(clip.project_id, orig.normalised_path);

    const out = path.join(work, 'clip.mp4');
    await renderClip({
      source,
      srcW: orig.width,
      srcH: orig.height,
      srcFps: Number(orig.fps) || 30,
      start: Number(clip.start_seconds),
      end: Number(clip.end_seconds),
      aspect: clip.aspect_ratio,
      crop: clip.crop,
      style: resolveStyle(clip.subtitle_theme, clip.subtitle_style),
      segments: subs?.segments ?? [],
      hookText: clip.hook_text,
      burnSubtitles: true,
      resolution: 1080,
      platform: 'generic',
      output: out,
      workDir: work,
    });

    const thumb = path.join(work, 'thumb.jpg');
    await makeThumbnail(out, thumb, Math.min(1.5, (Number(clip.end_seconds) - Number(clip.start_seconds)) / 3));

    const base = `${clip.user_id}/${clip.project_id}/${clip.id}`;
    // Versioned path so browsers/signed-URL caches never show a stale render after an edit.
    const v = Date.now();
    const videoPath = `${base}-${v}.mp4`;
    const thumbPath = `${base}-${v}.jpg`;
    await uploadFile('clips', videoPath, out, 'video/mp4');
    await uploadFile('clips', thumbPath, thumb, 'image/jpeg');

    await query(
      `update public.generated_clips set storage_path = $2, thumbnail_path = $3, render_status = 'ready', render_error = null where id = $1`,
      [clip.id, videoPath, thumbPath],
    );
    await removeObjects('clips', [clip.storage_path ?? '', clip.thumbnail_path ?? '']);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    await query(`update public.generated_clips set render_status = 'failed', render_error = $2 where id = $1`, [clipId, msg]);
    throw e;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
