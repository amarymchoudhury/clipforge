import 'express-async-errors';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import { config } from './config.ts';
import { log, UserError } from './log.ts';
import { pool } from './supabase.ts';
import { requireAdmin, requireApproved } from './auth.ts';
import { projectsRouter } from './routes/projects.ts';
import { clipsRouter } from './routes/clips.ts';
import { exportsRouter } from './routes/exports.ts';
import { importRouter } from './routes/importUrl.ts';
import { adminRouter } from './routes/admin.ts';
import { startWorkers, stopWorkers } from './jobs/worker.ts';
import { findMissingMigrations } from './schemaCheck.ts';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());
app.use(
  cors({
    origin(origin, cb) {
      // Non-browser callers (health checks) have no Origin header.
      if (!origin || config.corsOrigins.includes(origin.replace(/\/+$/, ''))) return cb(null, true);
      cb(new UserError('Origin not allowed', 403));
    },
    allowedHeaders: ['Authorization', 'Content-Type'],
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    maxAge: 600,
  }),
);
app.use(express.json({ limit: '2mb' }));
app.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false }));

app.get('/health', async (_req, res) => {
  try {
    await pool.query('select 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

const slowLimit = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please slow down.' } });

app.use('/api/projects', requireApproved, projectsRouter);
app.use('/api/clips', requireApproved, clipsRouter);
app.use('/api/exports', requireApproved, exportsRouter);
app.use('/api/import', requireApproved, slowLimit, importRouter);
app.use('/api/admin', requireApproved, requireAdmin, adminRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    const i = err.issues[0];
    res.status(400).json({ error: `Invalid request${i ? `: ${i.path.join('.')} ${i.message}` : ''}`, code: 'validation' });
    return;
  }
  if (err instanceof UserError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  log.error('Unhandled error', err);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
});

// Refuse to run against a database that has not been migrated far enough (clear message instead of failing jobs later).
try {
  const missing = await findMissingMigrations();
  if (missing.length > 0) {
    log.error(`The database is missing migrations. Run these files in the Supabase SQL editor, in order, then restart: ${missing.join(', ')}`);
    process.exit(1);
  }
} catch (e) {
  log.error('Could not check the database schema (is DATABASE_URL correct and reachable?). Continuing; /health will report the problem.', e);
}

const server = app.listen(config.PORT, () => {
  log.info(`ClipForge backend listening on :${config.PORT}`);
  if (config.RUN_WORKER) startWorkers();
  else log.info('RUN_WORKER=false: API only, no background processing in this process');
});

function shutdown(signal: string) {
  log.info(`${signal} received, shutting down`);
  stopWorkers();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => log.error('Unhandled rejection', e));
