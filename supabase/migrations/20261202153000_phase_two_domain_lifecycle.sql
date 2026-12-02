-- Phase 2: domain lifecycle metadata and deployment query indexes.
alter table private.external_domains
  add column if not exists project_id uuid references public.website_projects(id) on delete set null,
  add column if not exists dns_records jsonb not null default '[]'::jsonb,
  add column if not exists admin_notes text,
  add column if not exists last_verified_at timestamptz;

create index if not exists external_domains_owner_created_idx
  on private.external_domains(owner_id, created_at desc);
create index if not exists external_domains_project_idx
  on private.external_domains(project_id) where project_id is not null;

-- The earlier Phase 2 tracking migration added an index equivalent to the
-- existing deployment project/created index. Keep only the original index.
drop index if exists private.idx_deployments_project_created;
