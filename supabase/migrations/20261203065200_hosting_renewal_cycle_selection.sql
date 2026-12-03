create or replace function private.process_paystack_success(p_reference text,p_provider_transaction_id bigint,p_amount_minor bigint,p_currency text,p_fee_minor bigint default 0)
returns jsonb language plpgsql set search_path to ''
as $function$
declare
  v_payment private.payments%rowtype; v_subscription private.hosting_subscriptions%rowtype; v_plan private.hosting_plans%rowtype;
  v_target_plan_id uuid; v_cash uuid; v_fee uuid; v_deferred uuid; v_entry uuid; v_period_start timestamptz; v_end timestamptz;
begin
  select * into v_payment from private.payments where provider='paystack' and provider_reference=p_reference for update;
  if not found then raise exception 'Payment reference not found'; end if;
  if v_payment.amount_minor <> p_amount_minor or v_payment.currency <> p_currency then raise exception 'Verified Paystack amount or currency does not match the order'; end if;
  if v_payment.status='succeeded' then return jsonb_build_object('ok',true,'already_processed',true,'payment_id',v_payment.id); end if;
  if v_payment.status not in ('initialized','pending') then raise exception 'Payment is not eligible for settlement'; end if;
  if p_fee_minor < 0 or p_fee_minor >= p_amount_minor then raise exception 'Invalid provider fee'; end if;
  select * into v_subscription from private.hosting_subscriptions where order_id=v_payment.order_id for update;
  if not found then raise exception 'Hosting subscription for order not found'; end if;
  select (oi.price_snapshot->>'plan_id')::uuid into v_target_plan_id from private.order_items oi where oi.order_id=v_payment.order_id and oi.price_snapshot ? 'plan_id' order by oi.id desc limit 1;
  if v_target_plan_id is null then v_target_plan_id:=v_subscription.plan_id; end if;
  select * into v_plan from private.hosting_plans where id=v_target_plan_id and active=true;
  if not found then raise exception 'Selected hosting renewal plan is unavailable'; end if;
  if v_plan.currency <> p_currency then raise exception 'Selected hosting plan currency does not match payment'; end if;
  select id into v_cash from private.financial_accounts where code='PAYSTACK_CASH' and currency=p_currency and active;
  select id into v_fee from private.financial_accounts where code='PAYSTACK_FEES' and currency=p_currency and active;
  select id into v_deferred from private.financial_accounts where code='HOSTING_DEFERRED' and currency=p_currency and active;
  if v_cash is null or v_fee is null or v_deferred is null then raise exception 'Financial accounts are not initialized'; end if;
  insert into private.journal_entries(reference,description,currency,status,source_type,source_id) values ('paystack-payment:'||v_payment.id,'Hosting payment settlement',p_currency,'draft','payment',v_payment.id) returning id into v_entry;
  if p_amount_minor-p_fee_minor > 0 then insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency) values(v_entry,v_cash,'debit',p_amount_minor-p_fee_minor,p_currency); end if;
  if p_fee_minor > 0 then insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency) values(v_entry,v_fee,'debit',p_fee_minor,p_currency); end if;
  insert into private.journal_lines(journal_entry_id,account_id,side,amount_minor,currency) values(v_entry,v_deferred,'credit',p_amount_minor,p_currency);
  update private.journal_entries set status='posted',posted_at=now() where id=v_entry;
  update private.payments set status='succeeded',provider_transaction_id=p_provider_transaction_id,provider_fee_minor=p_fee_minor,settled_at=now(),callback_verified_at=now() where id=v_payment.id;
  update private.orders set status='paid',paid_at=now() where id=v_payment.order_id;
  v_period_start:=greatest(coalesce(v_subscription.current_period_end,now()),now());
  v_end:=case when v_plan.interval='year' then v_period_start+interval '1 year' else v_period_start+interval '30 days' end;
  update private.hosting_subscriptions set plan_id=v_plan.id,status='active',current_period_start=v_period_start,current_period_end=v_end,next_payment_at=v_end,grace_ends_at=null,grace_started_at=null,suspended_at=null,failure_count=0,last_payment_id=v_payment.id where id=v_subscription.id;
  update public.website_projects set status='ready' where id=v_subscription.project_id and v_subscription.project_id is not null;
  insert into public.notifications(user_id,title,body,channel) select o.customer_id,'Hosting payment confirmed','Your DEVPAGES hosting payment has been confirmed. Your subscription is active until '||to_char(v_end at time zone 'UTC','YYYY-MM-DD')||'.','in_app' from private.orders o where o.id=v_payment.order_id;
  return jsonb_build_object('ok',true,'payment_id',v_payment.id,'subscription_id',v_subscription.id,'project_id',v_subscription.project_id,'period_end',v_end,'plan_id',v_plan.id,'interval',v_plan.interval);
end;
$function$;

create or replace function private.process_test_hosting_payment(p_reference text,p_customer_id uuid)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  v_payment private.payments%rowtype; v_order private.orders%rowtype; v_subscription private.hosting_subscriptions%rowtype; v_plan private.hosting_plans%rowtype;
  v_target_plan_id uuid; v_start timestamptz; v_end timestamptz;
begin
  select * into v_payment from private.payments where provider='test' and provider_reference=p_reference and is_test=true for update;
  if not found then raise exception 'Test payment reference not found'; end if;
  select * into v_order from private.orders where id=v_payment.order_id for update;
  if not found or v_order.customer_id<>p_customer_id then raise exception 'Test payment does not belong to this account'; end if;
  if v_payment.status='succeeded' then return jsonb_build_object('ok',true,'already_processed',true,'payment_id',v_payment.id); end if;
  if v_payment.status not in ('initialized','pending') then raise exception 'Test payment is not eligible for settlement'; end if;
  select * into v_subscription from private.hosting_subscriptions where order_id=v_payment.order_id for update;
  if not found then raise exception 'Hosting subscription for order not found'; end if;
  select (oi.price_snapshot->>'plan_id')::uuid into v_target_plan_id from private.order_items oi where oi.order_id=v_payment.order_id and oi.price_snapshot ? 'plan_id' order by oi.id desc limit 1;
  if v_target_plan_id is null then v_target_plan_id:=v_subscription.plan_id; end if;
  select * into v_plan from private.hosting_plans where id=v_target_plan_id and active=true;
  if not found then raise exception 'Selected hosting renewal plan is unavailable'; end if;
  if v_plan.currency <> v_payment.currency then raise exception 'Selected hosting plan currency does not match payment'; end if;
  v_start:=greatest(coalesce(v_subscription.current_period_end,now()),now());
  v_end:=case when v_plan.interval='year' then v_start+interval '1 year' else v_start+interval '30 days' end;
  update private.payments set status='succeeded',provider_transaction_id=null,provider_fee_minor=0,settled_at=now(),callback_verified_at=now() where id=v_payment.id;
  update private.orders set status='paid',paid_at=now() where id=v_order.id;
  update private.hosting_subscriptions set plan_id=v_plan.id,status='active',current_period_start=v_start,current_period_end=v_end,next_payment_at=v_end,grace_ends_at=null,grace_started_at=null,suspended_at=null,failure_count=0,last_payment_id=v_payment.id where id=v_subscription.id;
  if v_subscription.project_id is not null then update public.website_projects set status='ready' where id=v_subscription.project_id and owner_id=p_customer_id; end if;
  insert into public.notifications(user_id,title,body,channel) values(p_customer_id,'Hosting payment confirmed','Your DEVPAGES hosting payment has been confirmed. Your subscription is active until '||to_char(v_end at time zone 'UTC','YYYY-MM-DD')||'.','in_app');
  return jsonb_build_object('ok',true,'payment_id',v_payment.id,'subscription_id',v_subscription.id,'project_id',v_subscription.project_id,'period_end',v_end,'plan_id',v_plan.id,'interval',v_plan.interval,'test',true);
end;
$function$;
