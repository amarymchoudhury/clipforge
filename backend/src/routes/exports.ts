import { Router } from 'express';
import { z } from 'zod';
import { query } from '../supabase.ts';
import { signedUrl } from '../storage.ts';
import { UserError } from '../log.ts';
import { uid } from '../auth.ts';

export const exportsRouter = Router();

const bodySchema = z.object({
  clip_ids: z.array(z.string().uuid()).min(1).max(100),
  options: z.object({
    platform: z.enum(['generic', 'tiktok', 'instagram_reels', 'facebook_reels', 'youtube_shorts']).default('generic'),
    aspect_ratio: z.enum(['9:16', '1:1', '16:9']).nullable().default(null),
    resolution: z.union([z.literal(720), z.literal(1080)]).default(1080),
    burn_subtitles: z.boolean().default(true),
    include_srt: z.boolean().default(false),
  }),
});

exportsRouter.post('/', async (req, res) => {
  const userId = uid(req);
  const b = bodySchema.parse(req.body);
  const owned = await query<{ id: string }>(
    `select id from public.generated_clips where id = any($1::uuid[]) and user_id = $2 and render_status = 'ready'`,
    [b.clip_ids, userId],
  );
  if (owned.length === 0) throw new UserError('None of the selected clips are ready to export yet.');
  const running = await query<{ n: string }>(`select count(*) n from public.exports where user_id = $1 and status in ('queued','running')`, [userId]);
  if (Number(running[0]?.n) >= 3) throw new UserError('You already have several exports in progress. Wait for one to finish.', 429);
  const ids = b.clip_ids.filter((id) => owned.some((o) => o.id === id));
  const rows = await query<{ id: string }>(
    `insert into public.exports (user_id, clip_ids, options) values ($1,$2::uuid[],$3::jsonb) returning id`,
    [userId, ids, JSON.stringify(b.options)],
  );
  res.json({ exportId: rows[0]!.id });
});

exportsRouter.get('/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const row = (await query<{ id: string; status: string; progress: number; error: string | null; file_name: string | null; storage_path: string | null }>(
    'select id, status, progress, error, file_name, storage_path from public.exports where id = $1 and user_id = $2',
    [id, uid(req)],
  ))[0];
  if (!row) throw new UserError('Export not found.', 404);
  const download_url = row.status === 'completed' && row.storage_path ? await signedUrl('clips', row.storage_path, row.file_name ?? undefined, 3600) : null;
  res.json({ id: row.id, status: row.status, progress: row.progress, error: row.error, file_name: row.file_name, download_url });
});
