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
- `PAYSTACK_SECRET_KEY` — server-only Paystack secret key (start with a test key).
- `PAYSTACK_WEBHOOK_SECRET` — Paystack webhook signing secret (`whsec_...`); legacy signature transition is supported.
- `PAYSTACK_ENABLED_CURRENCIES` — comma-separated currencies enabled on the merchant account. Defaults to `NGN`; add `USD` only after Paystack confirms USD capability.
- `BILLING_CRON_SECRET` — independent random secret of at least 32 characters for scheduled `billing-maintenance`.

Set the Paystack dashboard webhook URL to `https://xkkczzhjffocfywjlukr.supabase.co/functions/v1/paystack-webhook`. Configure a daily Supabase scheduled invocation of `billing-maintenance` with the `x-devpages-cron-secret` header set to `BILLING_CRON_SECRET`. The job starts the seven-day grace period when a paid period ends and suspends only after grace expires; it never deletes website data. Monthly and annual renewals are initiated by customers through checkout, not automatic card charges.

Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` belong in the browser `.env`.

## Approved operating rules
- Public customer registration; Developer Partners are invited by administrators. There is one Developer Partner role, not separate developer and partner roles. Legacy partner-role accounts are migrated to developer.
- Cloudflare Pages only; GitHub repository connection and ZIP upload. ZIP first, followed by individual-file updates.
- DEVPAGES centrally manages `.pages.dev` addresses. Hostinger is the external registrar workflow; domain registration and renewals are manual. Cloudflare Pages custom-domain attachment and DNS verification are managed from the DEVPAGES domain centre.
- Hosting billing is monthly or annual. Seven-day grace period after failed payment, then suspend while preserving website data; restore after payment.
- NGN and USD supported separately. One currency per order, with no silent conversion. Paystack is intended, subject to account capability verification.
- Clients pay Developer Partners directly. Developer Partners use DEVPAGES to receive leads, register prospects, record client/project activity and client payments, then remit the agreed percentage or fixed amount under their agreement; administrators confirm receipt. Domain purchases for those client projects should be routed through DEVPAGES. No commissions or payout-request system.
- Public/private PostgreSQL schemas, RLS, private server-side operations, admin-controlled pricing snapshots and an immutable double-entry ledger.
- Customer and Developer Partner support through WhatsApp +2349135424851 and devlyonofficial@gmail.com.

## Current state
See [implementation status](docs/IMPLEMENTATION_STATUS.md), [Phase 3 operations and provider setup](docs/PHASE3_OPERATIONS.md), [Phase 4 Developer Partner operations](docs/PHASE4_OPERATIONS.md), and [integrated acceptance plan](docs/ACCEPTANCE_TEST_PLAN.md). Phases 1–3 implementation is complete. Phase 4 dashboard work is in progress: customer and admin workspaces, the unified Developer Partner workspace, assigned client projects, lead pipeline, unread notifications and support contacts are implemented; Phase 4 dashboard implementation is complete; Phase 5 integrated acceptance testing remains. Paystack credentials, merchant currency verification and the daily billing schedule still need secure configuration; full integrated acceptance testing remains scheduled for Phase 5.

The `main` branch is the working implementation branch. The connected Cloudflare Pages project is configured for automatic production builds from `main`, so commits can trigger that integration. Do not treat this as a separate manual release. Customer site deployments, Hostinger registrations and live payments are not initiated by code changes.
