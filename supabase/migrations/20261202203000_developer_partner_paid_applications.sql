create table if not exists private.developer_partner_applications(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 email text not null,
 currency text not null check(currency in ('NGN','USD')),
 amount_minor bigint not null check(amount_minor>0),
 status text not null default 'pending' check(status in ('pending','paid','approved','rejected','refunded')),
 provider text not null default 'paystack',
 provider_reference text not null unique,
 checkout_url text,
 created_at timestamptz not null default now(),
 paid_at timestamptz,
 approved_at timestamptz,
);
alter table private.developer_partner_applications enable row level security;
revoke all on table private.developer_partner_applications from public,anon,authenticated;
grant all on table private.developer_partner_applications to service_role;
create index if not exists developer_partner_applications_user_idx on private.developer_partner_applications(user_id,created_at desc);

alter table private.developer_partner_applications drop constraint if exists developer_partner_applications_user_id_status_key;
create unique index if not exists developer_partner_applications_one_open_per_user_uidx on private.developer_partner_applications(user_id) where status in ('pending','paid');
