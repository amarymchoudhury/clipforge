-- =============================================================================
-- ClipForge 0004 – exports + job options
-- Run AFTER 0003.
-- =============================================================================

-- Per-job processing options chosen on the upload page (aspect ratio, theme, language, ...).
alter table public.processing_jobs
  add column if not exists options jsonb not null default '{}'::jsonb;

-- Export requests (single clip MP4 or multi-clip ZIP). Created and processed by the backend.
create table public.exports (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  clip_ids      uuid[] not null,
  options       jsonb not null default '{}'::jsonb,
  status        public.job_status not null default 'queued',
  progress      integer not null default 0,
  storage_path  text,          -- path inside the "clips" bucket
  file_name     text,
  error         text,
  created_at    timestamptz not null default now(),
  finished_at   timestamptz,
  constraint exports_progress_range check (progress between 0 and 100),
  constraint exports_clip_count check (cardinality(clip_ids) between 1 and 100)
);

create index exports_user_created_idx on public.exports (user_id, created_at desc);

alter table public.exports enable row level security;

create policy exports_select on public.exports for select to authenticated
  using (user_id = auth.uid() and public.is_approved());

revoke insert, update, delete on public.exports from authenticated;
revoke all on public.exports from anon;
