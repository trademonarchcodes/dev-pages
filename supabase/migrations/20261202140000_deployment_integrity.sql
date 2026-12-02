-- DEVPAGES deployment and remittance integrity hardening
alter table private.client_payment_records
  add column if not exists remittance_due_minor bigint;

update private.client_payment_records c
set remittance_due_minor = case
  when a.remittance_type = 'fixed' then round(a.remittance_value)::bigint
  else round(c.amount_minor * a.remittance_value / 100)::bigint
end
from private.developer_agreements a
where c.agreement_id = a.id and c.remittance_due_minor is null;

create unique index if not exists developer_remittances_payment_record_uidx
  on private.developer_remittances(payment_record_id)
  where payment_record_id is not null;

create unique index if not exists deployments_one_active_per_project_uidx
  on private.deployments(project_id)
  where status in ('queued','uploading','building');

do $$
begin
  if not exists (select 1 from pg_constraint where conname='developer_agreements_remittance_value_check') then
    alter table private.developer_agreements
      add constraint developer_agreements_remittance_value_check
      check (remittance_value > 0 and (remittance_type <> 'percentage' or remittance_value <= 100));
  end if;
  if not exists (select 1 from pg_constraint where conname='developer_agreements_currency_check') then
    alter table private.developer_agreements
      add constraint developer_agreements_currency_check check (currency in ('NGN','USD'));
  end if;
end $$;
