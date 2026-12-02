import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Clock, Columns2, Download, Pencil, PlayCircle, RefreshCw, Trash2 } from 'lucide-react';
import { Button, Card, EmptyState, ErrorBanner, Input, Modal, Select, Skeleton } from '@/components/ui';
import { ProcessingStepper, StatusBadge } from '@/components/Status';
import { ClipGrid } from '@/components/ClipGrid';
import { ClipTimeline } from '@/components/ClipTimeline';
import { CompareDialog } from '@/components/CompareDialog';
import { ReviewMode } from '@/components/ReviewMode';
import { ExportDialog } from '@/components/ExportDialog';
import { useToast } from '@/components/Toast';
import { ACTIVE_STATUSES, useClips, useFavouriteIds, useJobs, useOriginalVideo, useProject, useToggleFavourite } from '@/lib/queries';
import { supabase } from '@/lib/supabase';
import { api, errorMessage } from '@/lib/api';
import { formatBytes, formatDate, formatDuration, timeAgo } from '@/lib/utils';
import { PROJECT_STATUS_LABELS } from '@shared/types';

export default function Project() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const project = useProject(projectId);
  const video = useOriginalVideo(projectId);
  const processing = !!project.data && ACTIVE_STATUSES.includes(project.data.status);
  const jobs = useJobs(projectId, processing);
  const clips = useClips({ projectId, refetchMs: processing || project.data?.status === 'completed' ? 5000 : false });

  const [renameOpen, setRenameOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Review tools: sort, filter, pick clips, compare them side by side, step through them quickly.
  const favs = useFavouriteIds();
  const toggleFav = useToggleFavourite();
  const [sort, setSort] = useState<'score' | 'time' | 'duration'>('score');
  const [filter, setFilter] = useState<'all' | 'top' | 'favourites'>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [compareOpen, setCompareOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const favSet = favs.data ?? new Set<string>();

  const { ranks, topIds } = useMemo(() => {
    const byScore = [...(clips.data ?? [])].sort((a, b) => b.score_overall - a.score_overall);
    const r = new Map<string, number>();
    byScore.forEach((c, i) => r.set(c.id, i + 1));
    // The strongest ~15% (at least 3) are flagged as top picks.
    const n = Math.max(3, Math.ceil(byScore.length * 0.15));
    return { ranks: r, topIds: new Set(byScore.slice(0, n).filter((c) => c.score_overall >= 60).map((c) => c.id)) };
  }, [clips.data]);

  const visible = useMemo(() => {
    let rows = [...(clips.data ?? [])];
    if (filter === 'top') rows = rows.filter((c) => topIds.has(c.id));
    if (filter === 'favourites') rows = rows.filter((c) => favSet.has(c.id));
    if (sort === 'score') rows.sort((a, b) => b.score_overall - a.score_overall);
    if (sort === 'time') rows.sort((a, b) => a.start_seconds - b.start_seconds);
    if (sort === 'duration') rows.sort((a, b) => b.duration_seconds - a.duration_seconds);
    return rows;
    // favSet is derived from favs.data
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips.data, sort, filter, topIds, favs.data]);

  const select = useCallback((id: string, value: boolean) => {
    setSelected((s) => {
      const next = new Set(s);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const readyIds = (clips.data ?? []).filter((c) => c.render_status === 'ready').map((c) => c.id);
  const selectedReady = [...selected].filter((id) => readyIds.includes(id));
  const compareClips = (clips.data ?? []).filter((c) => selectedReady.includes(c.id)).sort((a, b) => b.score_overall - a.score_overall).slice(0, 3);
  const reviewClips = visible.filter((c) => c.render_status === 'ready');
  const setFavourite = (clipId: string, favourite: boolean) => toggleFav.mutate({ clipId, favourite }, { onError: (e) => toast.error(errorMessage(e)) });

  if (project.isLoading) return <Skeleton className="h-64" />;
  if (!project.data) {
    return (
      <EmptyState
        icon={<Clock className="h-6 w-6" />}
        title="Project not found"
        description="It may have been deleted."
        action={<Button onClick={() => navigate('/dashboard')}>Back to dashboard</Button>}
      />
    );
  }
  const p = project.data;
  const v = video.data;

  async function saveRename() {
    const t = title.trim();
    if (!t) return;
    setBusy(true);
    const { error } = await supabase.from('projects').update({ title: t.slice(0, 200) }).eq('id', p.id);
    setBusy(false);
    if (error) return toast.error(error.message);
    void qc.invalidateQueries({ queryKey: ['project', p.id] });
    void qc.invalidateQueries({ queryKey: ['projects'] });
    setRenameOpen(false);
  }

  async function doDelete() {
    setBusy(true);
    try {
      await api(`/api/projects/${p.id}`, { method: 'DELETE' });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['clips'] });
      void qc.invalidateQueries({ queryKey: ['counts'] });
      toast.success('Project deleted.');
      navigate('/dashboard');
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  }

  async function retry() {
    setBusy(true);
    try {
      await api(`/api/projects/${p.id}/retry`, { method: 'POST', body: {} });
      void qc.invalidateQueries({ queryKey: ['project', p.id] });
      void qc.invalidateQueries({ queryKey: ['jobs', p.id] });
      toast.info('Processing restarted.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Dashboard
      </Link>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="truncate font-display text-3xl font-extrabold tracking-tight">{p.title}</h1>
            <StatusBadge status={p.status} />
          </div>
          <p className="mt-1 text-sm text-muted">
            Created {formatDate(p.created_at)}
            {v?.duration_seconds ? ` · ${formatDuration(v.duration_seconds)} source` : ''}
            {v?.size_bytes ? ` · ${formatBytes(v.size_bytes)}` : ''}
            {v?.width && v?.height ? ` · ${v.width}×${v.height}` : ''}
            {v?.video_codec ? ` · ${v.video_codec.toUpperCase()}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => { setTitle(p.title); setRenameOpen(true); }}>
            <Pencil className="h-3.5 w-3.5" /> Rename
          </Button>
          <Button variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </Button>
        </div>
      </div>

      {p.status !== 'completed' && (
        <Card className="space-y-5 p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold">
              {p.status === 'failed' ? 'Processing failed' : 'Processing'}
            </h2>
            <span className="text-sm text-muted">{p.status === 'failed' ? '' : `${p.progress}%`}</span>
          </div>
          <ProcessingStepper status={p.status} progress={p.progress} detail={p.progress_detail} />
          {p.status === 'failed' && (
            <>
              <ErrorBanner message={p.error_message ?? 'Something went wrong while processing this video.'} />
              <Button onClick={retry} loading={busy}><RefreshCw className="h-4 w-4" /> Retry processing</Button>
            </>
          )}
          {processing && <p className="text-sm text-muted">This runs in the background. You can leave this page and we'll notify you when your clips are ready.</p>}
        </Card>
      )}

      {p.status === 'completed' && p.analysis_summary && (
        <Card className="space-y-2 p-4 text-sm">
          <p className="text-muted">
            Looked at {Math.round(p.analysis_summary.coverage * 100)}% of the video
            {p.analysis_summary.visual_scan ? ', including the frames' : ' (transcript only)'}. {p.analysis_summary.candidates} moments considered, {p.analysis_summary.selected} kept.
            {p.analysis_summary.ai_review ? ' Each kept clip was re-read and re-scored in full.' : ''}
          </p>
          {p.analysis_summary.warnings.map((w) => (
            <p key={w} className="text-warning">{w}</p>
          ))}
        </Card>
      )}

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold">
            Clips {clips.data ? <span className="text-muted">({visible.length}{visible.length !== clips.data.length ? ` of ${clips.data.length}` : ''})</span> : null}
          </h2>
          {(clips.data ?? []).length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort clips" className="w-auto">
                <option value="score">Best first</option>
                <option value="time">Order in the video</option>
                <option value="duration">Longest first</option>
              </Select>
              <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Filter clips" className="w-auto">
                <option value="all">All clips</option>
                <option value="top">Top picks</option>
                <option value="favourites">Favourites</option>
              </Select>
              <Button size="sm" variant="outline" onClick={() => setReviewOpen(true)} disabled={reviewClips.length === 0}>
                <PlayCircle className="h-3.5 w-3.5" /> Review one by one
              </Button>
            </div>
          )}
        </div>

        {(clips.data ?? []).length > 1 && v?.duration_seconds ? (
          <ClipTimeline clips={clips.data ?? []} duration={Number(v.duration_seconds)} favourites={favSet} />
        ) : null}

        {selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/70 px-4 py-3 text-sm">
            <span className="font-medium">{selected.size} selected</span>
            <Button size="sm" variant="outline" onClick={() => setCompareOpen(true)} disabled={compareClips.length < 2}>
              <Columns2 className="h-3.5 w-3.5" /> Compare{compareClips.length >= 2 ? ` (${compareClips.length})` : ''}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setExportOpen(true)} disabled={selectedReady.length === 0}>
              <Download className="h-3.5 w-3.5" /> Download selected
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            {compareClips.length < 2 && <span className="text-xs text-muted">Select at least two finished clips to compare them (up to 3 are shown).</span>}
          </div>
        )}

        {clips.isLoading ? (
          <Skeleton className="h-64" />
        ) : (clips.data ?? []).length === 0 ? (
          <EmptyState
            icon={<Clock className="h-6 w-6" />}
            title={p.status === 'completed' ? 'No clips found' : 'Clips will appear here'}
            description={
              p.status === 'completed'
                ? 'The AI did not find any moments strong enough to clip in this video.'
                : 'They show up when the video has been processed.'
            }
          />
        ) : visible.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line px-6 py-10 text-center text-sm text-muted">
            {filter === 'favourites' ? 'You have not marked any clips from this project as favourites yet.' : 'No clips match this filter.'}
          </p>
        ) : (
          <ClipGrid clips={visible} selected={selected} onSelect={select} topIds={topIds} ranks={ranks} />
        )}
      </section>

      <CompareDialog open={compareOpen && compareClips.length >= 2} onClose={() => setCompareOpen(false)} clips={compareClips} favourites={favSet} onToggleFavourite={setFavourite} />
      <ReviewMode open={reviewOpen} onClose={() => setReviewOpen(false)} clips={reviewClips} favourites={favSet} onToggleFavourite={setFavourite} />
      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} clipIds={selectedReady} />

      {(jobs.data?.length ?? 0) > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold">Processing history</h2>
          <Card className="divide-y divide-line">
            {jobs.data!.map((j) => (
              <div key={j.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <span className="font-medium capitalize">{j.status}</span>
                <span className="text-muted">
                  {PROJECT_STATUS_LABELS[j.stage]} · attempt {Math.max(1, j.attempts)}/{j.max_attempts} · {timeAgo(j.created_at)}
                </span>
                {j.error && <span className="w-full truncate text-xs text-danger" title={j.error}>{j.error}</span>}
              </div>
            ))}
          </Card>
        </section>
      )}

      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Rename project"
        footer={<><Button variant="ghost" onClick={() => setRenameOpen(false)}>Cancel</Button><Button onClick={saveRename} loading={busy}>Save</Button></>}
      >
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus onKeyDown={(e) => e.key === 'Enter' && void saveRename()} aria-label="Project name" />
      </Modal>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete project?"
        footer={<><Button variant="ghost" onClick={() => setDeleteOpen(false)}>Cancel</Button><Button variant="danger" onClick={doDelete} loading={busy}>Delete project</Button></>}
      >
        <p className="text-sm text-muted">This permanently deletes the project, its original video, transcript and all generated clips.</p>
      </Modal>
    </div>
  );
}
