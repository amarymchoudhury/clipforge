import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Heart } from 'lucide-react';
import { Badge, Button, Modal } from '@/components/ui';
import { useSignedUrl } from '@/lib/storage';
import { cn, formatDuration, scoreTone } from '@/lib/utils';
import type { GeneratedClip } from '@shared/types';

/**
 * Quick review: one clip at a time, large. Left/right arrows move between clips, F toggles favourite.
 * Meant for going through a long list fast and keeping only the best.
 */
export function ReviewMode({
  open,
  onClose,
  clips,
  favourites,
  onToggleFavourite,
}: {
  open: boolean;
  onClose: () => void;
  clips: GeneratedClip[];
  favourites: Set<string>;
  onToggleFavourite: (clipId: string, favourite: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const count = clips.length;
  const clip = clips[Math.min(index, Math.max(0, count - 1))];
  const url = useSignedUrl('clips', clip && clip.render_status === 'ready' ? clip.storage_path : null);
  const poster = useSignedUrl('clips', clip?.thumbnail_path);

  useEffect(() => {
    if (open) setIndex(0);
  }, [open]);

  const go = (d: number) => setIndex((i) => Math.min(count - 1, Math.max(0, i + d)));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if ((e.key === 'f' || e.key === 'F') && clip) onToggleFavourite(clip.id, !favourites.has(clip.id));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, clip?.id, favourites, count]);

  if (!clip) return null;
  const fav = favourites.has(clip.id);
  const score = Math.round(clip.score_overall);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Review clips (${index + 1} of ${count})`}
      size="lg"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={() => go(-1)} disabled={index === 0}>
            <ChevronLeft className="h-4 w-4" /> Previous
          </Button>
          <Button variant="outline" size="sm" onClick={() => go(1)} disabled={index >= count - 1}>
            Next <ChevronRight className="h-4 w-4" />
          </Button>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[minmax(0,320px)_1fr]">
        <div className="mx-auto w-full max-w-[320px] overflow-hidden rounded-xl bg-black" style={{ aspectRatio: clip.aspect_ratio === '9:16' ? '9 / 16' : clip.aspect_ratio === '1:1' ? '1 / 1' : '16 / 9' }}>
          {url ? (
            <video key={clip.id} src={url} poster={poster ?? undefined} controls autoPlay playsInline className="h-full w-full object-contain" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-sm text-muted">Not ready</div>
          )}
        </div>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={scoreTone(score)}>Score {score}</Badge>
            <Badge>{formatDuration(clip.duration_seconds)}</Badge>
            <Badge tone="accent">{clip.category.replace('_', ' ')}</Badge>
          </div>
          <h3 className="font-display text-xl font-bold leading-snug">{clip.title}</h3>
          {clip.hook_text && <p className="rounded-lg bg-accent/10 px-3 py-2 text-sm">Hook · {clip.hook_text}</p>}
          {clip.description && <p className="text-sm text-muted">{clip.description}</p>}
          {(clip.analysis?.reasons ?? []).length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-sm text-muted">
              {(clip.analysis?.reasons ?? []).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => onToggleFavourite(clip.id, !fav)}
            aria-pressed={fav}
            className={cn('inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition', fav ? 'border-pink-400 text-pink-400' : 'border-line text-muted hover:bg-elevated hover:text-ink')}
          >
            <Heart className={cn('h-4 w-4', fav && 'fill-current')} /> {fav ? 'Favourited' : 'Favourite'} <kbd className="rounded bg-elevated px-1.5 text-xs">F</kbd>
          </button>
          <p className="text-xs text-muted">Use the ← → arrow keys to move between clips.</p>
        </div>
      </div>
    </Modal>
  );
}
