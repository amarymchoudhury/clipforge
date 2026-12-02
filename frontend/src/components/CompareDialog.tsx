import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { Heart, Pause, Pencil, Play, RotateCcw } from 'lucide-react';
import { Badge, Button, Modal } from '@/components/ui';
import { useSignedUrl } from '@/lib/storage';
import { cn, formatDuration } from '@/lib/utils';
import type { GeneratedClip } from '@shared/types';

const ROWS: [string, (c: GeneratedClip) => number | undefined][] = [
  ['Overall', (c) => c.score_overall],
  ['Opening', (c) => c.score_breakdown?.opening],
  ['Entertainment', (c) => c.score_breakdown?.entertainment],
  ['Standalone', (c) => c.score_breakdown?.standalone],
  ['Pacing', (c) => c.score_breakdown?.pacing],
  ['Clarity', (c) => c.score_breakdown?.clarity],
  ['Visual', (c) => c.score_breakdown?.visual],
];

function Column({ clip, favourite, onToggleFavourite, setVideo }: { clip: GeneratedClip; favourite: boolean; onToggleFavourite: () => void; setVideo: (el: HTMLVideoElement | null) => void }) {
  const url = useSignedUrl('clips', clip.render_status === 'ready' ? clip.storage_path : null);
  const poster = useSignedUrl('clips', clip.thumbnail_path);
  return (
    <div className="min-w-0 space-y-3">
      <div className="mx-auto flex max-h-[55vh] w-full justify-center overflow-hidden rounded-xl bg-black" style={{ aspectRatio: clip.aspect_ratio === '9:16' ? '9 / 16' : clip.aspect_ratio === '1:1' ? '1 / 1' : '16 / 9' }}>
        {url ? (
          <video ref={setVideo} src={url} poster={poster ?? undefined} controls playsInline preload="metadata" className="h-full w-full object-contain" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-sm text-muted">Not ready</div>
        )}
      </div>
      <h3 className="line-clamp-2 text-sm font-bold leading-snug">{clip.title}</h3>
      {clip.hook_text && <p className="line-clamp-2 rounded-lg bg-accent/10 px-2.5 py-1.5 text-xs">Hook · {clip.hook_text}</p>}
      <div className="flex flex-wrap gap-1.5">
        <Badge>{formatDuration(clip.duration_seconds)}</Badge>
        <Badge tone="accent">{clip.category.replace('_', ' ')}</Badge>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onToggleFavourite}
          aria-pressed={favourite}
          aria-label={favourite ? 'Remove from favourites' : 'Add to favourites'}
          className={cn('inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-xl border border-line text-xs font-semibold hover:bg-elevated', favourite ? 'text-pink-400' : 'text-muted')}
        >
          <Heart className={cn('h-3.5 w-3.5', favourite && 'fill-current')} /> {favourite ? 'Favourite' : 'Favourite it'}
        </button>
        <Link to={`/clips/${clip.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line px-3 text-xs font-semibold hover:bg-elevated">
          <Pencil className="h-3.5 w-3.5" /> Edit
        </Link>
      </div>
    </div>
  );
}

/** Side-by-side comparison of 2-3 clips: play them together, see every score next to each other, favourite the winner. */
export function CompareDialog({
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
  const videos = useRef<Map<string, HTMLVideoElement>>(new Map());
  const all = () => [...videos.current.values()];

  return (
    <Modal open={open} onClose={onClose} title={`Compare ${clips.length} clips`} size="xl">
      <div className="space-y-5">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => all().forEach((v) => void v.play().catch(() => undefined))}>
            <Play className="h-3.5 w-3.5" /> Play all
          </Button>
          <Button size="sm" variant="outline" onClick={() => all().forEach((v) => v.pause())}>
            <Pause className="h-3.5 w-3.5" /> Pause all
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              all().forEach((v) => {
                v.currentTime = 0;
                void v.play().catch(() => undefined);
              })
            }
          >
            <RotateCcw className="h-3.5 w-3.5" /> Restart together
          </Button>
        </div>

        <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.max(1, clips.length)}, minmax(0, 1fr))` }}>
          {clips.map((c) => (
            <Column
              key={c.id}
              clip={c}
              favourite={favourites.has(c.id)}
              onToggleFavourite={() => onToggleFavourite(c.id, !favourites.has(c.id))}
              setVideo={(el) => {
                if (el) videos.current.set(c.id, el);
                else videos.current.delete(c.id);
              }}
            />
          ))}
        </div>

        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <caption className="sr-only">Scores of the compared clips; the highest value in each row is marked</caption>
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="px-3 py-2 font-medium">Score</th>
                {clips.map((c) => (
                  <th key={c.id} scope="col" className="max-w-[10rem] truncate px-3 py-2 font-medium">{c.title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.filter(([, get]) => clips.some((c) => typeof get(c) === 'number')).map(([label, get]) => {
                const values = clips.map((c) => get(c));
                const best = Math.max(...values.map((v) => (typeof v === 'number' ? v : -1)));
                return (
                  <tr key={label} className="border-b border-line last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium text-muted">{label}</th>
                    {values.map((v, i) => (
                      <td key={clips[i]!.id} className={cn('px-3 py-2 tabular-nums', typeof v === 'number' && v === best && clips.length > 1 && 'font-bold text-success')}>
                        {typeof v === 'number' ? Math.round(v) : '–'}
                        {typeof v === 'number' && v === best && clips.length > 1 ? ' ★' : ''}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
