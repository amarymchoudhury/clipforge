import { Router } from 'express';
import { z } from 'zod';
import { withTx } from '../supabase.ts';
import { config } from '../config.ts';
import { UserError } from '../log.ts';
import { uid } from '../auth.ts';
import { assertPublicHttpUrl, fetchUrlInfo } from '../ytdlp.ts';
import { optionsSchema } from './projects.ts';

export const importRouter = Router();

const urlBody = z.object({ url: z.string().min(8).max(2000) });

importRouter.post('/preview', async (req, res) => {
  const { url } = urlBody.parse(req.body);
  if (!config.urlImportEnabled) {
    res.json({ supported: false, title: null, thumbnail: null, duration: null, channel: null, reason: 'URL import is disabled on this server. Please upload the video file instead.' });
    return;
  }
  await assertPublicHttpUrl(url);
  try {
    const info = await fetchUrlInfo(url);
    if (info.isLive) {
      res.json({ ...info, supported: false, reason: 'Live streams cannot be imported. Try again once the recording is available.' });
      return;
    }
    if (info.duration && info.duration < 15) {
      res.json({ ...info, supported: false, reason: 'This video is too short to clip (minimum 15 seconds).' });
      return;
    }
    res.json({ ...info, supported: true, reason: null });
  } catch (e) {
    if (e instanceof UserError && e.status !== 501 && e.status !== 400) {
      res.json({ supported: false, title: null, thumbnail: null, duration: null, channel: null, reason: e.message });
      return;
    }
    throw e;
  }
});

importRouter.post('/start', async (req, res) => {
  const userId = uid(req);
  const b = z.object({ url: z.string().min(8).max(2000), title: z.string().max(200).nullable(), options: optionsSchema }).parse(req.body);
  if (!config.urlImportEnabled) throw new UserError('URL import is disabled on this server.', 501);
  const u = await assertPublicHttpUrl(b.url);

  const title = (b.title || u.hostname).slice(0, 200);
  const projectId = await withTx(async (q) => {
    const p = (await q<{ id: string }>(`insert into public.projects (user_id, title, status) values ($1,$2,'queued') returning id`, [userId, title]))[0]!;
    await q(`insert into public.original_videos (project_id, user_id, source_type, source_url, title) values ($1,$2,'url',$3,$4)`, [p.id, userId, u.toString(), title]);
    await q(
      `insert into public.processing_jobs (project_id, user_id, status, stage, max_attempts, options) values ($1,$2,'queued','queued',$3,$4::jsonb)`,
      [p.id, userId, config.JOB_MAX_ATTEMPTS, JSON.stringify(b.options)],
    );
    return p.id;
  });
  res.json({ projectId });
});
