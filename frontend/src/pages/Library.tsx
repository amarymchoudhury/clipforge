import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, FolderOpen, Search, Trash2 } from 'lucide-react';
import { Button, EmptyState, ErrorBanner, Input, Modal, Select, Skeleton } from '@/components/ui';
import { ClipGrid } from '@/components/ClipGrid';
import { ExportDialog } from '@/components/ExportDialog';
import { useToast } from '@/components/Toast';
import { useClips, useDeleteClips, useFavouriteIds, useProjects } from '@/lib/queries';
import { errorMessage } from '@/lib/api';

type Sort = 'score' | 'duration' | 'date';
type Filter = 'all' | 'favourites' | 'selected';

export default function Library() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const clips = useClips({ refetchMs: 8000 });
  const projects = useProjects();
  const favs = useFavouriteIds();
  const del = useDeleteClips();

  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('score');
  const [filter, setFilter] = useState<Filter>((params.get('filter') as Filter) || 'all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [exportOpen, setExportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let rows = clips.data ?? [];
    if (projectFilter !== 'all') rows = rows.filter((c) => c.project_id === projectFilter);
    if (filter === 'favourites') rows = rows.filter((c) => favs.data?.has(c.id));
    if (filter === 'selected') rows = rows.filter((c) => selected.has(c.id));
    if (q) {
      rows = rows.filter((c) =>
        [c.title, c.hook_text ?? '', c.description ?? '', c.category, ...c.hashtags].some((s) => s.toLowerCase().includes(q)),
      );
    }
    const sorted = [...rows];
    if (sort === 'score') sorted.sort((a, b) => b.score_overall - a.score_overall);
    if (sort === 'duration') sorted.sort((a, b) => b.duration_seconds - a.duration_seconds);
    if (sort === 'date') sorted.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return sorted;
  }, [clips.data, query, sort, filter, projectFilter, favs.data, selected]);

  function setFilterAndUrl(f: Filter) {
    setFilter(f);
    const next = new URLSearchParams(params);
    if (f === 'all') next.delete('filter');
    else next.set('filter', f);
    setParams(next, { replace: true });
  }

  const allVisibleSelected = visible.length > 0 && visible.every((c) => selected.has(c.id));
  const readySelected = [...selected].filter((id) => clips.data?.find((c) => c.id === id)?.render_status === 'ready');

  function toggleAll() {
    setSelected((s) => {
      const next = new Set(s);
      if (allVisibleSelected) visible.forEach((c) => next.delete(c.id));
      else visible.forEach((c) => next.add(c.id));
      return next;
    });
  }

  async function deleteSelected() {
    try {
      await del.mutateAsync([...selected]);
      toast.success(`Deleted ${selected.size} clip${selected.size === 1 ? '' : 's'}.`);
      setSelected(new Set());
      setDeleteOpen(false);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight">Clip library</h1>
        <p className="mt-1 text-muted">Every clip from every project. Select your favourites and download them together.</p>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search titles, hooks, hashtags…" className="pl-10" aria-label="Search clips" />
        </div>
        <div className="grid grid-cols-3 gap-2 lg:flex">
          <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort clips">
            <option value="score">Sort: Quality score</option>
            <option value="duration">Sort: Duration</option>
            <option value="date">Sort: Newest</option>
          </Select>
          <Select value={filter} onChange={(e) => setFilterAndUrl(e.target.value as Filter)} aria-label="Filter clips">
            <option value="all">All clips</option>
            <option value="favourites">Favourites</option>
            <option value="selected">Selected</option>
          </Select>
          <Select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} aria-label="Filter by project">
            <option value="all">All projects</option>
            {(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/70 px-4 py-3">
        <Button variant="outline" size="sm" onClick={toggleAll} disabled={visible.length === 0}>
          {allVisibleSelected ? 'Deselect all' : 'Select all'}
        </Button>
        <span className="text-sm text-muted">{selected.size} selected · {visible.length} shown</span>
        <div className="ml-auto flex gap-2">
          <Button size="sm" onClick={() => setExportOpen(true)} disabled={readySelected.length === 0}>
            <Download className="h-3.5 w-3.5" /> Download selected
          </Button>
          <Button size="sm" variant="danger" onClick={() => setDeleteOpen(true)} disabled={selected.size === 0}>
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </Button>
        </div>
      </div>

      <ErrorBanner message={clips.error ? errorMessage(clips.error) : null} />

      {clips.isLoading ? (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-96" />)}</div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<FolderOpen className="h-6 w-6" />}
          title={(clips.data ?? []).length === 0 ? 'No clips yet' : 'No clips match your filters'}
          description={(clips.data ?? []).length === 0 ? 'Upload a video and your clips will show up here.' : 'Try a different search or filter.'}
        />
      ) : (
        <ClipGrid
          clips={visible}
          selected={selected}
          onSelect={(id, v) => setSelected((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; })}
        />
      )}

      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} clipIds={readySelected} />

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={`Delete ${selected.size} clip${selected.size === 1 ? '' : 's'}?`}
        footer={<><Button variant="ghost" onClick={() => setDeleteOpen(false)}>Cancel</Button><Button variant="danger" onClick={deleteSelected} loading={del.isPending}>Delete</Button></>}
      >
        <p className="text-sm text-muted">The selected clips will be permanently removed. Original videos are not affected.</p>
      </Modal>
    </div>
  );
}
