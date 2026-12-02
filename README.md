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

Set `BOOTSTRAP_ADMIN_EMAIL` in Supabase Edge Function secrets to the email address that will own the first administrator account. Confirm that email before using **Initialize first administrator** in account settings. The bootstrap can succeed only once. Other server secrets belong in Supabase Edge Function secrets and must never be committed or exposed in `VITE_*` variables.

## Approved operating rules
- Public customer registration; developers invited by admins only. One account can hold multiple roles.
- Cloudflare Pages only; GitHub repository connection and ZIP upload. ZIP first, followed by individual-file updates.
- DEVPAGES centrally manages `.pages.dev` addresses. Hostinger is intended for external domains, subject to API/account validation. Domain renewals are manual.
- Hosting billing is monthly or annual. Seven-day grace period after failed payment, then suspend while preserving website data; restore after payment.
- NGN and USD supported separately. One currency per order, with no silent conversion. Paystack is intended, subject to account capability verification.
- Clients pay developers directly. Developers record client payments and remit the agreed percentage or fixed amount under their agreement; administrators confirm receipt. No commissions or payout-request system.
- Public/private PostgreSQL schemas, RLS, private server-side operations, admin-controlled pricing snapshots and an immutable double-entry ledger.
- Customer support through WhatsApp and email.

## Current state
See [implementation status](docs/IMPLEMENTATION_STATUS.md) and [integrated acceptance plan](docs/ACCEPTANCE_TEST_PLAN.md). Phase 1 core identity, database permissions, account recovery, profiles, role switching and the guarded administrator bootstrap are implemented. Later phases are still in progress.

The `main` branch is the working implementation branch. Cloudflare production publishing, external domain purchases and live payments are separate release actions and have not been triggered.
