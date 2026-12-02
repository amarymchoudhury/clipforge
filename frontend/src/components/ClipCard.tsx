import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Download, Heart, Loader2, Pencil, RotateCcw, Star, Trash2, X } from 'lucide-react';
import { Badge, Button, Input } from '@/components/ui';
import { useSignedUrl } from '@/lib/storage';
import { cn, formatDuration, scoreTone } from '@/lib/utils';
import { getTheme } from '@shared/subtitleThemes';
import type { GeneratedClip } from '@shared/types';

const CATEGORY_LABELS: Record<string, string> = {
  funny: 'Funny',
  educational: 'Educational',
  motivational: 'Motivational',
  podcast: 'Podcast',
  debate: 'Debate',
  storytelling: 'Storytelling',
  interesting_facts: 'Interesting facts',
  reactions: 'Reactions',
  other: 'Other',
};

type ScoreKey = 'opening' | 'entertainment' | 'clarity' | 'standalone' | 'pacing' | 'visual';
const SCORE_ROWS: [ScoreKey, string][] = [
  ['opening', 'Opening'],
  ['entertainment', 'Entertainment'],
  ['clarity', 'Clarity'],
  ['standalone', 'Standalone'],
  ['pacing', 'Pacing'],
];

interface Props {
  clip: GeneratedClip;
  favourite: boolean;
  selected?: boolean;
  onSelect?: (selected: boolean) => void;
  onToggleFavourite: () => void;
  onDelete: () => void;
  onExport: () => void;
  onRename?: (title: string) => Promise<void> | void;
  /** 1 = best clip of the list it is shown in. */
  rank?: number;
  /** One of the strongest clips of the project. */
  topPick?: boolean;
  onRetryRender?: () => void;
}

export function ClipCard({ clip, favourite, selected, onSelect, onToggleFavourite, onDelete, onExport, onRename, rank, topPick, onRetryRender }: Props) {
  const videoUrl = useSignedUrl('clips', clip.render_status === 'ready' ? clip.storage_path : null);
  const posterUrl = useSignedUrl('clips', clip.thumbnail_path);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(clip.title);
  const [saving, setSaving] = useState(false);

  const aspect = clip.aspect_ratio === '9:16' ? '9 / 16' : clip.aspect_ratio === '1:1' ? '1 / 1' : '16 / 9';
  const ready = clip.render_status === 'ready';
  const score = Math.round(clip.score_overall);

  async function saveTitle() {
    if (!onRename) return;
    setSaving(true);
    try {
      await onRename(draft);
      setRenaming(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <article
      id={`clip-${clip.id}`}
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border bg-surface shadow-card transition',
        selected ? 'border-accent shadow-glow' : 'border-line',
      )}
    >
      <div className="relative bg-black">
        <div
          className={cn('mx-auto w-full', clip.aspect_ratio === '9:16' && 'max-w-[260px]')}
          style={{ aspectRatio: aspect }}
        >
          {ready && videoUrl ? (
            <video
              src={videoUrl}
              poster={posterUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted">
              {clip.render_status === 'failed' ? (
                <>
                  <AlertTriangle className="h-5 w-5 text-danger" />
                  <span>Render failed</span>
                  {clip.render_error && <span className="line-clamp-3 text-xs">{clip.render_error}</span>}
                  {onRetryRender && (
                    <Button size="sm" variant="outline" onClick={onRetryRender}>
                      <RotateCcw className="h-3.5 w-3.5" /> Try again
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>{clip.render_status === 'rendering' ? 'Rendering…' : 'Waiting to render…'}</span>
                </>
              )}
            </div>
          )}
        </div>

        {onSelect && (
          <label className="absolute left-3 top-3 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-black/60 backdrop-blur">
            <input
              type="checkbox"
              checked={!!selected}
              onChange={(e) => onSelect(e.target.checked)}
              className="h-4 w-4 accent-[rgb(124,108,255)]"
              aria-label={`Select ${clip.title}`}
            />
          </label>
        )}
        <div className="absolute right-3 top-3 flex gap-1.5">
          {topPick && (
            <Badge tone="warning" className="bg-black/70 backdrop-blur">
              <Star className="h-3 w-3 fill-current" /> Top pick
            </Badge>
          )}
          {rank !== undefined && (
            <Badge className="bg-black/70 backdrop-blur" >
              #{rank}
            </Badge>
          )}
          <Badge tone={scoreTone(score) === 'success' ? 'success' : scoreTone(score) === 'warning' ? 'warning' : 'neutral'} className="bg-black/70 backdrop-blur">
            Score {score}
          </Badge>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        {renaming ? (
          <div className="flex gap-2">
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="h-9"
              maxLength={200}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveTitle();
                if (e.key === 'Escape') setRenaming(false);
              }}
              aria-label="Clip title"
            />
            <Button size="sm" onClick={saveTitle} loading={saving} aria-label="Save title">
              <Check className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRenaming(false)} aria-label="Cancel rename">
              <X className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <h3 className="line-clamp-2 font-display font-bold leading-snug">{clip.title}</h3>
            {onRename && (
              <button
                onClick={() => {
                  setDraft(clip.title);
                  setRenaming(true);
                }}
                className="shrink-0 rounded-lg p-1 text-muted hover:bg-elevated hover:text-ink"
                aria-label="Rename clip"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {clip.hook_text && (
          <p className="rounded-lg bg-accent/10 px-3 py-2 text-xs text-ink">
            <span className="font-semibold text-accent">Hook · </span>
            {clip.hook_text}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <Badge>{formatDuration(clip.duration_seconds)}</Badge>
          <Badge>{clip.aspect_ratio}</Badge>
          <Badge tone="accent">{CATEGORY_LABELS[clip.category] ?? 'Other'}</Badge>
          <span title="Position in the original video">
            {formatDuration(clip.start_seconds)}–{formatDuration(clip.end_seconds)}
          </span>
          <span>· {getTheme(clip.subtitle_theme).name}</span>
        </div>

        {clip.description && <p className="line-clamp-3 text-xs text-muted">{clip.description}</p>}

        <details className="text-xs text-muted">
          <summary className="cursor-pointer select-none hover:text-ink">Score breakdown, titles &amp; hashtags</summary>
          <div className="mt-2 space-y-1.5">
            {(typeof clip.score_breakdown?.visual === 'number' ? SCORE_ROWS : SCORE_ROWS.filter(([k]) => k !== 'visual')).map(([k, label]) => (
              <div key={k} className="flex items-center gap-2">
                <span className="w-24">{label}</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-elevated">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${clip.score_breakdown?.[k] ?? 0}%` }} />
                </div>
                <span className="w-7 text-right tabular-nums">{Math.round(clip.score_breakdown?.[k] ?? 0)}</span>
              </div>
            ))}
            {(clip.analysis?.reasons ?? []).length > 0 && (
              <div className="pt-2">
                <p className="mb-1 font-semibold text-ink">Why this clip</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {(clip.analysis?.reasons ?? []).map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
            {(clip.analysis?.visual?.tags ?? []).length > 0 && (
              <p className="pt-2">
                <span className="font-semibold text-ink">On screen · </span>
                {(clip.analysis?.visual?.tags ?? []).join(', ')}
              </p>
            )}
            {clip.title_suggestions.length > 0 && (
              <div className="pt-2">
                <p className="mb-1 font-semibold text-ink">Title ideas</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {clip.title_suggestions.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            )}
            {clip.hashtags.length > 0 && (
              <p className="pt-2 text-accent">{clip.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ')}</p>
            )}
          </div>
        </details>

        <div className="mt-auto flex items-center gap-2 pt-1">
          <Button size="sm" onClick={onExport} disabled={!ready} className="flex-1">
            <Download className="h-3.5 w-3.5" /> Download
          </Button>
          <Link
            to={`/clips/${clip.id}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line px-3 text-xs font-semibold hover:bg-elevated"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </Link>
          <button
            onClick={onToggleFavourite}
            className={cn('rounded-xl border border-line p-2 hover:bg-elevated', favourite ? 'text-pink-400' : 'text-muted')}
            aria-label={favourite ? 'Remove from favourites' : 'Add to favourites'}
            aria-pressed={favourite}
          >
            <Heart className={cn('h-4 w-4', favourite && 'fill-current')} />
          </button>
          <button onClick={onDelete} className="rounded-xl border border-line p-2 text-muted hover:bg-danger/10 hover:text-danger" aria-label="Delete clip">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </article>
  );
}
