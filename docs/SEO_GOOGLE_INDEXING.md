# DEVPAGES SEO & Google Indexing

## Scope
SEO configuration is project-scoped. Customer and developer dashboards must only expose projects the signed-in user owns or is assigned to. The platform API (service role) is the only writer/reader for the SEO tables.

## Foundation delivered by migration
- project_seo_settings: business identity, title/description, canonical host, robots policy, Search Console property/verification state, sitemap submission state.
- project_seo_pages: per-URL title/description/canonical/indexability and last-known URL Inspection status.
- RLS enabled; direct anon/authenticated access revoked; service_role only.
- No Google OAuth tokens or secrets are stored in these project tables.

## Delivery phases
1. SEO foundation — migration and secure project-scoped records.
2. SEO dashboard — settings editor, detected public hostname(s), sitemap/robots health, page list.
3. Public SEO output — emit valid sitemap.xml, robots.txt, canonical tags and JSON-LD for the actual deployed host; exclude preview URLs and noindex pages.
4. Search Console connection — OAuth consent and secure token storage in Supabase Vault; verify domain properties via DNS or URL-prefix properties via supported verification; submit sitemap.
5. Monitoring — URL Inspection API status and crawl/index coverage display, with rate limits and clear timestamps.

## Important Google constraints
- Sitemap submission is a discovery hint, not a guarantee of indexing or ranking.
- Use Search Console APIs for ordinary business sites. Do not use Google's Indexing API as a general-purpose URL submission endpoint; it is limited to eligible job-posting and livestream content.
- A pages.dev hostname is not owned by an individual DEVPAGES customer at the parent-domain level. Support URL-prefix Search Console properties for individual pages.dev sites unless Google verification confirms another supported method. Custom domains can use domain-property DNS verification.
- Never promise first-page placement or instant indexing.

## Release gate
Do not expose a Submit to Google action until OAuth credentials, secure token storage, the Search Console property verification flow, sitemap endpoint, and per-user authorization are implemented and tested.
