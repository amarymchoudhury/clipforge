import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { downloadToFile } from '../storage.ts';
import { log } from '../log.ts';

export function projectDir(projectId: string): string {
  const d = path.join(config.WORK_DIR, 'projects', projectId);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function tempDir(prefix: string): string {
  const d = path.join(config.WORK_DIR, 'tmp', `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const inflight = new Map<string, Promise<string>>();

/** Local path of the normalised working copy of a project, downloading it from storage on first use. */
export async function ensureLocalSource(projectId: string, normalisedPath: string): Promise<string> {
  const dest = path.join(projectDir(projectId), 'normalised.mp4');
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
    const now = new Date();
    fs.utimesSync(dest, now, now);
    return dest;
  }
  const existing = inflight.get(projectId);
  if (existing) return existing;
  const p = (async () => {
    const tmp = `${dest}.part`;
    await downloadToFile('originals', normalisedPath, tmp);
    fs.renameSync(tmp, dest);
    return dest;
  })().finally(() => inflight.delete(projectId));
  inflight.set(projectId, p);
  return p;
}

/** Remove cached working files that have not been touched for a while. */
export function cleanupWorkDir(maxAgeMs = 6 * 60 * 60 * 1000) {
  for (const sub of ['projects', 'tmp']) {
    const root = path.join(config.WORK_DIR, sub);
    if (!fs.existsSync(root)) continue;
    for (const name of fs.readdirSync(root)) {
      const dir = path.join(root, name);
      try {
        let newest = fs.statSync(dir).mtimeMs;
        for (const f of fs.readdirSync(dir)) newest = Math.max(newest, fs.statSync(path.join(dir, f)).mtimeMs);
        if (Date.now() - newest > maxAgeMs) {
          fs.rmSync(dir, { recursive: true, force: true });
          log.info(`Cleaned up ${sub}/${name}`);
        }
      } catch {
        /* ignore */
      }
    }
  }
}
