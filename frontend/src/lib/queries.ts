import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { api } from './api';
import { useAuth } from '@/auth/AuthProvider';
import type { GeneratedClip, OriginalVideo, ProcessingJob, Project } from '@shared/types';

export const ACTIVE_STATUSES = ['queued', 'analysing', 'transcribing', 'finding_clips', 'generating_clips', 'adding_subtitles'];

export function useProjects(limit?: number) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['projects', user?.id, limit ?? 'all'],
    enabled: !!user,
    refetchInterval: (q) => {
      const rows = q.state.data as Project[] | undefined;
      return rows?.some((p) => ACTIVE_STATUSES.includes(p.status)) ? 4000 : false;
    },
    queryFn: async () => {
      let q = supabase.from('projects').select('*').order('created_at', { ascending: false });
      if (limit) q = q.limit(limit);
      const { data, error } = await q;
      if (error) throw error;
      return data as Project[];
    },
  });
}

export function useProject(projectId: string | undefined) {
  return useQuery({
    queryKey: ['project', projectId],
    enabled: !!projectId,
    refetchInterval: (q) => {
      const p = q.state.data as Project | undefined;
      return p && ACTIVE_STATUSES.includes(p.status) ? 2500 : false;
    },
    queryFn: async () => {
      const { data, error } = await supabase.from('projects').select('*').eq('id', projectId!).maybeSingle();
      if (error) throw error;
      return data as Project | null;
    },
  });
}

export function useOriginalVideo(projectId: string | undefined) {
  return useQuery({
    queryKey: ['original', projectId],
    enabled: !!projectId,
    queryFn: async () => {
      const { data, error } = await supabase.from('original_videos').select('*').eq('project_id', projectId!).maybeSingle();
      if (error) throw error;
      return data as OriginalVideo | null;
    },
  });
}

export function useJobs(projectId: string | undefined, active: boolean) {
  return useQuery({
    queryKey: ['jobs', projectId],
    enabled: !!projectId,
    refetchInterval: active ? 3000 : false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('processing_jobs')
        .select('*')
        .eq('project_id', projectId!)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as ProcessingJob[];
    },
  });
}

export function useClips(opts: { projectId?: string; refetchMs?: number | false } = {}) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['clips', user?.id, opts.projectId ?? 'all'],
    enabled: !!user,
    refetchInterval: opts.refetchMs ?? false,
    queryFn: async () => {
      let q = supabase.from('generated_clips').select('*').order('score_overall', { ascending: false });
      if (opts.projectId) q = q.eq('project_id', opts.projectId);
      const { data, error } = await q;
      if (error) throw error;
      return data as GeneratedClip[];
    },
  });
}

export function useClip(clipId: string | undefined) {
  return useQuery({
    queryKey: ['clip', clipId],
    enabled: !!clipId,
    queryFn: async () => {
      const { data, error } = await supabase.from('generated_clips').select('*').eq('id', clipId!).maybeSingle();
      if (error) throw error;
      return data as GeneratedClip | null;
    },
  });
}

export function useCounts() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['counts', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [videos, clips] = await Promise.all([
        supabase.from('projects').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
        supabase.from('generated_clips').select('id', { count: 'exact', head: true }),
      ]);
      if (videos.error) throw videos.error;
      if (clips.error) throw clips.error;
      return { videos: videos.count ?? 0, clips: clips.count ?? 0 };
    },
  });
}

export function useFavouriteIds() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['favourites', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_favourites').select('clip_id');
      if (error) throw error;
      return new Set((data ?? []).map((r) => r.clip_id as string));
    },
  });
}

export function useToggleFavourite() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async ({ clipId, favourite }: { clipId: string; favourite: boolean }) => {
      if (favourite) {
        const { error } = await supabase
          .from('user_favourites')
          .upsert({ user_id: user!.id, clip_id: clipId }, { onConflict: 'user_id,clip_id', ignoreDuplicates: true });
        if (error) throw error;
      } else {
        const { error } = await supabase.from('user_favourites').delete().eq('clip_id', clipId).eq('user_id', user!.id);
        if (error) throw error;
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['favourites'] }),
  });
}

export function useDeleteClips() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (clipIds: string[]) => {
      await api<{ ok: true }>('/api/clips/delete', { body: { clip_ids: clipIds } });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['clips'] });
      void qc.invalidateQueries({ queryKey: ['counts'] });
      void qc.invalidateQueries({ queryKey: ['favourites'] });
    },
  });
}

export function useRenameClip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ clipId, title }: { clipId: string; title: string }) => {
      const t = title.trim();
      if (!t) throw new Error('The title cannot be empty');
      const { error } = await supabase.from('generated_clips').update({ title: t.slice(0, 200) }).eq('id', clipId);
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ['clips'] });
      void qc.invalidateQueries({ queryKey: ['clip', v.clipId] });
    },
  });
}
