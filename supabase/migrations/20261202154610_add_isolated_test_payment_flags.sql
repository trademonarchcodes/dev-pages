-- Reconstructed from the already-applied Supabase schema on 2026-12-02.
-- Historical record only: this migration is already present in the live
-- database migration history and must not be applied again.
alter table private.payments add column if not exists is_test boolean not null default false;
alter table private.orders add column if not exists is_test boolean not null default false;
alter table private.developer_partner_applications add column if not exists is_test boolean not null default false;
alter table private.client_payment_records add column if not exists is_test boolean not null default false;
alter table private.refunds add column if not exists is_test boolean not null default false;
