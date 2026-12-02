# DEVPAGES
**Domain & Website Launch** — integrated rebuild in progress.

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

Server-side provider credentials belong in Supabase Edge Function secrets and must never be placed in `VITE_*` variables or committed.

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
See [implementation status](docs/IMPLEMENTATION_STATUS.md) and [integrated acceptance plan](docs/ACCEPTANCE_TEST_PLAN.md). Supabase schema/auth/storage and the first server-side role and remittance workflows are connected. Website deployment, GitHub authorization, billing providers, domains, subscriptions, ledger posting and integrated tests remain incomplete.

This isolated rebuild lives on `devpages-rebuild`. Production `main` is untouched. No production deployment, external domain purchase or live payment has been triggered.
