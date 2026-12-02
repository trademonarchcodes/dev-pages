-- Phase 1 identity hardening and safe first-administrator bootstrap.
-- Public developer profiles are created only when an invitation is accepted,
-- not for every ordinary customer registration.
drop trigger if exists on_auth_user_created_developer_profile on auth.users;
revoke all on function public.create_developer_profile() from public, anon, authenticated;

-- Keep customer profile fields self-service while preventing edits to account identity fields.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone, avatar_url) on public.profiles to authenticated;

create or replace function private.touch_profile_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;
revoke all on function private.touch_profile_updated_at() from public, anon, authenticated;
drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
before update on public.profiles
for each row execute function private.touch_profile_updated_at();

-- Only the authenticated server-side Edge Function (service_role) can call this.
-- The advisory lock makes first-admin initialization atomic under concurrent requests.
create or replace function private.bootstrap_first_admin(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('devpages-first-admin-bootstrap', 0)
  );
  if exists (select 1 from public.user_roles where role = 'admin') then
    return false;
  end if;
  if not exists (select 1 from auth.users where id = p_user_id) then
    return false;
  end if;
  insert into public.user_roles(user_id, role, granted_by)
  values (p_user_id, 'admin', p_user_id)
  on conflict (user_id, role) do nothing;
  return true;
end;
$$;
revoke all on function private.bootstrap_first_admin(uuid) from public, anon, authenticated;
grant execute on function private.bootstrap_first_admin(uuid) to service_role;
