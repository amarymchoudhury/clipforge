import os from 'node:os';
import { config } from '../config.ts';
import { log, UserError } from '../log.ts';
import { notify, query } from '../supabase.ts';
import { removeObjects } from '../storage.ts';
import { runPipeline, type JobRow } from '../pipeline/pipeline.ts';
import { renderStoredClip } from '../pipeline/clipRender.ts';
import { processExport, type ExportOptions } from '../exports/exporter.ts';
import { cleanupWorkDir } from '../pipeline/workspace.ts';

const instance = `${os.hostname()}-${process.pid}`;
let stopping = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function claimJob(): Promise<JobRow | null> {
  const rows = await query<JobRow>(
    `update public.processing_jobs set status = 'running', attempts = attempts + 1, started_at = coalesce(started_at, now()),
            locked_at = now(), locked_by = $1, error = null
      where id = (select id from public.processing_jobs where status = 'queued' and run_after <= now()
                   order by created_at for update skip locked limit 1)
      returning id, project_id, user_id, attempts, max_attempts, options`,
    [instance],
  );
  return rows[0] ?? null;
}

function userFacingMessage(e: unknown): string {
  if (e instanceof UserError) return e.message;
  const m = (e as Error).message ?? 'Unknown error';
  if (/OPENAI_API_KEY|ANTHROPIC_API_KEY|LLM_|API key|model .* was not found/i.test(m)) return `The AI service is not configured correctly on the server: ${m}`;
  return `Processing failed: ${m.slice(0, 300)}`;
}

async function runJob(job: JobRow) {
  log.info(`Job ${job.id} (project ${job.project_id}) attempt ${job.attempts}/${job.max_attempts}`);
  const beat = setInterval(() => void query('update public.processing_jobs set locked_at = now() where id = $1', [job.id]).catch(() => undefined), 60_000);
  try {
    await runPipeline(job);
    await query(`update public.processing_jobs set status = 'completed', finished_at = now(), progress = 100, stage = 'completed' where id = $1`, [job.id]);
    log.info(`Job ${job.id} completed`);
  } catch (e) {
    const permanent = e instanceof UserError;
    const msg = userFacingMessage(e);
    log.error(`Job ${job.id} failed:`, e);
    const exists = (await query('select 1 from public.projects where id = $1', [job.project_id])).length > 0;
    if (!exists) {
      await query(`update public.processing_jobs set status = 'failed', finished_at = now(), error = $2 where id = $1`, [job.id, 'Project was deleted']);
      return;
    }
    if (!permanent && job.attempts < job.max_attempts) {
      const delay = 30 * job.attempts;
      await query(`update public.processing_jobs set status = 'queued', run_after = now() + ($2 || ' seconds')::interval, error = $3, locked_at = null where id = $1`, [job.id, String(delay), msg]);
      await query(`update public.projects set status = 'queued', error_message = $2 where id = $1`, [job.project_id, `Attempt ${job.attempts} failed, retrying automatically. ${msg}`.slice(0, 500)]);
    } else {
      await query(`update public.processing_jobs set status = 'failed', finished_at = now(), error = $2 where id = $1`, [job.id, msg]);
      await query(`update public.projects set status = 'failed', error_message = $2 where id = $1`, [job.project_id, msg]);
      await notify(job.user_id, 'processing_failed', 'Processing failed', msg.slice(0, 300), job.project_id).catch(() => undefined);
    }
  } finally {
    clearInterval(beat);
  }
}

async function jobLoop() {
  while (!stopping) {
    try {
      const job = await claimJob();
      if (job) await runJob(job);
      else await sleep(3000);
    } catch (e) {
      log.error('Job loop error:', e);
      await sleep(5000);
    }
  }
}

async function clipLoop() {
  while (!stopping) {
    try {
      const rows = await query<{ id: string }>(
        `update public.generated_clips set render_status = 'rendering'
          where id = (select id from public.generated_clips where render_status = 'pending' order by updated_at for update skip locked limit 1)
          returning id`,
      );
      const id = rows[0]?.id;
      if (!id) {
        await sleep(2500);
        continue;
      }
      try {
        await renderStoredClip(id);
        log.info(`Re-rendered clip ${id}`);
      } catch (e) {
        log.error(`Clip ${id} render failed:`, e);
      }
    } catch (e) {
      log.error('Clip loop error:', e);
      await sleep(5000);
    }
  }
}

async function exportLoop() {
  while (!stopping) {
    try {
      const rows = await query<{ id: string; user_id: string; clip_ids: string[]; options: ExportOptions }>(
        `update public.exports set status = 'running', heartbeat_at = now()
          where id = (select id from public.exports where status = 'queued' order by created_at for update skip locked limit 1)
          returning id, user_id, clip_ids, options`,
      );
      const row = rows[0];
      if (!row) {
        await sleep(2000);
        continue;
      }
      try {
        await processExport(row);
        log.info(`Export ${row.id} completed`);
      } catch (e) {
        log.error(`Export ${row.id} failed:`, e);
        await query(`update public.exports set status = 'failed', error = $2, finished_at = now() where id = $1`, [row.id, (e as Error).message.slice(0, 400)]);
      }
    } catch (e) {
      log.error('Export loop error:', e);
      await sleep(5000);
    }
  }
}

async function recover() {
  const jobs = await query(`update public.processing_jobs set status = 'queued', locked_at = null, run_after = now()
      where status = 'running' and (locked_at is null or locked_at < now() - interval '5 minutes') returning id`);
  if (jobs.length) log.warn(`Recovered ${jobs.length} stalled job(s)`);
  // Only touch work whose owner has stopped sending heartbeats, so a second worker process is never disturbed.
  await query(`update public.exports set status = 'queued' where status = 'running' and heartbeat_at < now() - interval '10 minutes'`);
  await query(
    `update public.generated_clips set render_status = 'pending'
      where render_status = 'rendering' and updated_at < now() - interval '30 minutes'
        and project_id in (select id from public.projects where status in ('completed','failed'))`,
  );
}

async function maintenance() {
  try {
    await recover();
    cleanupWorkDir();
    const old = await query<{ id: string; storage_path: string | null }>(`delete from public.exports where created_at < now() - interval '24 hours' returning id, storage_path`);
    await removeObjects('clips', old.map((o) => o.storage_path ?? ''));
  } catch (e) {
    log.warn('Maintenance error:', e);
  }
}

export function startWorkers() {
  log.info(`Worker started (${instance}), concurrency ${config.WORKER_CONCURRENCY}`);
  void (async () => {
    // Recover work abandoned by a crashed process (stale heartbeat only, never another live worker's jobs).
    await maintenance();
    for (let i = 0; i < config.WORKER_CONCURRENCY; i++) void jobLoop();
    void clipLoop();
    void exportLoop();
    setInterval(() => void maintenance(), 60 * 1000);
  })();
}

export function stopWorkers() {
  stopping = true;
}
