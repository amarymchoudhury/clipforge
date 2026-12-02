import { useEffect, useState } from 'react';
import { supabase } from './supabase';

type Bucket = 'originals' | 'clips';
const cache = new Map<string, { url: string; expires: number }>();

/** Signed URL for a private storage object (cached for most of its lifetime). */
export async function getSignedUrl(bucket: Bucket, path: string, download?: string): Promise<string> {
  const key = `${bucket}:${path}:${download ?? ''}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.url;
  const ttl = 3600;
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, ttl, download ? { download } : undefined);
  if (error || !data) throw new Error(error?.message ?? 'Could not create a download link');
  cache.set(key, { url: data.signedUrl, expires: Date.now() + (ttl - 120) * 1000 });
  return data.signedUrl;
}

/** Hook: resolves a signed URL (or null while loading / when there is no path). */
export function useSignedUrl(bucket: Bucket, path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setUrl(null);
    if (!path) return;
    getSignedUrl(bucket, path)
      .then((u) => active && setUrl(u))
      .catch(() => active && setUrl(null));
    return () => {
      active = false;
    };
  }, [bucket, path]);
  return url;
}
