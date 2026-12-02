-- =============================================================================
-- ClipForge 0002 – signup trigger, helper functions, admin RPCs, Row Level Security
-- Run AFTER 0001_schema.sql.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helper functions (SECURITY DEFINER so they can read tables that RLS hides
-- from the caller; search_path is pinned to prevent hijacking).
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_roles ar
    join public.profiles p on p.id = ar.user_id
    where ar.user_id = auth.uid()
      and p.status = 'approved'
  );
$$;

create or replace function public.is_approved()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and status = 'approved'
  );
$$;

revoke all on function public.is_admin()    from public;
revoke all on function public.is_approved() from public;
grant execute on function public.is_admin()    to authenticated;
grant execute on function public.is_approved() to authenticated;

-- ---------------------------------------------------------------------------
-- New auth user -> profile with status PENDING APPROVAL
-- Email verification is enforced by Supabase Auth ("Confirm email" setting).
-- ---------------------------------------------------------------------------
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
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''),
    'pending_approval'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep profile email in sync if the user changes it in Supabase Auth.
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = lower(new.email) where id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- ---------------------------------------------------------------------------
-- Prevent privilege escalation through profile updates.
-- A normal user may only change display_name and their default settings.
-- status / review fields can only be changed by an admin (via RPC) or by the
-- service role (auth.uid() is null for service-role connections).
-- ---------------------------------------------------------------------------
create or replace function public.protect_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if new.id            is distinct from old.id
     or new.email      is distinct from old.email
     or new.status     is distinct from old.status
     or new.reviewed_at is distinct from old.reviewed_at
     or new.reviewed_by is distinct from old.reviewed_by
     or new.rejection_reason is distinct from old.rejection_reason
     or new.created_at is distinct from old.created_at
  then
    raise exception 'You are not allowed to change these profile fields'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_protect_columns on public.profiles;
create trigger profiles_protect_columns
  before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- ---------------------------------------------------------------------------
-- Admin RPC: change an account's status.
-- Deleting accounts is done by the backend (needs the service role to remove
-- the auth.users row), and is itself gated by an admin check there.
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_user_status(
  target_user uuid,
  new_status  public.account_status,
  reason      text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  result public.profiles;
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if target_user = auth.uid() and new_status <> 'approved' then
    raise exception 'You cannot change your own account status' using errcode = '42501';
  end if;

  if exists (select 1 from public.admin_roles where user_id = target_user)
     and new_status <> 'approved' then
    raise exception 'Remove the administrator role before changing this account'
      using errcode = '42501';
  end if;

  update public.profiles
     set status           = new_status,
         reviewed_at      = now(),
         reviewed_by      = auth.uid(),
         rejection_reason = case when new_status = 'rejected' then reason else null end
   where id = target_user
   returning * into result;

  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  if new_status = 'approved' then
    insert into public.notifications (user_id, kind, title, body)
    values (target_user, 'account_approved', 'Your account was approved',
            'You can now upload videos and generate clips.');
  elsif new_status = 'rejected' then
    insert into public.notifications (user_id, kind, title, body)
    values (target_user, 'account_rejected', 'Your registration was not approved',
            coalesce(reason, 'Your registration request was declined by an administrator.'));
  end if;

  return result;
end;
$$;

revoke all on function public.admin_set_user_status(uuid, public.account_status, text) from public;
grant execute on function public.admin_set_user_status(uuid, public.account_status, text) to authenticated;

-- Admin RPC: grant / revoke feature permissions for a user.
create or replace function public.admin_set_permission(
  target_user uuid,
  perm        text,
  enabled     boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if enabled then
    insert into public.user_permissions (user_id, permission, granted_by)
    values (target_user, perm, auth.uid())
    on conflict (user_id, permission) do nothing;
  else
    delete from public.user_permissions where user_id = target_user and permission = perm;
  end if;
end;
$$;

revoke all on function public.admin_set_permission(uuid, text, boolean) from public;
grant execute on function public.admin_set_permission(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Feature permission check. Approved users get every permission by default;
-- an admin can later restrict by deleting rows if you switch to opt-in mode.
-- (Default-allow keeps onboarding simple: approval is the gate.)
-- ---------------------------------------------------------------------------
create or replace function public.has_permission(perm text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_approved();
$$;

grant execute on function public.has_permission(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.admin_roles       enable row level security;
alter table public.user_permissions  enable row level security;
alter table public.projects          enable row level security;
alter table public.original_videos   enable row level security;
alter table public.processing_jobs   enable row level security;
alter table public.transcripts       enable row level security;
alter table public.generated_clips   enable row level security;
alter table public.subtitles         enable row level security;
alter table public.subtitle_presets  enable row level security;
alter table public.user_favourites   enable row level security;
alter table public.notifications     enable row level security;

-- profiles: a user can read & update their own row (column limits enforced by
-- trigger above); admins can read every profile. Rows are created by trigger.
create policy profiles_select_own   on public.profiles for select to authenticated
  using (id = auth.uid());
create policy profiles_select_admin on public.profiles for select to authenticated
  using (public.is_admin());
create policy profiles_update_own   on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- admin_roles: users may see their own row (so the UI can show the admin area);
-- admins can see all. NO insert/update/delete policies -> only service role.
create policy admin_roles_select_own   on public.admin_roles for select to authenticated
  using (user_id = auth.uid());
create policy admin_roles_select_admin on public.admin_roles for select to authenticated
  using (public.is_admin());

-- user_permissions: read own; admins read all. Writes go through admin RPC.
create policy user_permissions_select_own   on public.user_permissions for select to authenticated
  using (user_id = auth.uid());
create policy user_permissions_select_admin on public.user_permissions for select to authenticated
  using (public.is_admin());

-- projects: owner only, and only while the account is approved.
create policy projects_select on public.projects for select to authenticated
  using (user_id = auth.uid() and public.is_approved());
create policy projects_insert on public.projects for insert to authenticated
  with check (user_id = auth.uid() and public.is_approved());
create policy projects_update on public.projects for update to authenticated
  using (user_id = auth.uid() and public.is_approved())
  with check (user_id = auth.uid() and public.is_approved());
create policy projects_delete on public.projects for delete to authenticated
  using (user_id = auth.uid() and public.is_approved());

-- original_videos
create policy original_videos_select on public.original_videos for select to authenticated
  using (user_id = auth.uid() and public.is_approved());
create policy original_videos_insert on public.original_videos for insert to authenticated
  with check (
    user_id = auth.uid() and public.is_approved()
    and exists (select 1 from public.projects p where p.id = project_id and p.user_id = auth.uid())
  );
create policy original_videos_delete on public.original_videos for delete to authenticated
  using (user_id = auth.uid() and public.is_approved());

-- processing_jobs: users can only READ them. Creating / updating jobs happens
-- in the backend (service role), which also enforces retry limits.
create policy processing_jobs_select on public.processing_jobs for select to authenticated
  using (user_id = auth.uid() and public.is_approved());

-- transcripts: read-only for the owner (written by backend).
create policy transcripts_select on public.transcripts for select to authenticated
  using (user_id = auth.uid() and public.is_approved());

-- generated_clips: owner may read, edit and delete. New clips are inserted by
-- the backend pipeline only. Edits to timing/crop are re-rendered by backend.
create policy generated_clips_select on public.generated_clips for select to authenticated
  using (user_id = auth.uid() and public.is_approved());
create policy generated_clips_update on public.generated_clips for update to authenticated
  using (user_id = auth.uid() and public.is_approved())
  with check (user_id = auth.uid() and public.is_approved());
create policy generated_clips_delete on public.generated_clips for delete to authenticated
  using (user_id = auth.uid() and public.is_approved());

-- subtitles: owner can read and edit; created by backend.
create policy subtitles_select on public.subtitles for select to authenticated
  using (user_id = auth.uid() and public.is_approved());
create policy subtitles_update on public.subtitles for update to authenticated
  using (user_id = auth.uid() and public.is_approved())
  with check (user_id = auth.uid() and public.is_approved());

-- subtitle_presets: full owner CRUD.
create policy subtitle_presets_select on public.subtitle_presets for select to authenticated
  using (user_id = auth.uid() and public.is_approved());
create policy subtitle_presets_insert on public.subtitle_presets for insert to authenticated
  with check (user_id = auth.uid() and public.is_approved());
create policy subtitle_presets_update on public.subtitle_presets for update to authenticated
  using (user_id = auth.uid() and public.is_approved())
  with check (user_id = auth.uid() and public.is_approved());
create policy subtitle_presets_delete on public.subtitle_presets for delete to authenticated
  using (user_id = auth.uid() and public.is_approved());

-- user_favourites: owner CRUD, and the clip must belong to the owner.
create policy user_favourites_select on public.user_favourites for select to authenticated
  using (user_id = auth.uid() and public.is_approved());
create policy user_favourites_insert on public.user_favourites for insert to authenticated
  with check (
    user_id = auth.uid() and public.is_approved()
    and exists (select 1 from public.generated_clips c where c.id = clip_id and c.user_id = auth.uid())
  );
create policy user_favourites_delete on public.user_favourites for delete to authenticated
  using (user_id = auth.uid() and public.is_approved());

-- notifications: owner reads and marks as read. Visible even when not approved,
-- so rejected users can see the reason.
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = auth.uid());
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_delete on public.notifications for delete to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Table privileges: the anon role gets nothing; authenticated gets only what
-- the policies above can then narrow down.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;

revoke insert, delete on public.profiles from authenticated;
revoke insert, update, delete on public.admin_roles from authenticated;
revoke insert, update, delete on public.user_permissions from authenticated;
revoke insert, update, delete on public.processing_jobs from authenticated;
revoke insert, update, delete on public.transcripts from authenticated;
revoke insert on public.generated_clips from authenticated;
revoke insert, delete on public.subtitles from authenticated;
revoke insert on public.notifications from authenticated;
