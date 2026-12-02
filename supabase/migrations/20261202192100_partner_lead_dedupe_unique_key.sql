-- Unique nullable dedupe key lets CSV imports ignore duplicates atomically.
drop index if exists private.partner_leads_dedupe_key_uidx;
create unique index if not exists partner_leads_dedupe_key_uidx on private.partner_leads(dedupe_key);