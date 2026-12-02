import { Router } from 'express';
import { z } from 'zod';
import { admin, query, withTx } from '../supabase.ts';
import { removePrefix } from '../storage.ts';
import { config } from '../config.ts';
import { UserError } from '../log.ts';
import { uid } from '../auth.ts';
import { ACCEPTED_VIDEO_EXTENSIONS } from '../../../shared/types.ts';
import { SUBTITLE_THEMES } from '../../../shared/subtitleThemes.ts';

export const projectsRouter = Router();

const uuid = z.string().uuid();

export const optionsSchema = z.object({
  aspect_ratio: z.enum(['9:16', '1:1', '16:9']).default('9:16'),
  subtitle_theme: z.string().refine((t) => SUBTITLE_THEMES.some((x) => x.id === t), 'Unknown subtitle theme').default('classic_white'),
  language: z.string().regex(/^(auto|[a-z]{2,3})$/).default('auto'),
});

async function ownProject(projectId: string, userId: string) {
  if (!uuid.safeParse(projectId).success) throw new UserError('Project not found.', 404);
  const rows = await query<{ id: string; status: string }>('select id, status from public.projects where id = $1 and user_id = $2', [projectId, userId]);
  if (!rows[0]) throw new UserError('Project not found.', 404);
  return rows[0];
}

/** Called by the browser after a direct-to-storage upload finishes: registers the video and queues processing. */
projectsRouter.post('/:id/start', async (req, res) => {
  const userId = uid(req);
  const p = await ownProject(req.params.id!, userId);
  if (p.status !== 'uploaded') throw new UserError('This project has already been started.', 409);

  const body = z
    .object({
      storage_path: z.string().min(3).max(500),
      original_name: z.string().max(300),
      size_bytes: z.number().int().positive(),
      options: optionsSchema,
    })
    .parse(req.body);

  if (!body.storage_path.startsWith(`${userId}/${p.id}/`) || body.storage_path.includes('..')) throw new UserError('Invalid file location.', 400);
  if (body.size_bytes > config.maxUploadBytes) throw new UserError(`Files larger than ${config.MAX_UPLOAD_GB} GB are not supported.`, 413);

  const ext = body.original_name.split('.').pop()?.toLowerCase() ?? '';
  // The real check is FFprobe during processing (container + codec, not the extension).
  // This only rejects obviously wrong file types early; unusual extensions are still inspected.
  const known = (ACCEPTED_VIDEO_EXTENSIONS as readonly string[]).includes(ext);
  if (!known && /^(jpe?g|png|gif|webp|pdf|zip|rar|docx?|xlsx?|txt|mp3|wav|flac|aac|ogg)$/.test(ext)) {
    throw new UserError('That does not look like a video file.', 400);
  }

  // Verify the object really exists in storage (size is checked by comparing metadata).
  const dir = `${userId}/${p.id}`;
  const fileName = body.storage_path.slice(dir.length + 1);
  const { data: listing, error } = await admin.storage.from('originals').list(dir, { search: fileName, limit: 5 });
  if (error || !listing?.some((f) => f.name === fileName)) throw new UserError('The uploaded file was not found. Please upload it again.', 400);

  // One transaction: the status guard makes a double "start" impossible, and the job is only visible to
  // the worker once the project row says "queued" (so the worker's status updates are never overwritten).
  await withTx(async (q) => {
    const claimed = await q(`update public.projects set status = 'queued', progress = 0, error_message = null where id = $1 and status = 'uploaded' returning id`, [p.id]);
    if (claimed.length === 0) throw new UserError('This project has already been started.', 409);
    await q(
      `insert into public.original_videos (project_id, user_id, source_type, storage_path, title, size_bytes)
       values ($1,$2,'upload',$3,$4,$5) on conflict (project_id) do nothing`,
      [p.id, userId, body.storage_path, body.original_name.replace(/\.[^.]+$/, '').slice(0, 200), body.size_bytes],
    );
    await q(
      `insert into public.processing_jobs (project_id, user_id, status, stage, max_attempts, options) values ($1,$2,'queued','queued',$3,$4::jsonb)`,
      [p.id, userId, config.JOB_MAX_ATTEMPTS, JSON.stringify(body.options)],
    );
  });
  res.json({ ok: true });
});

/** Restart processing of a failed project from where it stopped (existing working copy/transcript are reused). */
projectsRouter.post('/:id/retry', async (req, res) => {
  const userId = uid(req);
  const p = await ownProject(req.params.id!, userId);
  if (p.status !== 'failed') throw new UserError('Only failed projects can be retried.', 409);
  const last = await query<{ options: unknown }>('select options from public.processing_jobs where project_id = $1 order by created_at desc limit 1', [p.id]);
  await withTx(async (q) => {
    const claimed = await q(`update public.projects set status = 'queued', progress = 0, error_message = null where id = $1 and status = 'failed' returning id`, [p.id]);
    if (claimed.length === 0) throw new UserError('Only failed projects can be retried.', 409);
    await q(
      `insert into public.processing_jobs (project_id, user_id, status, stage, max_attempts, options) values ($1,$2,'queued','queued',$3,$4::jsonb)`,
      [p.id, userId, config.JOB_MAX_ATTEMPTS, JSON.stringify(last[0]?.options ?? {})],
    );
  });
  res.json({ ok: true });
});

projectsRouter.delete('/:id', async (req, res) => {
  const userId = uid(req);
  const p = await ownProject(req.params.id!, userId);
  await query('delete from public.projects where id = $1', [p.id]); // cascades to videos, clips, subtitles, jobs, transcript
  await removePrefix('originals', `${userId}/${p.id}`);
  await removePrefix('clips', `${userId}/${p.id}`);
  res.json({ ok: true });
});
