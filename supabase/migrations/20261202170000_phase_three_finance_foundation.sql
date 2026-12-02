-- Phase 3: payment lifecycle, subscription grace periods, webhook idempotency and immutable accounting.
alter table private.hosting_subscriptions
  add column if not exists order_id uuid references private.orders(id),
  add column if not exists next_payment_at timestamptz,
  add column if not exists grace_started_at timestamptz,
  add column if not exists last_payment_id uuid references private.payments(id),
  add column if not exists failure_count integer not null default 0,
  add column if not exists cancelled_at timestamptz;

alter table private.payments
  add column if not exists checkout_url text,
  add column if not exists access_code text,
  add column if not exists provider_transaction_id bigint,
  add column if not exists callback_verified_at timestamptz;

alter table private.client_payment_records
  add column if not exists remittance_due_minor bigint;

create table if not exists private.payment_webhook_events (
  id bigint generated always as identity primary key,
  provider text not null default 'paystack',
  provider_event_key text not null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint payment_webhook_events_provider_event_key_key unique(provider, provider_event_key)
);
alter table private.payment_webhook_events enable row level security;
revoke all on private.payment_webhook_events from anon, authenticated;
grant all on private.payment_webhook_events to service_role;

create unique index if not exists financial_accounts_code_currency_uidx
  on private.financial_accounts(code,currency);
create unique index if not exists journal_entries_reference_uidx
  on private.journal_entries(reference);
create unique index if not exists payments_provider_reference_uidx
  on private.payments(provider,provider_reference) where provider_reference is not null;
create unique index if not exists payments_idempotency_key_uidx
  on private.payments(idempotency_key);
create unique index if not exists orders_order_number_uidx
  on private.orders(order_number);
create unique index if not exists hosting_subscriptions_one_live_per_project_uidx
  on private.hosting_subscriptions(project_id)
  where project_id is not null and status in ('pending','active','past_due','grace_period','suspended');

insert into private.financial_accounts(code,name,currency,account_type,active) values
 ('PAYSTACK_CASH','Paystack clearing','NGN','asset',true),
 ('HOSTING_DEFERRED','Hosting revenue deferred','NGN','liability',true),
 ('HOSTING_REVENUE','Hosting revenue','NGN','revenue',true),
 ('PAYSTACK_FEES','Payment processing fees','NGN','expense',true),
 ('DEVELOPER_RECEIVABLE','Developer remittances receivable','NGN','asset',true),
 ('DEVELOPER_REMITTANCE_REVENUE','Developer remittance revenue','NGN','revenue',true),
 ('REFUNDS_PAYABLE','Customer refunds payable','NGN','liability',true),
 ('PAYSTACK_CASH','Paystack clearing','USD','asset',true),
 ('HOSTING_DEFERRED','Hosting revenue deferred','USD','liability',true),
 ('HOSTING_REVENUE','Hosting revenue','USD','revenue',true),
 ('PAYSTACK_FEES','Payment processing fees','USD','expense',true),
 ('DEVELOPER_RECEIVABLE','Developer remittances receivable','USD','asset',true),
 ('DEVELOPER_REMITTANCE_REVENUE','Developer remittance revenue','USD','revenue',true),
 ('REFUNDS_PAYABLE','Customer refunds payable','USD','liability',true)
on conflict (code,currency) do update set name=excluded.name,account_type=excluded.account_type,active=true;

create or replace function private.prevent_posted_journal_mutation()
returns trigger language plpgsql set search_path = '' as $$
declare entry_status text;
begin
  if TG_TABLE_NAME = 'journal_entries' then
    if OLD.status = 'posted' then
      raise exception 'Posted journal entries are immutable; create a reversal instead';
    end if;
    return NEW;
  end if;
  select status into entry_status from private.journal_entries where id = OLD.journal_entry_id;
  if entry_status = 'posted' then
    raise exception 'Lines belonging to posted journal entries are immutable';
  end if;
  return OLD;
end;
$$;
revoke all on function private.prevent_posted_journal_mutation() from public, anon, authenticated;
drop trigger if exists journal_entries_immutable on private.journal_entries;
create trigger journal_entries_immutable before update or delete on private.journal_entries
  for each row execute function private.prevent_posted_journal_mutation();
drop trigger if exists journal_lines_immutable on private.journal_lines;
create trigger journal_lines_immutable before update or delete on private.journal_lines
  for each row execute function private.prevent_posted_journal_mutation();

create or replace function private.guard_journal_line_insert()
returns trigger language plpgsql set search_path = '' as $$
declare entry_status text;
begin
  select status into entry_status from private.journal_entries where id = NEW.journal_entry_id;
  if entry_status is distinct from 'draft' then
    raise exception 'Journal lines can only be added to draft entries';
  end if;
  return NEW;
end;
$$;
revoke all on function private.guard_journal_line_insert() from public, anon, authenticated;
drop trigger if exists journal_lines_insert_guard on private.journal_lines;
create trigger journal_lines_insert_guard before insert on private.journal_lines
  for each row execute function private.guard_journal_line_insert();

