import fs from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';
import { slug } from '../util.ts';
import { query } from '../supabase.ts';
import { downloadToFile, uploadFile } from '../storage.ts';
import { ensureLocalSource, tempDir } from '../pipeline/workspace.ts';
import { renderClip } from '../pipeline/render.ts';
import { resolveStyle } from '../../../shared/subtitleThemes.ts';
import { segmentsToSrt } from '../../../shared/subtitleUtils.ts';
import type { AspectRatio, CropSettings, ExportPlatform, SubtitleSegment, SubtitleStyle } from '../../../shared/types.ts';

export interface ExportOptions {
  platform: ExportPlatform;
  aspect_ratio: AspectRatio | null;
  resolution: 720 | 1080;
  burn_subtitles: boolean;
  include_srt: boolean;
}

interface ExportRow {
  id: string;
  user_id: string;
  clip_ids: string[];
  options: ExportOptions;
}

interface ClipRow {
  id: string;
  project_id: string;
  title: string;
  start_seconds: string;
  end_seconds: string;
  aspect_ratio: AspectRatio;
  crop: CropSettings;
  hook_text: string | null;
  subtitle_theme: string;
  subtitle_style: SubtitleStyle | null;
  storage_path: string | null;
}

async function setProgress(id: string, pct: number) {
  await query('update public.exports set progress = $2, heartbeat_at = now() where id = $1', [id, Math.min(99, Math.max(0, Math.round(pct)))]);
}

export async function processExport(row: ExportRow): Promise<void> {
  const o = row.options;
  const work = tempDir('export');
  try {
    const clips = await query<ClipRow>(
      `select id, project_id, title, start_seconds, end_seconds, aspect_ratio, crop, hook_text, subtitle_theme, subtitle_style, storage_path
         from public.generated_clips where id = any($1::uuid[]) and user_id = $2 and render_status = 'ready'`,
      [row.clip_ids, row.user_id],
    );
    if (clips.length === 0) throw new Error('None of the selected clips are available to export.');
    // Keep the order the user selected.
    clips.sort((a, b) => row.clip_ids.indexOf(a.id) - row.clip_ids.indexOf(b.id));

    const files: { name: string; file: string }[] = [];
    const srts: { name: string; text: string }[] = [];
    const used = new Set<string>();

    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i]!;
      const aspect = o.aspect_ratio ?? clip.aspect_ratio;
      const suffix = o.platform === 'generic' ? '' : `-${o.platform}`;
      let name = `${slug(clip.title)}${suffix}`;
      for (let n = 2; used.has(name); n++) name = `${slug(clip.title)}${suffix}-${n}`;
      used.add(name);
      const out = path.join(work, `${name}.mp4`);
      const base = (i / clips.length) * 90;
      const span = 90 / clips.length;

      const subs = (await query<{ segments: SubtitleSegment[] }>('select segments from public.subtitles where clip_id = $1', [clip.id]))[0];
      const reusable = aspect === clip.aspect_ratio && o.resolution === 1080 && o.burn_subtitles && o.platform === 'generic' && !!clip.storage_path;

      if (reusable) {
        await downloadToFile('clips', clip.storage_path!, out);
      } else {
        const orig = (await query<{ normalised_path: string | null; width: number; height: number; fps: string }>('select normalised_path, width, height, fps from public.original_videos where project_id = $1', [clip.project_id]))[0];
        if (!orig?.normalised_path) throw new Error('The source video is no longer available for this clip.');
        const source = await ensureLocalSource(clip.project_id, orig.normalised_path);
        await renderClip({
          source,
          srcW: orig.width,
          srcH: orig.height,
          srcFps: Number(orig.fps) || 30,
          start: Number(clip.start_seconds),
          end: Number(clip.end_seconds),
          aspect,
          crop: clip.crop,
          style: resolveStyle(clip.subtitle_theme, clip.subtitle_style),
          segments: subs?.segments ?? [],
          hookText: clip.hook_text,
          burnSubtitles: o.burn_subtitles,
          resolution: o.resolution,
          platform: o.platform,
          output: out,
          workDir: work,
          onProgress: (pct) => void setProgress(row.id, base + (pct / 100) * span).catch(() => undefined),
        });
      }
      files.push({ name: `${name}.mp4`, file: out });
      if (o.include_srt) srts.push({ name: `${name}.srt`, text: segmentsToSrt(subs?.segments ?? []) });
      await setProgress(row.id, base + span);
    }

    let finalFile: string;
    let finalName: string;
    let contentType: string;
    if (files.length === 1 && srts.length === 0) {
      finalFile = files[0]!.file;
      finalName = files[0]!.name;
      contentType = 'video/mp4';
    } else {
      finalName = files.length === 1 ? `${files[0]!.name.replace(/\.mp4$/, '')}.zip` : `clipforge-${files.length}-clips.zip`;
      finalFile = path.join(work, finalName);
      await new Promise<void>((resolve, reject) => {
        const output = fs.createWriteStream(finalFile);
        const zip = archiver('zip', { zlib: { level: 0 } }); // MP4s are already compressed
        output.on('close', () => resolve());
        output.on('error', reject);
        zip.on('error', reject);
        zip.pipe(output);
        for (const f of files) zip.file(f.file, { name: f.name });
        for (const s of srts) zip.append(s.text, { name: s.name });
        void zip.finalize();
      });
      contentType = 'application/zip';
    }

    const objectPath = `${row.user_id}/exports/${row.id}/${finalName}`;
    await uploadFile('clips', objectPath, finalFile, contentType);
    await query(`update public.exports set status = 'completed', progress = 100, storage_path = $2, file_name = $3, finished_at = now(), error = null where id = $1`, [row.id, objectPath, finalName]);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
