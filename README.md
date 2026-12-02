# DEVPAGES

**Your domain. Your pages. Your choice.**

DEVPAGES is a managed website-hosting platform built around Cloudflare Pages addresses (`name.pages.dev`), with member accounts, website publishing, domain management, billing and developer profiles.

## Platform features

- Public site: name discovery, pricing, product information and help.
- Member accounts: Supabase sign-up, sign-in and password recovery.
- Members Dashboard: website addresses, publishing, hosting status, Domain Centre, developer profile and payment history.
- Website publishing: members upload a ZIP containing a top-level `index.html`; DEVPAGES publishes the files to the assigned Cloudflare Pages project.
- Hosting: DEVPAGES-managed Cloudflare accounts and Pages projects.
- Billing: Paystack setup/renewal payments when configured; internal account credits are tracked separately from external customer payments.
- Custom domains: Hostinger registrar and Cloudflare DNS integration when the required credentials and provider access are configured.
- Developer profiles: public developer identity, optional avatar and optional attribution on published sites.
- Partner Programme: currently paused; partner routes are retained for controlled maintenance and future reactivation.

## Architecture and data ownership

- **Cloudflare Pages** serves the static site and runs the Pages Functions API in `functions/`.
- **Supabase Auth** is the identity provider. The Supabase Auth user UUID is the canonical member ID.
- **Supabase Postgres** stores developer profiles. The `developer_profiles.id` field references `auth.users.id`; Row Level Security protects profile updates.
- **Cloudflare D1** stores managed website addresses, setup/renewal payment records, custom-domain orders, hosting-account assignments and operational records.
- **Cloudflare Pages** hosts each member's published website project.
- **Paystack** verifies external NGN payments when live/test credentials are configured.
- **Hostinger** handles registrar operations when its API credential is configured.

Every member API must verify the bearer token with Supabase Auth and use the verified `user.id` for member-owned D1 reads and writes. Never trust a client-supplied `user_id`. Never merge records across accounts by email or by display name.

The current website-hosting source of truth is `managed_domains`; setup/renewal payments are in `domain_payments`; registrar purchases are in `domain_orders`. Older tables such as `sites`, `subscriptions` and `payments` are retained in the D1 database for legacy compatibility and must not be treated as populated current records unless their data is explicitly migrated and verified.

## Local regression tests

Run the member dashboard regression tests with Node.js 20 or later:

```bash
node --test tests/*.test.mjs
```

The tests cover shared member-session recovery and payment accounting, including the rule that internal credits and simulated test rows must not be reported as money collected from customers.

## Cloudflare Pages deployment

- Repository: `trademonarchcodes/dev-pages`
- Production branch: `main`
- Build command: none
- Output directory: repository root
- Production URL: https://devpagesdomain.pages.dev

The production and preview Pages environments use separate D1 bindings. Keep their database IDs and secrets configured in Cloudflare Pages settings. Required integrations must be configured as server-side secrets; never place Cloudflare, Paystack, Hostinger or Supabase service-role secrets in browser code.

## Operational safety

- Do not fabricate member, website, domain or payment records.
- Do not delete or recreate production D1 tables to repair a dashboard display problem.
- Preserve Paystack webhook verification and idempotency.
- Preserve member ownership checks on every protected API.
- Treat a Cloudflare Pages project with no successful deployment as **not yet published**; do not show a misleading live-site link.
- Report unavailable provider connections and genuinely empty accounts separately.