-- =============================================================================
-- ClipForge 0006 – hardening found during the QA pass
-- Run AFTER 0005. Safe to run once on a database that already has 0001-0005.
--
-- 1. Column-level privileges. RLS decides WHICH rows a user may touch; these grants decide WHICH COLUMNS.
--    Without them an owner could, for example, point generated_clips.storage_path or
--    original_videos.storage_path at another user's file; the backend (service role) would then
--    read that file while exporting or processing. All sensitive columns are now written only by
--    the backend.
-- 2. Export heartbeat so stalled exports can be recovered safely when several workers run.
-- 3. Profile display names are limited in length at signup.
-- =============================================================================

-- projects: users may create (id/user_id/title) and rename; status/progress/errors are backend-only.
revoke insert, update on public.projects from authenticated;
grant insert (user_id, title) on public.projects to authenticated;
grant update (title)          on public.projects to authenticated;

-- original_videos: rows are created by the backend only.
revoke insert, update on public.original_videos from authenticated;

-- generated_clips: users may only rename directly; trim/crop/subtitle edits go through the backend.
revoke update on public.generated_clips from authenticated;
grant update (title) on public.generated_clips to authenticated;

-- subtitles: edits go through POST /api/clips/:id/rerender (validated server-side).
revoke update on public.subtitles from authenticated;

-- notifications: users may only mark as read.
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- profiles: users may only edit their own preferences (status, email and review fields stay protected;
-- the protect_profile_columns trigger from 0002 remains as a second line of defence).
revoke update on public.profiles from authenticated;
grant update (display_name, default_subtitle_theme, default_aspect_ratio, export_preferences)
  on public.profiles to authenticated;

-- has_permission() was granted to authenticated but never revoked from PUBLIC.
revoke all on function public.has_permission(text) from public;
grant execute on function public.has_permission(text) to authenticated;

-- Exports: heartbeat column for crash recovery.
alter table public.exports add column if not exists heartbeat_at timestamptz not null default now();

-- Signup trigger: cap the display name length.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, status)
  values (
    new.id,
    lower(new.email),
    left(nullif(trim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''), 80),
    'pending_approval'
  );
  return new;
end;
$$;
