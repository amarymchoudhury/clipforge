-- 0007_clip_intelligence.sql
-- Additive only: stores the richer analysis (hook alternatives, topic, visual signals, review notes) and
-- lets the UI show what the pipeline is doing. Existing rows and policies are untouched.

-- Per-clip analysis details written by the backend (read-only for users: column-level grants from 0006 still apply).
alter table public.generated_clips
  add column if not exists analysis jsonb not null default '{}'::jsonb;

-- Per-project summary of the last analysis run (coverage, candidate counts, warnings) and a short progress message.
alter table public.projects
  add column if not exists analysis_summary jsonb,
  add column if not exists progress_detail text;

-- Same message on the job row so the processing history can show it.
alter table public.processing_jobs
  add column if not exists detail text;

comment on column public.generated_clips.analysis is
  'Backend-written: {hook_options[], topic, reasons[], visual{...}, flags[], rank}. Never edited by users.';
comment on column public.projects.analysis_summary is
  'Backend-written summary of the last analysis: windows analysed, candidates, selected clips, warnings.';

-- Users may not write the new columns (0006 granted column-level UPDATE only on the safe ones, so nothing to revoke);
-- repeat the revoke defensively in case a project-level grant was applied manually.
revoke update (analysis) on public.generated_clips from authenticated;
revoke update (analysis_summary, progress_detail) on public.projects from authenticated;
