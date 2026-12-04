create or replace function private.complete_pages_address_renewal(
  p_domain_order_id uuid,
  p_payment_id uuid,
  p_owner_id uuid,
  p_verified_transaction_id bigint default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v record;
  v_now timestamptz := clock_timestamp();
  v_next_expiry timestamptz;
begin
  select
    dord.id,
    dord.domain_id,
    dord.domain_name,
    dord.status as domain_order_status,
    dord.price_snapshot,
    pay.id as payment_id,
    pay.status as payment_status,
    pay.provider,
    pay.provider_reference,
    pay.is_test,
    pay.order_id,
    ord.customer_id,
    dom.expires_at
  into v
  from private.domain_orders as dord
  join private.payments as pay
    on pay.id = dord.paystack_payment_id
   and pay.id = p_payment_id
   and pay.provider_reference = dord.paystack_reference
  join private.orders as ord
    on ord.id = pay.order_id
   and ord.id = dord.order_id
  join private.external_domains as dom
    on dom.id = dord.domain_id
  where dord.id = p_domain_order_id
    and dord.customer_id = p_owner_id
    and dom.owner_id = p_owner_id
    and dord.order_type = 'renewal'
  for update of dord, pay, ord, dom;

  if not found then
    raise exception 'Renewal order, payment, or address could not be verified.';
  end if;

  if v.price_snapshot ->> 'internal_pages_address' is distinct from 'true' then
    raise exception 'This is not a DEVPAGES address renewal.';
  end if;

  if v.provider <> 'paystack' or v.is_test is true or v.customer_id <> p_owner_id then
    raise exception 'This renewal payment is not eligible for live processing.';
  end if;

  if v.domain_order_status = 'completed' and v.payment_status = 'succeeded' then
    return jsonb_build_object(
      'ok', true,
      'already_processed', true,
      'domain_order_id', v.id,
      'domain_name', v.domain_name,
      'expires_at', v.expires_at
    );
  end if;

  if v.domain_order_status <> 'renewal_pending'
     or v.payment_status not in ('pending', 'initialized', 'succeeded') then
    raise exception 'This renewal is not in a payable state.';
  end if;

  v_next_expiry := greatest(coalesce(v.expires_at, v_now), v_now) + interval '30 days';

  update private.payments
     set status = 'succeeded',
         provider_transaction_id = coalesce(p_verified_transaction_id, provider_transaction_id),
         settled_at = coalesce(settled_at, v_now),
         callback_verified_at = v_now
   where id = p_payment_id;

  update private.orders
     set status = 'paid',
         paid_at = coalesce(paid_at, v_now)
   where id = v.order_id;

  update private.external_domains
     set expires_at = v_next_expiry,
         status = 'active'
   where id = v.domain_id
     and owner_id = p_owner_id;

  update private.domain_orders
     set status = 'completed',
         completed_at = v_now,
         due_at = v_next_expiry,
         updated_at = v_now
   where id = v.id;

  insert into private.domain_renewal_events (
    domain_id, due_at, status, completed_at, notes
  ) values (
    v.domain_id,
    coalesce(v.expires_at, v_now),
    'renewed',
    v_now,
    'DEVPAGES 30-day renewal verified through Paystack reference ' || v.provider_reference
  );

  return jsonb_build_object(
    'ok', true,
    'already_processed', false,
    'domain_order_id', v.id,
    'domain_name', v.domain_name,
    'expires_at', v_next_expiry
  );
end;
$$;

revoke all on function private.complete_pages_address_renewal(uuid, uuid, uuid, bigint) from public, anon, authenticated;
grant usage on schema private to service_role;
grant execute on function private.complete_pages_address_renewal(uuid, uuid, uuid, bigint) to service_role;
