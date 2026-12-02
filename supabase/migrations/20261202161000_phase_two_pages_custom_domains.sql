-- Store Cloudflare Pages custom-domain validation and verification state.
alter table private.external_domains
  add column if not exists cloudflare_domain_id text,
  add column if not exists cloudflare_domain_status text,
  add column if not exists cloudflare_validation_data jsonb,
  add column if not exists cloudflare_verification_data jsonb,
  add column if not exists cloudflare_zone_tag text;
