import { cn, formatDuration } from '@/lib/utils';
import type { GeneratedClip } from '@shared/types';

/** Shows where in the source video each clip comes from, so it is obvious the picks are spread out. Click a marker to jump to its card. */
export function ClipTimeline({ clips, duration, favourites }: { clips: GeneratedClip[]; duration: number; favourites: Set<string> }) {
  if (!duration || clips.length === 0) return null;
  const jump = (id: string) => {
    const el = document.getElementById(`clip-${id}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>Where the clips come from</span>
        <span>{formatDuration(duration)} source</span>
      </div>
      <div className="relative h-8 overflow-hidden rounded-lg bg-elevated" role="group" aria-label="Clip positions in the source video">
        {clips.map((c) => {
          const left = Math.min(99.4, (c.start_seconds / duration) * 100);
          const width = Math.max(0.7, (c.duration_seconds / duration) * 100);
          const score = Math.round(c.score_overall);
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => jump(c.id)}
              title={`${c.title} · score ${score} · ${formatDuration(c.start_seconds)}`}
              aria-label={`${c.title}, score ${score}, at ${formatDuration(c.start_seconds)}`}
              className={cn(
                'absolute top-1 h-6 rounded-sm border border-black/30 transition hover:scale-y-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                score >= 80 ? 'bg-success' : score >= 60 ? 'bg-warning' : 'bg-muted',
                favourites.has(c.id) && 'ring-2 ring-pink-400',
              )}
              style={{ left: `${left}%`, width: `${width}%` }}
            />
          );
        })}
      </div>
    </div>
  );
}
