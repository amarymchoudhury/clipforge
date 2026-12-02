import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download } from 'lucide-react';
import { Button, ErrorBanner, Field, Modal, ProgressBar, Segmented, Select, Toggle } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { downloadUrl } from '@/lib/utils';
import { useAuth } from '@/auth/AuthProvider';
import type { AspectRatio, ExportPlatform } from '@shared/types';

interface ExportStatus {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  error: string | null;
  file_name: string | null;
  download_url: string | null;
}

const PLATFORMS: { value: ExportPlatform; label: string; aspect: AspectRatio | 'keep'; note: string }[] = [
  { value: 'generic', label: 'Generic (keep clip format)', aspect: 'keep', note: 'H.264 + AAC MP4' },
  { value: 'tiktok', label: 'TikTok', aspect: '9:16', note: '9:16, 1080p, 30 fps cap, AAC 128k' },
  { value: 'instagram_reels', label: 'Instagram Reels', aspect: '9:16', note: '9:16, 1080p, 30 fps cap, AAC 128k' },
  { value: 'facebook_reels', label: 'Facebook Reels', aspect: '9:16', note: '9:16, 1080p, 30 fps cap, AAC 128k' },
  { value: 'youtube_shorts', label: 'YouTube Shorts', aspect: '9:16', note: '9:16, 1080p, up to 60 s, AAC 192k' },
];

export function ExportDialog({ open, onClose, clipIds }: { open: boolean; onClose: () => void; clipIds: string[] }) {
  const { profile } = useAuth();
  const prefs = profile?.export_preferences ?? {};
  const [platform, setPlatform] = useState<ExportPlatform>(prefs.platform ?? 'generic');
  const [aspect, setAspect] = useState<AspectRatio | 'keep'>('keep');
  const [resolution, setResolution] = useState<720 | 1080>(prefs.resolution === 720 ? 720 : 1080);
  const [burn, setBurn] = useState(prefs.burn_subtitles ?? true);
  const [srt, setSrt] = useState(prefs.include_srt ?? false);
  const [exportId, setExportId] = useState<string | null>(null);
  const [status, setStatus] = useState<ExportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const downloaded = useRef<string | null>(null);

  // Reset when reopened.
  useEffect(() => {
    if (open) {
      setExportId(null);
      setStatus(null);
      setError(null);
      downloaded.current = null;
    }
  }, [open]);

  // Poll export progress.
  useEffect(() => {
    if (!exportId || !open) return;
    let stop = false;
    const tick = async () => {
      try {
        const s = await api<ExportStatus>(`/api/exports/${exportId}`);
        if (stop) return;
        setStatus(s);
        if (s.status === 'completed' && s.download_url && downloaded.current !== s.id) {
          downloaded.current = s.id;
          downloadUrl(s.download_url, s.file_name ?? undefined);
        }
        if (s.status === 'queued' || s.status === 'running') window.setTimeout(tick, 1500);
      } catch (e) {
        if (!stop) setError(errorMessage(e));
      }
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [exportId, open]);

  function choosePlatform(p: ExportPlatform) {
    setPlatform(p);
    const preset = PLATFORMS.find((x) => x.value === p)!;
    setAspect(preset.aspect);
    if (p !== 'generic') setResolution(1080);
  }

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const res = await api<{ exportId: string }>('/api/exports', {
        body: {
          clip_ids: clipIds,
          options: {
            platform,
            aspect_ratio: aspect === 'keep' ? null : aspect,
            resolution,
            burn_subtitles: burn,
            include_srt: srt,
          },
        },
      });
      setExportId(res.exportId);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  }

  const running = !!exportId && (!status || status.status === 'queued' || status.status === 'running');
  const done = status?.status === 'completed';
  const failed = status?.status === 'failed';
  const multi = clipIds.length > 1;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={multi ? `Export ${clipIds.length} clips` : 'Export clip'}
      footer={
        done ? (
          <>
            <Button variant="ghost" onClick={onClose}>Close</Button>
            {status?.download_url && (
              <Button onClick={() => downloadUrl(status.download_url!, status.file_name ?? undefined)}>
                <Download className="h-4 w-4" /> Download again
              </Button>
            )}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>{running ? 'Hide' : 'Cancel'}</Button>
            <Button onClick={start} loading={starting} disabled={running || starting || clipIds.length === 0}>
              <Download className="h-4 w-4" /> Export
            </Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        <Field label="Platform preset" hint={PLATFORMS.find((p) => p.value === platform)?.note}>
          <Select value={platform} onChange={(e) => choosePlatform(e.target.value as ExportPlatform)} disabled={running || done}>
            {PLATFORMS.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </Select>
        </Field>

        <Field label="Aspect ratio">
          <Segmented<AspectRatio | 'keep'>
            value={aspect}
            onChange={setAspect}
            options={[
              { value: 'keep', label: 'Keep' },
              { value: '9:16', label: '9:16' },
              { value: '1:1', label: '1:1' },
              { value: '16:9', label: '16:9' },
            ]}
          />
        </Field>

        <Field label="Resolution (short side)">
          <Segmented<'720' | '1080'>
            value={String(resolution) as '720' | '1080'}
            onChange={(v) => setResolution(v === '720' ? 720 : 1080)}
            options={[
              { value: '720', label: '720p' },
              { value: '1080', label: '1080p' },
            ]}
          />
        </Field>

        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Burn subtitles into video</p>
            <p className="text-xs text-muted">Turn off for a clean video without captions.</p>
          </div>
          <Toggle checked={burn} onChange={setBurn} label="Burn subtitles" disabled={running || done} />
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Include SRT subtitle file</p>
            <p className="text-xs text-muted">{multi ? 'Added to the ZIP next to each video.' : 'Delivered in a ZIP with the video.'}</p>
          </div>
          <Toggle checked={srt} onChange={setSrt} label="Include SRT" disabled={running || done} />
        </div>

        {running && (
          <div className="space-y-2">
            <ProgressBar value={status?.progress ?? 2} />
            <p className="text-xs text-muted">Encoding… {status?.progress ?? 0}%. Your download starts automatically.</p>
          </div>
        )}
        {done && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Export ready{status?.file_name ? `: ${status.file_name}` : ''}
          </p>
        )}
        <ErrorBanner message={error ?? (failed ? status?.error ?? 'Export failed' : null)} />
      </div>
    </Modal>
  );
}
