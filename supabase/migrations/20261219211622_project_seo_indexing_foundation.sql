-- DEVPAGES SEO & Google Indexing foundation
-- Google OAuth tokens and Search Console credentials must never be stored here.
create table if not exists public.project_seo_settings (
  project_id uuid primary key references public.website_projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  business_name text not null default '',
  site_title text not null default '',
  meta_description text not null default '',
  canonical_host text,
  robots_policy text not null default 'index,follow'
    check (robots_policy in ('index,follow','noindex,nofollow')),
  sitemap_url text,
  search_console_property text,
  verification_method text
    check (verification_method is null or verification_method in ('dns','html_file','html_tag')),
  verification_status text not null default 'not_connected'
    check (verification_status in ('not_connected','pending','verified','failed')),
  sitemap_status text not null default 'not_submitted'
    check (sitemap_status in ('not_submitted','submitted','processing','success','error')),
  last_sitemap_submitted_at timestamptz,
  last_inspected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_project_seo_owner on public.project_seo_settings(owner_id, updated_at desc);
create table if not exists public.project_seo_pages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.website_projects(id) on delete cascade,
  page_path text not null,
  page_title text not null default '',
  meta_description text not null default '',
  canonical_url text,
  allow_indexing boolean not null default true,
  last_inspected_at timestamptz,
  google_index_status text not null default 'unknown'
    check (google_index_status in ('unknown','indexed','not_indexed','blocked','error')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(project_id, page_path)
);
create index if not exists idx_project_seo_pages_project on public.project_seo_pages(project_id, page_path);
alter table public.project_seo_settings enable row level security;
alter table public.project_seo_pages enable row level security;
revoke all on table public.project_seo_settings from anon, authenticated;
revoke all on table public.project_seo_pages from anon, authenticated;
grant all on table public.project_seo_settings to service_role;
grant all on table public.project_seo_pages to service_role;
