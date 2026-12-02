-- Unique nullable dedupe key lets CSV imports ignore duplicates atomically.
create unique index if not exists partner_leads_dedupe_key_uidx on private.partner_leads(dedupe_key);