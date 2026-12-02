create or replace function private.assert_journal_entry_balanced()
returns trigger language plpgsql set search_path = '' as $$
declare
  line_count bigint;
  debit_total numeric;
  credit_total numeric;
  currencies_match boolean;
begin
  if NEW.status <> 'posted' then return NEW; end if;
  select count(*),
    coalesce(sum(amount_minor) filter (where side='debit'),0),
    coalesce(sum(amount_minor) filter (where side='credit'),0),
    coalesce(bool_and(currency=NEW.currency),false)
  into line_count,debit_total,credit_total,currencies_match
  from private.journal_lines where journal_entry_id=NEW.id;
  if line_count < 2 or debit_total <> credit_total or not currencies_match then
    raise exception 'Journal entry % is not balanced in its declared currency',NEW.reference;
  end if;
  return NEW;
end;
$$;
revoke all on function private.assert_journal_entry_balanced() from public,anon,authenticated;
drop trigger if exists journal_entries_balance_check on private.journal_entries;
create constraint trigger journal_entries_balance_check
after insert or update of status on private.journal_entries
deferrable initially deferred
for each row execute function private.assert_journal_entry_balanced();