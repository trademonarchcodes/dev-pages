-- DEVPAGES referral rewards and withdrawable Spenda wallet
create table if not exists private.referral_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  referral_code text not null unique,
  spenda_uid text,
  spenda_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists private.referral_attributions (
  referred_user_id uuid primary key references auth.users(id) on delete cascade,
  referrer_user_id uuid not null references auth.users(id) on delete restrict,
  referral_code text not null,
  created_at timestamptz not null default now(),
  constraint referral_no_self_referral check (referred_user_id <> referrer_user_id)
);
create index if not exists referral_attributions_referrer_idx on private.referral_attributions(referrer_user_id,created_at desc);
create table if not exists private.referral_wallets (
  user_id uuid not null references auth.users(id) on delete cascade,
  currency text not null check(currency in ('NGN','USD')),
  available_minor bigint not null default 0,
  pending_minor bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key(user_id,currency),
  check(pending_minor >= 0)
);
create table if not exists private.referral_wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  payment_id uuid references private.payments(id) on delete set null,
  source_user_id uuid references auth.users(id) on delete set null,
  currency text not null check(currency in ('NGN','USD')),
  amount_minor bigint not null,
  entry_type text not null check(entry_type in ('reward','withdrawal','withdrawal_reversal','refund_reversal')),
  status text not null default 'posted',
  description text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists referral_reward_payment_once on private.referral_wallet_transactions(payment_id,user_id) where payment_id is not null and entry_type='reward';
create index if not exists referral_wallet_transactions_user_idx on private.referral_wallet_transactions(user_id,created_at desc);
create table if not exists private.referral_withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  currency text not null check(currency in ('NGN','USD')),
  amount_minor bigint not null check(amount_minor > 0),
  spenda_uid text not null,
  status text not null default 'pending' check(status in ('pending','paid','rejected')),
  admin_notes text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  paid_at timestamptz
);
create index if not exists referral_withdrawals_status_idx on private.referral_withdrawals(status,created_at desc);
alter table private.referral_wallet_transactions add column if not exists withdrawal_id uuid references private.referral_withdrawals(id) on delete set null;
create unique index if not exists referral_wallet_withdrawal_once on private.referral_wallet_transactions(withdrawal_id) where withdrawal_id is not null and entry_type='withdrawal';
alter table private.referral_profiles enable row level security;
alter table private.referral_attributions enable row level security;
alter table private.referral_wallets enable row level security;
alter table private.referral_wallet_transactions enable row level security;
alter table private.referral_withdrawals enable row level security;
revoke all on private.referral_profiles,private.referral_attributions,private.referral_wallets,private.referral_wallet_transactions,private.referral_withdrawals from anon,authenticated;
grant all on private.referral_profiles,private.referral_attributions,private.referral_wallets,private.referral_wallet_transactions,private.referral_withdrawals to service_role;

create or replace function private.award_referral_payment(p_payment_id uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare p private.payments%rowtype; v_customer uuid; v_amount bigint; v_domain boolean; v_currency text; v_referrer uuid; v_reward bigint; v_inserted uuid;
begin
 select * into p from private.payments where id=p_payment_id for update;
 if not found or p.status <> 'succeeded' or coalesce(p.is_test,false) or p.provider <> 'paystack' then
   return jsonb_build_object('ok',true,'ignored',true);
 end if;
 select customer_id,total_minor into v_customer,v_amount from private.orders where id=p.order_id;
 if v_customer is null then return jsonb_build_object('ok',true,'ignored',true); end if;
 select exists(select 1 from private.domain_orders where paystack_payment_id=p.id) into v_domain;
 select referrer_user_id into v_referrer from private.referral_attributions where referred_user_id=v_customer;
 if v_referrer is null then return jsonb_build_object('ok',true,'ignored',true); end if;
 v_currency := p.currency;
 if v_domain then
   v_reward := case when v_currency='NGN' then 100000 when v_currency='USD' then 67 else 0 end;
 else
   v_reward := floor(p.amount_minor * 0.05)::bigint;
 end if;
 if v_reward <= 0 then return jsonb_build_object('ok',true,'ignored',true); end if;
 insert into private.referral_wallets(user_id,currency) values(v_referrer,v_currency)
 on conflict(user_id,currency) do nothing;
 insert into private.referral_wallet_transactions(user_id,payment_id,source_user_id,currency,amount_minor,entry_type,description)
 values(v_referrer,p.id,v_customer,v_currency,v_reward,'reward',
   case when v_domain then 'Domain purchase referral reward' else '5% referral reward on DEVPAGES purchase' end)
 on conflict do nothing returning id into v_inserted;
 if v_inserted is not null then
   update private.referral_wallets set available_minor=available_minor+v_reward,updated_at=now()
   where user_id=v_referrer and currency=v_currency;
 end if;
 return jsonb_build_object('ok',true,'credited',v_inserted is not null,'reward_minor',v_reward,'currency',v_currency);
end $$;

create or replace function private.create_referral_withdrawal(p_user_id uuid,p_currency text,p_amount_minor bigint)
returns jsonb language plpgsql set search_path = '' as $$
declare v_wallet private.referral_wallets%rowtype; v_uid text; v_id uuid;
begin
 if p_currency not in ('NGN','USD') or p_amount_minor <= 0 then raise exception 'Enter a valid withdrawal amount and currency'; end if;
 select spenda_uid into v_uid from private.referral_profiles where user_id=p_user_id;
 if nullif(trim(v_uid),'') is null then raise exception 'Save your Spenda UID before requesting a withdrawal'; end if;
 select * into v_wallet from private.referral_wallets where user_id=p_user_id and currency=p_currency for update;
 if not found or v_wallet.available_minor < p_amount_minor then raise exception 'Insufficient available referral balance'; end if;
 update private.referral_wallets set available_minor=available_minor-p_amount_minor,pending_minor=pending_minor+p_amount_minor,updated_at=now()
 where user_id=p_user_id and currency=p_currency;
 insert into private.referral_withdrawals(user_id,currency,amount_minor,spenda_uid) values(p_user_id,p_currency,p_amount_minor,v_uid) returning id into v_id;
 insert into private.referral_wallet_transactions(user_id,currency,amount_minor,entry_type,status,description,withdrawal_id)
 values(p_user_id,p_currency,-p_amount_minor,'withdrawal','pending','Spenda withdrawal request',v_id);
 return jsonb_build_object('ok',true,'withdrawal_id',v_id);
end $$;

create or replace function private.review_referral_withdrawal(p_withdrawal_id uuid,p_admin_id uuid,p_decision text,p_notes text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare w private.referral_withdrawals%rowtype;
begin
 if p_decision not in ('paid','rejected') then raise exception 'Invalid withdrawal decision'; end if;
 select * into w from private.referral_withdrawals where id=p_withdrawal_id for update;
 if not found then raise exception 'Withdrawal request not found'; end if;
 if w.status <> 'pending' then return jsonb_build_object('ok',true,'already_reviewed',true,'status',w.status); end if;
 if p_decision='paid' then
   update private.referral_wallet_transactions set status='paid' where withdrawal_id=w.id and entry_type='withdrawal';
   update private.referral_wallets set pending_minor=pending_minor-w.amount_minor,updated_at=now()
   where user_id=w.user_id and currency=w.currency;
   update private.referral_withdrawals set status='paid',admin_notes=left(p_notes,500),reviewed_at=now(),paid_at=now() where id=w.id;
 else
   update private.referral_wallet_transactions set status='rejected' where withdrawal_id=w.id and entry_type='withdrawal';
   update private.referral_wallets set pending_minor=pending_minor-w.amount_minor,available_minor=available_minor+w.amount_minor,updated_at=now()
   where user_id=w.user_id and currency=w.currency;
   update private.referral_withdrawals set status='rejected',admin_notes=left(p_notes,500),reviewed_at=now() where id=w.id;
   insert into private.referral_wallet_transactions(user_id,currency,amount_minor,entry_type,description)
   values(w.user_id,w.currency,w.amount_minor,'withdrawal_reversal','Rejected Spenda withdrawal returned to available balance');
 end if;
 return jsonb_build_object('ok',true,'status',p_decision);
end $$;
revoke all on function private.award_referral_payment(uuid) from public,anon,authenticated;
revoke all on function private.create_referral_withdrawal(uuid,text,bigint) from public,anon,authenticated;
revoke all on function private.review_referral_withdrawal(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function private.award_referral_payment(uuid) to service_role;
grant execute on function private.create_referral_withdrawal(uuid,text,bigint) to service_role;
grant execute on function private.review_referral_withdrawal(uuid,uuid,text,text) to service_role;

-- Reconcile referral earnings proportionally when a successful payment is refunded.
create or replace function private.reverse_referral_reward_on_refund()
returns trigger language plpgsql set search_path = '' as $$
declare v_payment private.payments%rowtype; v_reward bigint; v_refunded bigint; v_already bigint; v_target bigint; v_delta bigint; v_referrer uuid;
begin
 if new.status <> 'succeeded' or old.status = 'succeeded' then return new; end if;
 select * into v_payment from private.payments where id=new.payment_id;
 if not found or v_payment.amount_minor <= 0 then return new; end if;
 select user_id,amount_minor into v_referrer,v_reward from private.referral_wallet_transactions
 where payment_id=v_payment.id and entry_type='reward' order by created_at asc limit 1;
 if v_referrer is null or v_reward is null then return new; end if;
 select coalesce(sum(amount_minor),0) into v_refunded from private.refunds
 where payment_id=v_payment.id and status='succeeded';
 select coalesce(sum(abs(amount_minor)),0) into v_already from private.referral_wallet_transactions
 where payment_id=v_payment.id and entry_type='refund_reversal';
 v_target := least(v_reward, floor(v_reward::numeric * least(v_refunded,v_payment.amount_minor)::numeric / v_payment.amount_minor)::bigint);
 v_delta := greatest(0,v_target-v_already);
 if v_delta > 0 then
   insert into private.referral_wallet_transactions(user_id,payment_id,currency,amount_minor,entry_type,description)
   values(v_referrer,v_payment.id,v_payment.currency,-v_delta,'refund_reversal','Referral reward reversed proportionally after customer refund');
   update private.referral_wallets set available_minor=available_minor-v_delta,updated_at=now()
   where user_id=v_referrer and currency=v_payment.currency;
 end if;
 return new;
end $$;
drop trigger if exists referral_reward_refund_reversal on private.refunds;
create trigger referral_reward_refund_reversal
after update of status on private.refunds
for each row execute function private.reverse_referral_reward_on_refund();
revoke all on function private.reverse_referral_reward_on_refund() from public,anon,authenticated;
