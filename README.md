# DEVPAGES
Domain & Website Launch — complete platform rebuild.

This branch is the isolated rebuild workspace. Production `main` is untouched.

## Stack
- React + TypeScript + Vite
- Tailwind CSS (to be configured in the UI implementation phase)
- Supabase Auth, PostgreSQL, Storage and Edge Functions
- Cloudflare Pages
- Paystack (NGN/USD)
- Hostinger domain API (subject to account/API validation)

## Status
Initial application scaffold committed. This is not yet a complete or production-ready platform.

## Approved rules
- Customers register publicly; developer access is invitation-only.
- One account can hold multiple roles.
- Cloudflare Pages is the website hosting platform.
- Website creation via GitHub repository or ZIP upload; individual-file updates follow.
- Central DEVPAGES-managed `.pages.dev` allocations.
- External domains via Hostinger, after API validation.
- Domain renewals are manual.
- Hosting is monthly or annual; unpaid subscriptions enter a seven-day grace period, then suspend while preserving data.
- NGN and USD at launch; one currency per order.
- Paystack checkout.
- Clients pay developers directly. Developers record client payments and remit an agreed percentage or fixed amount to DEVPAGES; admins confirm receipt.
- No developer commission or developer payout-request system.
- Public/private database schemas, RLS and an immutable double-entry ledger.
- Customer support via WhatsApp and email.

## Safety
No Supabase SQL or configuration has been applied. No provider secrets belong in this repository. Do not deploy to production until full integration testing and explicit release approval.
