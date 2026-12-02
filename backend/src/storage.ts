import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { URL } from 'node:url';
import { admin } from './supabase.ts';
import { config } from './config.ts';

export type Bucket = 'originals' | 'clips';

/** Stream a private storage object to a local file (works for multi-GB videos). */
export async function downloadToFile(bucket: Bucket, objectPath: string, dest: string): Promise<void> {
  const { data, error } = await admin.storage.from(bucket).createSignedUrl(objectPath, 3600);
  if (error || !data) throw new Error(`Could not access ${bucket}/${objectPath}: ${error?.message ?? 'not found'}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(data.signedUrl);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${bucket}/${objectPath}`);
  const out = fs.createWriteStream(dest);
  await pipeline(Readable.fromWeb(res.body as never), out);
}

/**
 * Stream a local file into storage with the service role key. Uses the raw REST endpoint
 * so large files never have to fit in memory.
 */
export async function uploadFile(bucket: Bucket, objectPath: string, file: string, contentType: string): Promise<void> {
  const size = fs.statSync(file).size;
  const encoded = objectPath.split('/').map(encodeURIComponent).join('/');
  const url = new URL(`${config.SUPABASE_URL}/storage/v1/object/${bucket}/${encoded}`);
  const lib = url.protocol === 'http:' ? http : https;

  await new Promise<void>((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.SUPABASE_SERVICE_ROLE_KEY}`,
          apikey: config.SUPABASE_SERVICE_ROLE_KEY,
          'Content-Type': contentType,
          'Content-Length': String(size),
          'x-upsert': 'true',
          'cache-control': 'max-age=3600',
        },
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) return resolve();
          reject(new Error(`Upload to ${bucket}/${objectPath} failed (${res.statusCode}): ${body.slice(0, 300)}`));
        });
      },
    );
    req.on('error', reject);
    fs.createReadStream(file).on('error', reject).pipe(req);
  });
}

export async function removeObjects(bucket: Bucket, paths: string[]): Promise<void> {
  const clean = paths.filter(Boolean);
  for (let i = 0; i < clean.length; i += 100) {
    const { error } = await admin.storage.from(bucket).remove(clean.slice(i, i + 100));
    if (error) console.warn(`Could not remove objects from ${bucket}: ${error.message}`);
  }
}

/** Remove every object under a prefix (e.g. "<user>/<project>/"). */
export async function removePrefix(bucket: Bucket, prefix: string): Promise<void> {
  const trimmed = prefix.replace(/\/+$/, '');
  const { data, error } = await admin.storage.from(bucket).list(trimmed, { limit: 1000 });
  if (error || !data) return;
  const files: string[] = [];
  for (const item of data) {
    if (item.id) files.push(`${trimmed}/${item.name}`);
    else await removePrefix(bucket, `${trimmed}/${item.name}`);
  }
  await removeObjects(bucket, files);
}

export async function signedUrl(bucket: Bucket, objectPath: string, downloadName?: string, ttl = 3600): Promise<string> {
  const { data, error } = await admin.storage
    .from(bucket)
    .createSignedUrl(objectPath, ttl, downloadName ? { download: downloadName } : undefined);
  if (error || !data) throw new Error(error?.message ?? 'Could not sign URL');
  return data.signedUrl;
}
