import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ClipCard } from '@/components/ClipCard';
import { ExportDialog } from '@/components/ExportDialog';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { useDeleteClips, useFavouriteIds, useRenameClip, useToggleFavourite } from '@/lib/queries';
import { api, errorMessage } from '@/lib/api';
import type { GeneratedClip } from '@shared/types';

/** Grid of clip cards with favourite / rename / delete / export wired up. */
export function ClipGrid({
  clips,
  selected,
  onSelect,
  topIds,
  ranks,
}: {
  clips: GeneratedClip[];
  selected?: Set<string>;
  onSelect?: (id: string, value: boolean) => void;
  /** Clips to mark as "Top pick". */
  topIds?: Set<string>;
  /** Rank by score within the project (1 = best). */
  ranks?: Map<string, number>;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: favs = new Set<string>() } = useFavouriteIds();
  const toggleFav = useToggleFavourite();
  const del = useDeleteClips();
  const rename = useRenameClip();
  const [exportId, setExportId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GeneratedClip | null>(null);

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await del.mutateAsync([deleteTarget.id]);
      toast.success('Clip deleted.');
      setDeleteTarget(null);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {clips.map((clip) => (
          <ClipCard
            key={clip.id}
            clip={clip}
            favourite={favs.has(clip.id)}
            selected={selected?.has(clip.id)}
            onSelect={onSelect ? (v) => onSelect(clip.id, v) : undefined}
            onToggleFavourite={() =>
              toggleFav.mutate(
                { clipId: clip.id, favourite: !favs.has(clip.id) },
                { onError: (e) => toast.error(errorMessage(e)) },
              )
            }
            topPick={topIds?.has(clip.id)}
            rank={ranks?.get(clip.id)}
            onRetryRender={async () => {
              try {
                await api(`/api/clips/${clip.id}/render`, { method: 'POST', body: {} });
                void qc.invalidateQueries({ queryKey: ['clips'] });
                toast.info('Rendering again…');
              } catch (e) {
                toast.error(errorMessage(e));
              }
            }}
            onDelete={() => setDeleteTarget(clip)}
            onExport={() => setExportId(clip.id)}
            onRename={async (title) => {
              try {
                await rename.mutateAsync({ clipId: clip.id, title });
              } catch (e) {
                toast.error(errorMessage(e));
                throw e;
              }
            }}
          />
        ))}
      </div>

      <ExportDialog open={!!exportId} onClose={() => setExportId(null)} clipIds={exportId ? [exportId] : []} />

      <Modal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete clip?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="danger" onClick={confirmDelete} loading={del.isPending}>Delete clip</Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          "{deleteTarget?.title}" and its rendered video will be permanently removed. The original video is not affected.
        </p>
      </Modal>
    </>
  );
}
