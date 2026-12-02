# DEVPAGES
**Domain & Website Launch** — integrated platform rebuild.

## Development
```bash
npm install
npm run dev
npm run typecheck
npm run build
```

Configure only the browser-safe Supabase values in `.env`:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

Set these server-side secrets in Supabase Edge Function secrets for `platform-api` (never commit them or expose them in `VITE_*` variables):
- `BOOTSTRAP_ADMIN_EMAIL` — verified email allowed to claim the first administrator account; bootstrap succeeds once.
- `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` — Pages project creation, asset upload and deployment. The token needs Cloudflare Pages edit permissions.
- `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` — GitHub OAuth app credentials. Set its callback URL to `<DEVPAGES_APP_URL>/auth/github/callback`.
- `GITHUB_OAUTH_STATE_SECRET` and `GITHUB_TOKEN_ENCRYPTION_KEY` — independent random secrets of at least 32 characters.
- `DEVPAGES_APP_URL` — canonical app origin used for the GitHub OAuth callback (for example, `https://devpages.pages.dev`).

Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` belong in the browser `.env`.

## Approved operating rules
- Public customer registration; developers invited by admins only. One account can hold multiple roles.
- Cloudflare Pages only; GitHub repository connection and ZIP upload. ZIP first, followed by individual-file updates.
- DEVPAGES centrally manages `.pages.dev` addresses. Hostinger is the external registrar workflow; domain registration and renewals are manual. Cloudflare Pages custom-domain attachment and DNS verification are managed from the DEVPAGES domain centre.
- Hosting billing is monthly or annual. Seven-day grace period after failed payment, then suspend while preserving website data; restore after payment.
- NGN and USD supported separately. One currency per order, with no silent conversion. Paystack is intended, subject to account capability verification.
- Clients pay developers directly. Developers record client payments and remit the agreed percentage or fixed amount under their agreement; administrators confirm receipt. No commissions or payout-request system.
- Public/private PostgreSQL schemas, RLS, private server-side operations, admin-controlled pricing snapshots and an immutable double-entry ledger.
- Customer support through WhatsApp and email.

## Current state
See [implementation status](docs/IMPLEMENTATION_STATUS.md) and [integrated acceptance plan](docs/ACCEPTANCE_TEST_PLAN.md). Phases 1 and 2 implementation is complete: core identity and roles, website projects, ZIP/GitHub source workflows, Cloudflare Pages deployments, deployment history and custom-domain management. Provider credentials must be configured before live customer operations; full integrated acceptance testing remains scheduled for Phase 5.

The `main` branch is the working implementation branch. The connected Cloudflare Pages project is configured for automatic production builds from `main`, so commits can trigger that integration. Do not treat this as a separate manual release. Customer site deployments, Hostinger registrations and live payments are not initiated by code changes.
