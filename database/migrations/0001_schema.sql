-- =============================================================================
-- ClipForge 0001 – core schema
-- Run in the Supabase SQL editor (or `supabase db push`) BEFORE 0002 and 0003.
-- =============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.account_status as enum ('pending_approval', 'approved', 'rejected', 'suspended');
create type public.app_role       as enum ('user', 'admin');
create type public.project_status as enum (
  'uploaded', 'queued', 'analysing', 'transcribing',
  'finding_clips', 'generating_clips', 'adding_subtitles',
  'completed', 'failed'
);
create type public.job_status     as enum ('queued', 'running', 'completed', 'failed');
create type public.source_type    as enum ('upload', 'url');
create type public.aspect_ratio   as enum ('9:16', '1:1', '16:9');
create type public.render_status  as enum ('pending', 'rendering', 'ready', 'failed');
create type public.clip_category  as enum (
  'funny', 'educational', 'motivational', 'podcast', 'debate',
  'storytelling', 'interesting_facts', 'reactions', 'other'
);
create type public.notification_kind as enum (
  'clips_ready', 'processing_failed', 'account_approved', 'account_rejected'
);

-- ---------------------------------------------------------------------------
-- Generic updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles  (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id                      uuid primary key references auth.users (id) on delete cascade,
  email                   text not null,
  display_name            text,
  status                  public.account_status not null default 'pending_approval',
  default_subtitle_theme  text not null default 'classic_white',
  default_aspect_ratio    public.aspect_ratio not null default '9:16',
  export_preferences      jsonb not null default '{"platform":"generic","resolution":1080,"burn_subtitles":true,"include_srt":false}'::jsonb,
  rejection_reason        text,
  reviewed_at             timestamptz,
  reviewed_by             uuid references public.profiles (id) on delete set null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint profiles_email_lower check (email = lower(email))
);

create unique index profiles_email_key on public.profiles (email);
create index profiles_status_idx on public.profiles (status, created_at desc);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- admin_roles  (the ONLY source of truth for administrators)
-- No client-facing write policy exists; rows are created via the service role
-- (bootstrap script) or by an existing admin through a security-definer RPC.
-- ---------------------------------------------------------------------------
create table public.admin_roles (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  granted_by  uuid references public.profiles (id) on delete set null,
  granted_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- user_permissions  (fine-grained feature flags per user)
-- ---------------------------------------------------------------------------
create table public.user_permissions (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  permission  text not null,
  granted_by  uuid references public.profiles (id) on delete set null,
  granted_at  timestamptz not null default now(),
  primary key (user_id, permission),
  constraint user_permissions_known check (
    permission in ('upload', 'url_import', 'export', 'bulk_export')
  )
);

-- ---------------------------------------------------------------------------
-- projects
-- ---------------------------------------------------------------------------
create table public.projects (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  title          text not null default 'Untitled project',
  status         public.project_status not null default 'uploaded',
  progress       integer not null default 0,
  error_message  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint projects_title_len check (char_length(title) between 1 and 200),
  constraint projects_progress_range check (progress between 0 and 100)
);

create index projects_user_created_idx on public.projects (user_id, created_at desc);
create index projects_user_status_idx  on public.projects (user_id, status);

create trigger projects_set_updated_at
  before update on public.projects
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- original_videos
-- ---------------------------------------------------------------------------
create table public.original_videos (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null references public.projects (id) on delete cascade,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  source_type       public.source_type not null,
  source_url        text,
  title             text,
  thumbnail_url     text,
  storage_path      text,          -- path inside the "originals" bucket
  normalised_path   text,          -- path of the H.264/AAC working copy
  duration_seconds  numeric(12,3),
  width             integer,
  height            integer,
  fps               numeric(8,3),
  video_codec       text,
  audio_codec       text,
  container         text,
  size_bytes        bigint,
  language          text,
  created_at        timestamptz not null default now(),
  constraint original_videos_url_required check (
    source_type <> 'url' or source_url is not null
  )
);

create unique index original_videos_project_key on public.original_videos (project_id);
create index original_videos_user_idx on public.original_videos (user_id);

-- ---------------------------------------------------------------------------
-- processing_jobs  (the job queue)
-- ---------------------------------------------------------------------------
create table public.processing_jobs (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  status        public.job_status not null default 'queued',
  stage         public.project_status not null default 'queued',
  progress      integer not null default 0,
  attempts      integer not null default 0,
  max_attempts  integer not null default 3,
  error         text,
  run_after     timestamptz not null default now(),
  locked_at     timestamptz,
  locked_by     text,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz not null default now(),
  constraint processing_jobs_progress_range check (progress between 0 and 100)
);

create index processing_jobs_claim_idx
  on public.processing_jobs (run_after)
  where status = 'queued';
create index processing_jobs_project_idx on public.processing_jobs (project_id, created_at desc);
create index processing_jobs_user_idx    on public.processing_jobs (user_id);

-- ---------------------------------------------------------------------------
-- transcripts  (full-video transcript with word timings)
-- ---------------------------------------------------------------------------
create table public.transcripts (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  language    text,
  full_text   text not null default '',
  segments    jsonb not null default '[]'::jsonb,
  words       jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);

create unique index transcripts_project_key on public.transcripts (project_id);

-- ---------------------------------------------------------------------------
-- generated_clips
-- ---------------------------------------------------------------------------
create table public.generated_clips (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null references public.projects (id) on delete cascade,
  user_id            uuid not null references public.profiles (id) on delete cascade,
  title              text not null,
  description        text,
  hook_text          text,
  start_seconds      numeric(12,3) not null,
  end_seconds        numeric(12,3) not null,
  duration_seconds   numeric(12,3) generated always as (end_seconds - start_seconds) stored,
  score_overall      numeric(5,2) not null default 0,
  score_breakdown    jsonb not null default '{}'::jsonb,
  category           public.clip_category not null default 'other',
  title_suggestions  text[] not null default '{}',
  hashtags           text[] not null default '{}',
  aspect_ratio       public.aspect_ratio not null default '9:16',
  crop               jsonb not null default '{"mode":"auto","center_x":0.5,"center_y":0.5,"zoom":1}'::jsonb,
  subtitle_theme     text not null default 'classic_white',
  subtitle_style     jsonb,
  storage_path       text,          -- path inside the "clips" bucket
  thumbnail_path     text,
  render_status      public.render_status not null default 'pending',
  render_error       text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint generated_clips_order check (end_seconds > start_seconds),
  constraint generated_clips_len check (end_seconds - start_seconds between 3 and 120),
  constraint generated_clips_score_range check (score_overall between 0 and 100),
  constraint generated_clips_title_len check (char_length(title) between 1 and 200)
);

create index generated_clips_project_idx on public.generated_clips (project_id, start_seconds);
create index generated_clips_user_score_idx on public.generated_clips (user_id, score_overall desc);
create index generated_clips_user_created_idx on public.generated_clips (user_id, created_at desc);

create trigger generated_clips_set_updated_at
  before update on public.generated_clips
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- subtitles  (word-level subtitle data per clip, times relative to clip start)
-- ---------------------------------------------------------------------------
create table public.subtitles (
  id          uuid primary key default gen_random_uuid(),
  clip_id     uuid not null references public.generated_clips (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  language    text not null default 'en',
  segments    jsonb not null default '[]'::jsonb,
  srt         text,
  edited      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create unique index subtitles_clip_key on public.subtitles (clip_id);

create trigger subtitles_set_updated_at
  before update on public.subtitles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- subtitle_presets  (user-saved custom subtitle styles)
-- ---------------------------------------------------------------------------
create table public.subtitle_presets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  name        text not null,
  style       jsonb not null,
  created_at  timestamptz not null default now(),
  constraint subtitle_presets_name_len check (char_length(name) between 1 and 60)
);

create unique index subtitle_presets_user_name_key on public.subtitle_presets (user_id, lower(name));

-- ---------------------------------------------------------------------------
-- user_favourites
-- ---------------------------------------------------------------------------
create table public.user_favourites (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  clip_id     uuid not null references public.generated_clips (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, clip_id)
);

create index user_favourites_clip_idx on public.user_favourites (clip_id);

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        public.notification_kind not null,
  title       text not null,
  body        text,
  project_id  uuid references public.projects (id) on delete cascade,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);

create index notifications_user_unread_idx
  on public.notifications (user_id, created_at desc)
  where read_at is null;
