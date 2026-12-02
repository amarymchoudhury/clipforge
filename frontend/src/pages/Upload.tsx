import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import * as tus from 'tus-js-client';
import { AlertCircle, FileVideo, Link2, Loader2, UploadCloud, X } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { Button, Card, ErrorBanner, Field, Input, ProgressBar, Segmented, Select } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';
import { api, errorMessage } from '@/lib/api';
import { cn, fileExtension, formatBytes, formatDuration, safeFileName } from '@/lib/utils';
import { ACCEPTED_VIDEO_EXTENSIONS, type AspectRatio } from '@shared/types';
import { SUBTITLE_THEMES } from '@shared/subtitleThemes';

const LANGUAGES: [string, string][] = [
  ['auto', 'Auto-detect'],
  ['en', 'English'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['pl', 'Polish'],
  ['tr', 'Turkish'],
  ['ru', 'Russian'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['zh', 'Chinese'],
  ['hi', 'Hindi'],
  ['ar', 'Arabic'],
];

interface UrlPreview {
  supported: boolean;
  title: string | null;
  thumbnail: string | null;
  duration: number | null;
  channel: string | null;
  reason: string | null;
}

export default function Upload() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [tab, setTab] = useState<'device' | 'url'>('device');
  const [aspect, setAspect] = useState<AspectRatio>(profile?.default_aspect_ratio ?? '9:16');
  const [theme, setTheme] = useState(profile?.default_subtitle_theme ?? 'classic_white');
  const [language, setLanguage] = useState('auto');

  // Device upload state
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeUpload = useRef<{ upload: tus.Upload; projectId: string } | null>(null);

  // URL import state
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<UrlPreview | null>(null);
  const [checking, setChecking] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [rights, setRights] = useState(false);
  const [importing, setImporting] = useState(false);

  const options = useMemo(() => ({ aspect_ratio: aspect, subtitle_theme: theme, language }), [aspect, theme, language]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const u = URL.createObjectURL(file);
    setPreviewUrl(u);
    setPreviewFailed(false);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  // Warn before leaving mid-upload.
  useEffect(() => {
    if (!uploading) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [uploading]);

  function pickFile(f: File | undefined | null) {
    setFileError(null);
    setUploadError(null);
    if (!f) return;
    const ext = fileExtension(f.name);
    const looksVideo = f.type.startsWith('video/') || (ACCEPTED_VIDEO_EXTENSIONS as readonly string[]).includes(ext);
    if (!looksVideo) {
      setFileError(
        `"${f.name}" doesn't look like a video file. Supported types: ${ACCEPTED_VIDEO_EXTENSIONS.join(', ').toUpperCase()}.`,
      );
      return;
    }
    if (f.size === 0) {
      setFileError('That file is empty.');
      return;
    }
    setFile(f);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    pickFile(e.dataTransfer.files?.[0]);
  }

  async function startUpload() {
    if (!file || !user) return;
    setUploading(true);
    setUploadError(null);
    setProgress(0);

    const title = file.name.replace(/\.[^.]+$/, '').slice(0, 200) || 'Untitled project';
    const { data: project, error } = await supabase
      .from('projects')
      .insert({ user_id: user.id, title })
      .select('id')
      .single();
    if (error || !project) {
      setUploading(false);
      setUploadError(error?.message ?? 'Could not create the project.');
      return;
    }

    const projectId = project.id as string;
    const objectName = `${user.id}/${projectId}/${safeFileName(file.name)}`;

    const cleanup = async () => {
      activeUpload.current = null;
      try {
        await api(`/api/projects/${projectId}`, { method: 'DELETE' });
      } catch {
        await supabase.from('projects').delete().eq('id', projectId);
      }
    };

    const upload = new tus.Upload(file, {
      endpoint: `${env.supabaseUrl}/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: { apikey: env.supabaseAnonKey, 'x-upsert': 'true' },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: 6 * 1024 * 1024, // Supabase requires exactly 6MB chunks
      metadata: {
        bucketName: 'originals',
        objectName,
        contentType: file.type || 'application/octet-stream',
        cacheControl: '3600',
      },
      onBeforeRequest: async (req) => {
        // Fresh token on every request so very long uploads survive token expiry.
        const { data } = await supabase.auth.getSession();
        req.setHeader('Authorization', `Bearer ${data.session?.access_token ?? ''}`);
      },
      onProgress: (sent, total) => setProgress(Math.round((sent / total) * 100)),
      onError: async (err) => {
        setUploading(false);
        setUploadError(`Upload failed: ${err.message}`);
        await cleanup();
      },
      onSuccess: async () => {
        try {
          await api(`/api/projects/${projectId}/start`, {
            body: {
              storage_path: objectName,
              original_name: file.name,
              size_bytes: file.size,
              options,
            },
          });
          activeUpload.current = null;
          toast.success('Upload complete. Processing has started.');
          navigate(`/projects/${projectId}`);
        } catch (e) {
          setUploading(false);
          setUploadError(errorMessage(e));
          await cleanup();
        }
      },
    });
    activeUpload.current = { upload, projectId };
    upload.start();
  }

  async function cancelUpload() {
    const cur = activeUpload.current;
    if (!cur) return;
    try {
      await cur.upload.abort(true);
    } catch {
      /* ignore */
    }
    activeUpload.current = null;
    try {
      await api(`/api/projects/${cur.projectId}`, { method: 'DELETE' });
    } catch {
      await supabase.from('projects').delete().eq('id', cur.projectId);
    }
    setUploading(false);
    setProgress(0);
    toast.info('Upload cancelled.');
  }

  function validUrl(v: string): URL | null {
    try {
      const u = new URL(v.trim());
      return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
    } catch {
      return null;
    }
  }

  async function checkUrl() {
    setUrlError(null);
    setPreview(null);
    if (!validUrl(url)) {
      setUrlError('Enter a full video link starting with http:// or https://');
      return;
    }
    setChecking(true);
    try {
      const p = await api<UrlPreview>('/api/import/preview', { body: { url: url.trim() } });
      setPreview(p);
      if (!p.supported) setUrlError(p.reason ?? 'This link cannot be processed.');
    } catch (e) {
      setUrlError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  }

  async function startImport() {
    setImporting(true);
    setUrlError(null);
    try {
      const r = await api<{ projectId: string }>('/api/import/start', {
        body: { url: url.trim(), title: preview?.title ?? null, options },
      });
      toast.success('Import started.');
      navigate(`/projects/${r.projectId}`);
    } catch (e) {
      setUrlError(errorMessage(e));
      setImporting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight">Add a video</h1>
        <p className="mt-1 text-muted">Upload a file or import a link. The AI will analyse the whole video and find the best clips.</p>
      </div>

      <Segmented<'device' | 'url'>
        value={tab}
        onChange={(v) => !uploading && setTab(v)}
        options={[
          { value: 'device', label: <span className="inline-flex items-center gap-1.5"><UploadCloud className="h-3.5 w-3.5" /> From device</span> },
          { value: 'url', label: <span className="inline-flex items-center gap-1.5"><Link2 className="h-3.5 w-3.5" /> From URL</span> },
        ]}
      />

      <Card className="space-y-5 p-5 sm:p-6">
        {tab === 'device' ? (
          <>
            {!file ? (
              <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={cn(
                  'flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-14 text-center transition',
                  dragging ? 'border-accent bg-accent/10' : 'border-line hover:border-muted/60',
                )}
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/15 text-accent">
                  <UploadCloud className="h-7 w-7" />
                </div>
                <p className="font-display text-lg font-bold">Drag and drop your video here</p>
                <p className="text-sm text-muted">MP4, MOV, MKV, AVI, WEBM, FLV, WMV, MPEG, M4V, 3GP, TS, MTS, M2TS, OGV, VOB</p>
                <Button onClick={() => inputRef.current?.click()}>Browse files</Button>
                <input
                  ref={inputRef}
                  type="file"
                  accept="video/*,.mkv,.avi,.flv,.wmv,.mpeg,.mpg,.m4v,.3gp,.ts,.mts,.m2ts,.ogv,.vob"
                  className="hidden"
                  onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }}
                />
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start gap-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-elevated text-accent">
                    <FileVideo className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{file.name}</p>
                    <p className="text-sm text-muted">
                      {formatBytes(file.size)} · {fileExtension(file.name).toUpperCase() || 'video'}
                    </p>
                  </div>
                  {!uploading && (
                    <button onClick={() => setFile(null)} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-ink" aria-label="Remove file">
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {previewUrl && !previewFailed ? (
                  <video
                    src={previewUrl}
                    controls
                    preload="metadata"
                    onError={() => setPreviewFailed(true)}
                    className="max-h-80 w-full rounded-xl bg-black"
                  />
                ) : (
                  <p className="rounded-xl bg-elevated px-4 py-3 text-xs text-muted">
                    Your browser can't preview this format, but it can still be processed. We inspect the real codec on the server and convert it automatically.
                  </p>
                )}
              </div>
            )}

            <ErrorBanner message={fileError ?? uploadError} />

            {uploading && (
              <div className="space-y-2">
                <ProgressBar value={progress} />
                <div className="flex items-center justify-between text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5"><Loader2 className="h-3 w-3 animate-spin" /> Uploading… {progress}%</span>
                  <button onClick={cancelUpload} className="font-medium text-danger hover:underline">Cancel</button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <Field label="Video URL" htmlFor="url" hint="YouTube and other sources supported by the server's importer. Some platforms block automated downloads.">
              <div className="flex gap-2">
                <Input
                  id="url"
                  type="url"
                  inputMode="url"
                  placeholder="https://www.youtube.com/watch?v=…"
                  value={url}
                  onChange={(e) => { setUrl(e.target.value); setPreview(null); setUrlError(null); }}
                  onKeyDown={(e) => e.key === 'Enter' && void checkUrl()}
                />
                <Button onClick={checkUrl} loading={checking} variant="secondary" className="h-11">Check link</Button>
              </div>
            </Field>

            {preview?.supported && (
              <div className="flex gap-4 rounded-xl border border-line bg-bg/50 p-3">
                {preview.thumbnail && <img src={preview.thumbnail} alt="" className="h-20 w-36 shrink-0 rounded-lg object-cover" referrerPolicy="no-referrer" />}
                <div className="min-w-0">
                  <p className="line-clamp-2 font-semibold">{preview.title ?? 'Untitled video'}</p>
                  <p className="mt-1 text-xs text-muted">
                    {[preview.channel, preview.duration ? formatDuration(preview.duration) : null].filter(Boolean).join(' · ')}
                  </p>
                </div>
              </div>
            )}

            {urlError && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {urlError}
              </div>
            )}

            {preview?.supported && (
              <label className="flex items-start gap-2.5 text-sm text-muted">
                <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(124,108,255)]" />
                I own this video or have permission to download and edit it.
              </label>
            )}
          </div>
        )}
      </Card>

      <Card className="space-y-4 p-5 sm:p-6">
        <h2 className="font-display text-lg font-bold">Clip settings</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Format" htmlFor="aspect">
            <Select id="aspect" value={aspect} onChange={(e) => setAspect(e.target.value as AspectRatio)} disabled={uploading}>
              <option value="9:16">9:16 Vertical</option>
              <option value="1:1">1:1 Square</option>
              <option value="16:9">16:9 Landscape</option>
            </Select>
          </Field>
          <Field label="Subtitle style" htmlFor="theme">
            <Select id="theme" value={theme} onChange={(e) => setTheme(e.target.value)} disabled={uploading}>
              {SUBTITLE_THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="Spoken language" htmlFor="lang">
            <Select id="lang" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={uploading}>
              {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      <div className="flex justify-end">
        {tab === 'device' ? (
          <Button size="lg" onClick={startUpload} disabled={!file || uploading} loading={uploading}>
            Upload &amp; find clips
          </Button>
        ) : (
          <Button size="lg" onClick={startImport} disabled={!preview?.supported || !rights} loading={importing}>
            Import &amp; find clips
          </Button>
        )}
      </div>
    </div>
  );
}
