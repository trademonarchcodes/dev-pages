create unique index if not exists refunds_one_pending_per_payment_uidx
  on private.refunds(payment_id) where status='pending';

create or replace function private.process_paystack_refund(
  p_refund_reference text, p_transaction_reference text, p_amount_minor bigint
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r private.refunds%rowtype; p private.payments%rowtype;
  v_deferred uuid; v_cash uuid; v_entry uuid; v_total bigint; v_subscription_id uuid;
begin
  select rf.* into r
  from private.refunds rf
  left join private.payments pay on pay.id=rf.payment_id
  where (p_refund_reference is not null and rf.provider_reference=p_refund_reference)
     or (p_transaction_reference is not null and pay.provider_reference=p_transaction_reference
         and rf.amount_minor=p_amount_minor and rf.status='pending')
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
  return jsonb_build_object('ok',true,'refund_id',r.id,'refunded_total_minor',v_total);
end;
$$;
revoke all on function private.process_paystack_refund(text,text,bigint) from public,anon,authenticated;
grant execute on function private.process_paystack_refund(text,text,bigint) to service_role;