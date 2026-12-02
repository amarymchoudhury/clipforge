-- =============================================================================
-- ClipForge 0003 – storage buckets and policies
-- Run AFTER 0002. Buckets are PRIVATE. Every object path must start with the
-- owner's user id:  <user_id>/<project_id>/<file>
--
-- NOTE ON UPLOAD SIZE: Supabase enforces a global per-file limit (Dashboard >
-- Storage > Settings). Raise it to fit your plan. The frontend uploads with
-- resumable (TUS) uploads, which Supabase supports for large files.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit)
values
  ('originals', 'originals', false, null),
  ('clips',     'clips',     false, null)
on conflict (id) do update set public = false;

-- originals: owner can upload, read, and delete files under their own folder.
create policy originals_select on storage.objects for select to authenticated
  using (
    bucket_id = 'originals'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_approved()
  );

create policy originals_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'originals'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_approved()
  );

create policy originals_update on storage.objects for update to authenticated
  using (
    bucket_id = 'originals'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_approved()
  );

create policy originals_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'originals'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_approved()
  );

-- clips: owner can read and delete; only the backend (service role) writes.
create policy clips_select on storage.objects for select to authenticated
  using (
    bucket_id = 'clips'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_approved()
  );

create policy clips_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'clips'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_approved()
  );
