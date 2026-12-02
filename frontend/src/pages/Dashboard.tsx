import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clapperboard, FolderOpen, Heart, Scissors, Upload, Video } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { Card, EmptyState, ErrorBanner, LinkButton, ProgressBar, Skeleton } from '@/components/ui';
import { StatusBadge } from '@/components/Status';
import { ClipGrid } from '@/components/ClipGrid';
import { ACTIVE_STATUSES, useClips, useCounts, useFavouriteIds, useProjects } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { errorMessage } from '@/lib/api';

function Stat({ icon, label, value, loading }: { icon: ReactNode; label: string; value: number | string; loading?: boolean }) {
  return (
    <Card className="flex items-center gap-4 p-5">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/15 text-accent">{icon}</div>
      <div>
        {loading ? <Skeleton className="h-7 w-12" /> : <p className="font-display text-2xl font-extrabold tabular-nums">{value}</p>}
        <p className="text-xs text-muted">{label}</p>
      </div>
    </Card>
  );
}

export default function Dashboard() {
  const { profile, user } = useAuth();
  const projects = useProjects();
  const counts = useCounts();
  const clips = useClips({ refetchMs: false });
  const favs = useFavouriteIds();

  const name = profile?.display_name || user?.email?.split('@')[0] || 'there';
  const active = (projects.data ?? []).filter((p) => ACTIVE_STATUSES.includes(p.status));
  const recent = (projects.data ?? []).slice(0, 6);
  const recentClips = [...(clips.data ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4);
  const saved = (clips.data ?? []).filter((c) => favs.data?.has(c.id)).slice(0, 4);

  return (
    <div className="space-y-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">Welcome back, {name}</h1>
          <p className="mt-1 text-muted">Here's what's happening with your videos and clips.</p>
        </div>
        <LinkButton to="/upload" size="lg">
          <Upload className="h-4 w-4" /> Upload new video
        </LinkButton>
      </div>

      <ErrorBanner message={projects.error ? errorMessage(projects.error) : counts.error ? errorMessage(counts.error) : null} />

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat icon={<Video className="h-5 w-5" />} label="Videos processed" value={counts.data?.videos ?? 0} loading={counts.isLoading} />
        <Stat icon={<Clapperboard className="h-5 w-5" />} label="Clips generated" value={counts.data?.clips ?? 0} loading={counts.isLoading} />
        <Stat icon={<Heart className="h-5 w-5" />} label="Saved clips" value={favs.data?.size ?? 0} loading={favs.isLoading} />
      </div>

      {active.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold">Processing now</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {active.map((p) => (
              <Link key={p.id} to={`/projects/${p.id}`}>
                <Card className="space-y-3 p-4 transition hover:border-accent/50">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate font-semibold">{p.title}</span>
                    <StatusBadge status={p.status} />
                  </div>
                  <ProgressBar value={p.progress} />
                </Card>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Recent projects</h2>
        </div>
        {projects.isLoading ? (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}
          </div>
        ) : recent.length === 0 ? (
          <EmptyState
            icon={<Scissors className="h-6 w-6" />}
            title="No projects yet"
            description="Upload a long video or paste a link and the AI will find the best moments for you."
            action={<LinkButton to="/upload"><Upload className="h-4 w-4" /> Upload your first video</LinkButton>}
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {recent.map((p) => (
              <Link key={p.id} to={`/projects/${p.id}`}>
                <Card className="flex items-center justify-between gap-3 p-4 transition hover:border-accent/50">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{p.title}</p>
                    <p className="text-xs text-muted">{timeAgo(p.created_at)}</p>
                  </div>
                  <StatusBadge status={p.status} />
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>

      {saved.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold">Saved clips</h2>
            <Link to="/library?filter=favourites" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <ClipGrid clips={saved} />
        </section>
      )}

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Latest clips</h2>
          <Link to="/library" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
            <FolderOpen className="h-3.5 w-3.5" /> Open library
          </Link>
        </div>
        {clips.isLoading ? (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-80" />)}
          </div>
        ) : recentClips.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line px-6 py-10 text-center text-sm text-muted">
            Clips you generate will appear here.
          </p>
        ) : (
          <ClipGrid clips={recentClips} />
        )}
      </section>
    </div>
  );
}
