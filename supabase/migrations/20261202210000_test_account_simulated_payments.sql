alter table private.orders add column if not exists is_test boolean not null default false;
alter table private.payments add column if not exists is_test boolean not null default false;
alter table private.developer_partner_applications add column if not exists is_test boolean not null default false;
alter table private.refunds add column if not exists is_test boolean not null default false;
alter table private.client_payment_records add column if not exists is_test boolean not null default false;

comment on column private.orders.is_test is 'True for isolated DEVPAGES test-account orders; never present as production revenue.';
comment on column private.payments.is_test is 'True for simulated payments created by the allowlisted test account; not real provider money.';
comment on column private.developer_partner_applications.is_test is 'True for simulated Developer Partner application payments.';
comment on column private.refunds.is_test is 'True when refund record belongs to a simulated test payment.';
comment on column private.client_payment_records.is_test is 'True for simulated client payment records created by the allowlisted test account.';

create or replace function private.process_test_hosting_payment(
  p_reference text,
  p_customer_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment private.payments%rowtype;
  v_order private.orders%rowtype;
  v_subscription private.hosting_subscriptions%rowtype;
  v_plan private.hosting_plans%rowtype;
  v_start timestamptz;
  v_end timestamptz;
begin
  select * into v_payment
  from private.payments
  where provider = 'test' and provider_reference = p_reference and is_test = true
  for update;
  if not found then raise exception 'Test payment reference not found'; end if;

  select * into v_order from private.orders where id = v_payment.order_id for update;
  if not found or v_order.customer_id <> p_customer_id then
    raise exception 'Test payment does not belong to this account';
  end if;
  if v_payment.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'already_processed', true, 'payment_id', v_payment.id);
  end if;
  if v_payment.status not in ('initialized','pending') then
    raise exception 'Test payment is not eligible for settlement';
  end if;

  select * into v_subscription from private.hosting_subscriptions
  where order_id = v_payment.order_id for update;
  if not found then raise exception 'Hosting subscription for order not found'; end if;
  select * into v_plan from private.hosting_plans where id = v_subscription.plan_id;
  if not found then raise exception 'Hosting plan not found'; end if;

  v_start := greatest(coalesce(v_subscription.current_period_end, now()), now());
  v_end := case when v_plan.interval = 'year'
    then v_start + interval '1 year'
    else v_start + interval '1 month' end;

  update private.payments
  set status = 'succeeded', provider_transaction_id = null,
      provider_fee_minor = 0, settled_at = now(), callback_verified_at = now()
  where id = v_payment.id;
  update private.orders set status = 'paid', paid_at = now() where id = v_order.id;
  update private.hosting_subscriptions
  set status = 'active', current_period_start = v_start,
      current_period_end = v_end, next_payment_at = v_end,
      grace_ends_at = null, grace_started_at = null,
      suspended_at = null, failure_count = 0, last_payment_id = v_payment.id
  where id = v_subscription.id;

  if v_subscription.project_id is not null then
    update public.website_projects set status = 'ready'
    where id = v_subscription.project_id and owner_id = p_customer_id;
  end if;

  insert into public.notifications(user_id,title,body,channel)
  values (p_customer_id,'Hosting payment confirmed',
    'Your DEVPAGES hosting payment has been confirmed. Your subscription is active until ' ||
    to_char(v_end at time zone 'UTC','YYYY-MM-DD') || '.','in_app');

  return jsonb_build_object('ok',true,'payment_id',v_payment.id,
    'subscription_id',v_subscription.id,'period_end',v_end,'test',true);
end;
$$;

revoke all on function private.process_test_hosting_payment(text,uuid) from public, anon, authenticated;
grant execute on function private.process_test_hosting_payment(text,uuid) to service_role;
