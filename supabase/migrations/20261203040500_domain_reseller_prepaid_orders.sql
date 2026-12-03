alter table private.external_domains
  add column if not exists registrant_email text,
  add column if not exists purchase_currency text,
  add column if not exists registrar_cost_minor bigint,
  add column if not exists customer_price_minor bigint,
  add column if not exists platform_margin_minor bigint,
  add column if not exists renewal_notice_stage integer not null default 0,
  add column if not exists last_renewal_notice_at timestamptz;

create table if not exists private.domain_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users(id) on delete restrict,
  domain_id uuid references private.external_domains(id) on delete restrict,
  order_type text not null check (order_type in ('registration','renewal')),
  domain_name text not null,
  currency text not null check (currency in ('NGN','USD')),
  registrar_cost_minor bigint not null check (registrar_cost_minor > 0),
  markup_minor bigint not null default 0 check (markup_minor >= 0),
  processing_buffer_minor bigint not null default 0 check (processing_buffer_minor >= 0),
  customer_total_minor bigint not null check (customer_total_minor > 0),
  status text not null default 'pending_payment' check (status in ('pending_payment','paid','registration_pending','registered','renewal_pending','renewal_paid','renewal_processing','completed','payment_failed','cancelled','expired','refunded')),
  paystack_reference text unique,
  paystack_payment_id uuid references private.payments(id) on delete set null,
  order_id uuid references private.orders(id) on delete set null,
  is_test boolean not null default false,
  registrar_reference text,
  registrar_completed_at timestamptz,
  due_at timestamptz,
  completed_at timestamptz,
  admin_notes text,
  price_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists domain_orders_customer_created_idx on private.domain_orders(customer_id, created_at desc);
create index if not exists domain_orders_status_created_idx on private.domain_orders(status, created_at);
create index if not exists domain_orders_domain_due_idx on private.domain_orders(domain_id, due_at);

create table if not exists private.domain_renewal_notifications (
  id uuid primary key default gen_random_uuid(),
  domain_id uuid not null references private.external_domains(id) on delete cascade,
  notice_days integer not null check (notice_days in (30,14,7,3,0)),
  notice_date date not null default (now() at time zone 'UTC')::date,
  sent_at timestamptz not null default now(),
  unique(domain_id, notice_days, notice_date)
);
alter table private.domain_orders enable row level security;
alter table private.domain_renewal_notifications enable row level security;
revoke all on private.domain_orders, private.domain_renewal_notifications from anon, authenticated;
grant all on private.domain_orders, private.domain_renewal_notifications to service_role;
comment on table private.domain_orders is 'Prepaid customer domain registration and renewal orders. Registrar costs are never paid until customer payment is confirmed.';
comment on column private.external_domains.platform_margin_minor is 'DEVPAGES gross margin before Paystack fees and operating costs.';
