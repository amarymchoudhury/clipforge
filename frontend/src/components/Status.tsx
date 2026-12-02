import { Badge, ProgressBar } from '@/components/ui';
import { PROJECT_STATUS_LABELS, PROJECT_STATUS_ORDER, type ProjectStatus } from '@shared/types';
import { CheckCircle2, Circle, Loader2, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export function statusTone(s: ProjectStatus): 'neutral' | 'accent' | 'success' | 'danger' {
  if (s === 'completed') return 'success';
  if (s === 'failed') return 'danger';
  if (s === 'uploaded') return 'neutral';
  return 'accent';
}

export function StatusBadge({ status }: { status: ProjectStatus }) {
  const active = status !== 'completed' && status !== 'failed' && status !== 'uploaded';
  return (
    <Badge tone={statusTone(status)}>
      {active && <Loader2 className="h-3 w-3 animate-spin" />}
      {PROJECT_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Step-by-step pipeline progress used on the project page. */
export function ProcessingStepper({ status, progress, detail }: { status: ProjectStatus; progress: number; detail?: string | null }) {
  const failed = status === 'failed';
  const currentIdx = failed ? -1 : PROJECT_STATUS_ORDER.indexOf(status);
  return (
    <div className="space-y-4">
      <ProgressBar value={status === 'completed' ? 100 : progress} tone={failed ? 'danger' : status === 'completed' ? 'success' : 'accent'} />
      {detail && !failed && status !== 'completed' && <p className="text-sm text-muted" aria-live="polite">{detail}</p>}
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {PROJECT_STATUS_ORDER.map((s, i) => {
          const done = !failed && (i < currentIdx || status === 'completed');
          const current = !failed && i === currentIdx && status !== 'completed';
          return (
            <li
              key={s}
              className={cn(
                'flex items-center gap-2 rounded-xl border px-3 py-2 text-sm',
                done && 'border-success/30 text-ink',
                current && 'border-accent/50 bg-accent/10 text-ink',
                !done && !current && 'border-line text-muted',
              )}
            >
              {done ? (
                <CheckCircle2 className="h-4 w-4 text-success" />
              ) : current ? (
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
              ) : failed && i === 0 ? (
                <XCircle className="h-4 w-4 text-danger" />
              ) : (
                <Circle className="h-4 w-4" />
              )}
              {PROJECT_STATUS_LABELS[s]}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
