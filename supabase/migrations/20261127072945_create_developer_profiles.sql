-- Recovered from the original applied source at commit 1766d649d61c397e226cbcb94eb8ac033a8db172.
-- Preserve this historical migration; do not re-apply it to an existing database.
-- DEVPAGES public developer identity and publishing attribution.

create table if not exists public.developer_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  slug text not null unique,
  display_name text not null,
  bio text not null default '',
  website_url text,
  show_credit boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.developer_profiles enable row level security;
grant select on public.developer_profiles to anon, authenticated;
grant update (display_name, bio, website_url, show_credit) on public.developer_profiles to authenticated;

drop policy if exists "Developer profiles are public" on public.developer_profiles;
create policy "Developer profiles are public" on public.developer_profiles
for select to anon, authenticated using (true);

drop policy if exists "Developers update their own profile" on public.developer_profiles;
create policy "Developers update their own profile" on public.developer_profiles
for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

create or replace function public.create_developer_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  chosen_name text;
  base_slug text;
begin
  chosen_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'preferred_developer_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(new.email, '@', 1),
    'Developer'
  );
  base_slug := trim(both '-' from regexp_replace(lower(chosen_name), '[^a-z0-9]+', '-', 'g'));
  if base_slug = '' then base_slug := 'developer'; end if;
  insert into public.developer_profiles (id, slug, display_name)
  values (new.id, base_slug || '-' || left(replace(new.id::text, '-', ''), 6), chosen_name)
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.create_developer_profile() from public, anon, authenticated;
drop trigger if exists on_auth_user_created_developer_profile on auth.users;
create trigger on_auth_user_created_developer_profile
after insert on auth.users
for each row execute function public.create_developer_profile();

insert into public.developer_profiles (id, slug, display_name)
select
  u.id,
  coalesce(nullif(trim(both '-' from regexp_replace(lower(coalesce(nullif(trim(u.raw_user_meta_data ->> 'preferred_developer_name'), ''), nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1), 'developer')), '[^a-z0-9]+', '-', 'g')), ''), 'developer')
    || '-' || left(replace(u.id::text, '-', ''), 6),
  coalesce(nullif(trim(u.raw_user_meta_data ->> 'preferred_developer_name'), ''), nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1), 'Developer')
from auth.users u
on conflict (id) do nothing;
