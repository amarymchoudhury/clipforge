import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { config } from './config.ts';

/** Service-role client. Bypasses RLS: only ever used from trusted server code after explicit ownership checks. */
export const admin = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 8,
  idleTimeoutMillis: 30_000,
  ssl: /localhost|127\.0\.0\.1/.test(config.DATABASE_URL) ? undefined : { rejectUnauthorized: false },
});

pool.on('error', (err) => console.error('Postgres pool error', err.message));

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool.query<T>(text, params);
  return r.rows;
}

/** Run several statements atomically. */
export async function withTx<T>(fn: (q: <R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]) => Promise<R[]>) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(async <R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []) => (await client.query<R>(text, params)).rows);
    await client.query('commit');
    return result;
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export async function notify(
  userId: string,
  kind: 'clips_ready' | 'processing_failed' | 'account_approved' | 'account_rejected',
  title: string,
  body: string | null,
  projectId: string | null,
) {
  await pool.query(
    'insert into public.notifications (user_id, kind, title, body, project_id) values ($1,$2,$3,$4,$5)',
    [userId, kind, title, body, projectId],
  );
}
