-- =============================================================================
-- ClipForge 0005 – clip keywords (used to highlight important words in subtitles)
-- Run AFTER 0004.
-- =============================================================================
alter table public.generated_clips
  add column if not exists keywords text[] not null default '{}';
