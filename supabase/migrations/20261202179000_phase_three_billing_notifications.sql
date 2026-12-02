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
  v_entry uuid; v_period_start timestamptz; v_end timestamptz;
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
  if v_payment.status not in ('initialized','pending') then raise exception 'Payment is not eligible for settlement'; end if;
  if p_fee_minor < 0 or p_fee_minor >= p_amount_minor then raise exception 'Invalid provider fee'; end if;
  select * into v_subscription from private.hosting_subscriptions where order_id=v_payment.order_id for update;
  if not found then raise exception 'Hosting subscription for order not found'; end if;
  select * into v_plan from private.hosting_plans where id=v_subscription.plan_id;
  if not found then raise exception 'Hosting plan not found'; end if;
  select id into v_cash from private.financial_accounts where code='PAYSTACK_CASH' and currency=p_currency and active;
  select id into v_fee from private.financial_accounts where code='PAYSTACK_FEES' and currency=p_currency and active;
  select id into v_deferred from private.financial_accounts where code='HOSTING_DEFERRED' and currency=p_currency and active;
  if v_cash is null or v_fee is null or v_deferred is null then raise exception 'Financial accounts are not initialized'; end if;

  insert into private.journal_entries(reference,description,currency,status,source_type,source_id)
    values ('paystack-payment:'||v_payment.id,'Hosting payment settlement',p_currency,'draft','payment',v_payment.id)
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
  v_period_start := greatest(coalesce(v_subscription.current_period_end,now()),now());
  v_end := case when v_plan.interval='year' then v_period_start+interval '1 year' else v_period_start+interval '1 month' end;
  update private.hosting_subscriptions set status='active',current_period_start=v_period_start,
    current_period_end=v_end,next_payment_at=v_end,grace_ends_at=null,grace_started_at=null,
    suspended_at=null,failure_count=0,last_payment_id=v_payment.id
    where id=v_subscription.id;
  update public.website_projects set status='ready' where id=v_subscription.project_id and v_subscription.project_id is not null;
  insert into public.notifications(user_id,title,body,channel)
    select o.customer_id,'Hosting payment confirmed','Your DEVPAGES hosting payment has been confirmed. Your subscription is active until '||to_char(v_end at time zone 'UTC','YYYY-MM-DD')||'.','in_app'
    from private.orders o where o.id=v_payment.order_id;
  return jsonb_build_object('ok',true,'payment_id',v_payment.id,'subscription_id',v_subscription.id,'period_end',v_end);
end;
$$;
revoke all on function private.process_paystack_success(text,bigint,bigint,text,bigint) from public,anon,authenticated;
grant execute on function private.process_paystack_success(text,bigint,bigint,text,bigint) to service_role;

create or replace function private.process_paystack_refund(
  p_refund_reference text, p_transaction_reference text, p_amount_minor bigint
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r private.refunds%rowtype; p private.payments%rowtype;
  v_deferred uuid; v_cash uuid; v_entry uuid; v_total bigint; v_subscription_id uuid;
begin
  select rf.* into r from private.refunds rf left join private.payments pay on pay.id=rf.payment_id
  where (p_refund_reference is not null and rf.provider_reference=p_refund_reference)
     or (p_transaction_reference is not null and pay.provider_reference=p_transaction_reference and rf.amount_minor=p_amount_minor and rf.status='pending')
  order by rf.created_at asc limit 1 for update of rf;
  if not found then return jsonb_build_object('ok',true,'ignored',true); end if;
  if r.status='succeeded' then return jsonb_build_object('ok',true,'already_processed',true); end if;
  select * into p from private.payments where id=r.payment_id for update;
  if not found then raise exception 'Payment record for refund not found'; end if;
  select id into v_deferred from private.financial_accounts where code='HOSTING_DEFERRED' and currency=r.currency and active;
  select id into v_cash from private.financial_accounts where code='PAYSTACK_CASH' and currency=r.currency and active;
  if v_deferred is null or v_cash is null then raise exception 'Refund ledger accounts are not initialized'; end if;
  insert into private.journal_entries(reference,description,currency,status,source_type,source_id)
    values('paystack-refund:'||r.id,'Paystack customer refund',r.currency,'draft','refund',r.id)
    on conflict(reference) do nothing returning id into v_entry;
  if v_entry is not null then
    insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency)
      values(v_entry,v_deferred,'debit',r.amount_minor,r.currency),
            (v_entry,v_cash,'credit',r.amount_minor,r.currency);
    update private.journal_entries set status='posted',posted_at=now() where id=v_entry;
  end if;
  update private.refunds set status='succeeded' where id=r.id;
  select coalesce(sum(amount_minor),0) into v_total from private.refunds where payment_id=p.id and status='succeeded';
  if v_total >= p.amount_minor then
    update private.payments set status='refunded' where id=p.id;
    update private.orders set status='refunded' where id=p.order_id;
    select id into v_subscription_id from private.hosting_subscriptions where order_id=p.order_id;
    if v_subscription_id is not null then
      update private.hosting_subscriptions set status='cancelled',cancelled_at=now() where id=v_subscription_id;
      update public.website_projects set status='suspended' where id in (select project_id from private.hosting_subscriptions where id=v_subscription_id and project_id is not null);
    end if;
  else
    update private.orders set status='partially_refunded' where id=p.order_id;
  end if;
  insert into public.notifications(user_id,title,body,channel)
    select o.customer_id,'Refund processed','A refund of '||r.amount_minor::text||' minor units has been processed for your DEVPAGES order.','in_app'
    from private.orders o where o.id=p.order_id;
  return jsonb_build_object('ok',true,'refund_id',r.id,'refunded_total_minor',v_total);
end;
$$;
revoke all on function private.process_paystack_refund(text,text,bigint) from public,anon,authenticated;
grant execute on function private.process_paystack_refund(text,text,bigint) to service_role;