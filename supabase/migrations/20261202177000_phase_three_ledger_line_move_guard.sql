create or replace function private.prevent_posted_journal_mutation()
returns trigger language plpgsql set search_path = '' as $$
declare old_status text; new_status text;
begin
  if TG_TABLE_NAME = 'journal_entries' then
    if OLD.status = 'posted' then
      raise exception 'Posted journal entries are immutable; create a reversal instead';
    end if;
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  select status into old_status from private.journal_entries where id=OLD.journal_entry_id;
  if old_status='posted' then raise exception 'Lines belonging to posted journal entries are immutable'; end if;
  if TG_OP='DELETE' then return OLD; end if;
  select status into new_status from private.journal_entries where id=NEW.journal_entry_id;
  if new_status='posted' then raise exception 'Lines cannot be moved into posted journal entries'; end if;
  return NEW;
end;
$$;