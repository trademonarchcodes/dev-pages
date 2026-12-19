create table if not exists private.custom_domain_hosting_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.website_projects(id) on delete cascade,
  external_domain_id uuid not null references private.external_domains(id) on delete cascade,
  order_id uuid not null references private.orders(id) on delete restrict,
  payment_id uuid references private.payments(id) on delete set null,
  domain_name text not null,
  currency text not null default 'USD' check (currency = 'USD'),
  amount_minor bigint not null default 500 check (amount_minor = 500),
  status text not null default 'pending_payment' check (status in ('pending_payment','dns_pending','dns_verified','connecting','active','failed','disconnected')),
  verification_record_name text not null,
  verification_token text not null,
  dns_verified_at timestamptz,
  cloudflare_domain_id text,
  cloudflare_domain_status text,
  cloudflare_validation_data jsonb,
  cloudflare_verification_data jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (domain_name)
);
create index if not exists custom_domain_hosting_owner_created_idx
  on private.custom_domain_hosting_requests(owner_id, created_at desc);
create index if not exists custom_domain_hosting_project_idx
  on private.custom_domain_hosting_requests(project_id);
revoke all on private.custom_domain_hosting_requests from public, anon, authenticated;
grant all on private.custom_domain_hosting_requests to service_role;
