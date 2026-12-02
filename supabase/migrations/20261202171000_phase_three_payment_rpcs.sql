-- Phase 3 transactional helpers.
create unique index if not exists hosting_plans_code_currency_interval_uidx
  on private.hosting_plans(code,currency,"interval");
create unique index if not exists developer_remittances_one_active_per_payment_uidx
  on private.developer_remittances(payment_record_id)
  where payment_record_id is not null and status in ('submitted','confirmed');

create or replace function private.prevent_posted_journal_mutation()
returns trigger language plpgsql set search_path = '' as $$
declare entry_status text;
begin
  if TG_TABLE_NAME = 'journal_entries' then
    if OLD.status = 'posted' then
      raise exception 'Posted journal entries are immutable; create a reversal instead';
    end if;
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  select status into entry_status from private.journal_entries where id = OLD.journal_entry_id;
  if entry_status = 'posted' then
    raise exception 'Lines belonging to posted journal entries are immutable';
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end;
$$;

create or replace function private.process_paystack_success(
  p_reference text, p_provider_transaction_id bigint, p_amount_minor bigint,
  p_currency text, p_fee_minor bigint default 0
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_payment private.payments%rowtype;
  v_subscription private.hosting_subscriptions%rowtype;
  v_plan private.hosting_plans%rowtype;
  v_cash uuid; v_fee uuid; v_deferred uuid;
  v_entry uuid; v_end timestamptz;
begin
  select * into v_payment from private.payments
    where provider='paystack' and provider_reference=p_reference for update;
  if not found then raise exception 'Payment reference not found'; end if;
  if v_payment.amount_minor <> p_amount_minor or v_payment.currency <> p_currency then
    raise exception 'Verified Paystack amount or currency does not match the order';
  end if;
  if v_payment.status='succeeded' then
    return jsonb_build_object('ok',true,'already_processed',true,'payment_id',v_payment.id);
  end if;
  if v_payment.status not in ('initialized','pending') then
    raise exception 'Payment is not eligible for settlement';
  end if;
  if p_fee_minor < 0 or p_fee_minor >= p_amount_minor then raise exception 'Invalid provider fee'; end if;

  select * into v_subscription from private.hosting_subscriptions
    where order_id=v_payment.order_id for update;
  if not found then raise exception 'Hosting subscription for order not found'; end if;
  select * into v_plan from private.hosting_plans where id=v_subscription.plan_id;
  if not found then raise exception 'Hosting plan not found'; end if;

  select id into v_cash from private.financial_accounts where code='PAYSTACK_CASH' and currency=p_currency and active;
  select id into v_fee from private.financial_accounts where code='PAYSTACK_FEES' and currency=p_currency and active;
  select id into v_deferred from private.financial_accounts where code='HOSTING_DEFERRED' and currency=p_currency and active;
  if v_cash is null or v_fee is null or v_deferred is null then raise exception 'Financial accounts are not initialized'; end if;

  insert into private.journal_entries(reference,description,currency,status,source_type,source_id,created_by)
    values ('paystack-payment:'||v_payment.id,'Hosting payment settlement',p_currency,'draft','payment',v_payment.id,v_payment.id)
    returning id into v_entry;
  if p_amount_minor-p_fee_minor > 0 then
    insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency)
      values(v_entry,v_cash,'debit',p_amount_minor-p_fee_minor,p_currency);
  end if;
  if p_fee_minor > 0 then
    insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency)
      values(v_entry,v_fee,'debit',p_fee_minor,p_currency);
  end if;
  insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency)
    values(v_entry,v_deferred,'credit',p_amount_minor,p_currency);
  update private.journal_entries set status='posted',posted_at=now() where id=v_entry;

  update private.payments set status='succeeded',provider_transaction_id=p_provider_transaction_id,
    provider_fee_minor=p_fee_minor,settled_at=now(),callback_verified_at=now()
    where id=v_payment.id;
  update private.orders set status='paid',paid_at=now() where id=v_payment.order_id;
  v_end := case when v_plan.interval='year' then now()+interval '1 year' else now()+interval '1 month' end;
  update private.hosting_subscriptions set status='active',current_period_start=now(),
    current_period_end=v_end,next_payment_at=v_end,grace_ends_at=null,grace_started_at=null,
    suspended_at=null,failure_count=0,last_payment_id=v_payment.id
    where id=v_subscription.id;
  update public.website_projects set status='ready' where id=v_subscription.project_id and v_subscription.project_id is not null;
  return jsonb_build_object('ok',true,'payment_id',v_payment.id,'subscription_id',v_subscription.id,'period_end',v_end);
end;
$$;
revoke all on function private.process_paystack_success(text,bigint,bigint,text,bigint) from public,anon,authenticated;
grant execute on function private.process_paystack_success(text,bigint,bigint,text,bigint) to service_role;

create or replace function private.post_developer_client_payment(p_record_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r private.client_payment_records%rowtype; a private.developer_agreements%rowtype;
  v_receivable uuid; v_revenue uuid; v_entry uuid;
begin
  select * into r from private.client_payment_records where id=p_record_id;
  if not found then raise exception 'Client payment record not found'; end if;
  select * into a from private.developer_agreements where id=r.agreement_id;
  select id into v_receivable from private.financial_accounts where code='DEVELOPER_RECEIVABLE' and currency=r.currency and active;
  select id into v_revenue from private.financial_accounts where code='DEVELOPER_REMITTANCE_REVENUE' and currency=r.currency and active;
  if v_receivable is null or v_revenue is null then raise exception 'Developer ledger accounts are not initialized'; end if;
  insert into private.journal_entries(reference,description,currency,status,source_type,source_id)
    values('developer-client-payment:'||r.id,'Developer client payment remittance due',r.currency,'draft','client_payment',r.id)
    on conflict(reference) do nothing returning id into v_entry;
  if v_entry is not null then
    insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency)
      values(v_entry,v_receivable,'debit',r.remittance_due_minor,r.currency),
            (v_entry,v_revenue,'credit',r.remittance_due_minor,r.currency);
    update private.journal_entries set status='posted',posted_at=now() where id=v_entry;
  end if;
  return jsonb_build_object('ok',true,'journal_entry_id',v_entry);
end;
$$;
revoke all on function private.post_developer_client_payment(uuid) from public,anon,authenticated;
grant execute on function private.post_developer_client_payment(uuid) to service_role;

create or replace function private.confirm_developer_remittance(p_remittance_id uuid,p_admin_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r private.developer_remittances%rowtype; v_cash uuid; v_receivable uuid; v_entry uuid;
begin
  select * into r from private.developer_remittances where id=p_remittance_id for update;
  if not found then raise exception 'Remittance not found'; end if;
  if r.status='confirmed' then return jsonb_build_object('ok',true,'already_confirmed',true); end if;
  if r.status<>'submitted' then raise exception 'Remittance is not awaiting confirmation'; end if;
  select id into v_cash from private.financial_accounts where code='PAYSTACK_CASH' and currency=r.currency and active;
  select id into v_receivable from private.financial_accounts where code='DEVELOPER_RECEIVABLE' and currency=r.currency and active;
  if v_cash is null or v_receivable is null then raise exception 'Developer ledger accounts are not initialized'; end if;
  insert into private.journal_entries(reference,description,currency,status,source_type,source_id,created_by)
    values('developer-remittance:'||r.id,'Developer remittance received',r.currency,'draft','developer_remittance',r.id,p_admin_id)
    on conflict(reference) do nothing returning id into v_entry;
  if v_entry is not null then
    insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency)
      values(v_entry,v_cash,'debit',r.amount_minor,r.currency),
            (v_entry,v_receivable,'credit',r.amount_minor,r.currency);
    update private.journal_entries set status='posted',posted_at=now() where id=v_entry;
  end if;
  update private.developer_remittances set status='confirmed',confirmed_by=p_admin_id,confirmed_at=now()
    where id=r.id;
  return jsonb_build_object('ok',true,'journal_entry_id',v_entry);
end;
$$;
revoke all on function private.confirm_developer_remittance(uuid,uuid) from public,anon,authenticated;
grant execute on function private.confirm_developer_remittance(uuid,uuid) to service_role;
