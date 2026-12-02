import type { AnalysisSummary } from '../../../shared/types.ts';

export interface ExistingClip {
  id: string;
  render_status: 'pending' | 'rendering' | 'ready' | 'failed';
}

/**
 * After a crash or a failed render, do not pay for the AI analysis again: if the last analysis finished and its
 * clips are all in the database, only the clips that are not rendered yet are rendered.
 */
export function resumePlan(summary: AnalysisSummary | null, clips: ExistingClip[]): { resume: boolean; toRender: string[] } {
  if (!summary || !summary.complete || clips.length === 0 || clips.length !== summary.selected) return { resume: false, toRender: [] };
  return { resume: true, toRender: clips.filter((c) => c.render_status !== 'ready').map((c) => c.id) };
}

/** Run `fn` over `items` with at most `limit` running at once. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

