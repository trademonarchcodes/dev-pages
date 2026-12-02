# DEVPAGES
Domain & Website Launch — frontend rebuild preview.

Run npm install, npm run dev. Before release run npm run typecheck and npm run build.

This isolated rebuild lives on devpages-rebuild. Production main is untouched.

## Approved operating rules
- Public customer registration; developers invited by admins; one account can hold multiple roles.
- Cloudflare Pages only; GitHub repository connection and ZIP upload; ZIP first then individual-file updates.
- DEVPAGES centrally manages .pages.dev allocations. Hostinger intended for external domains, subject to API validation. Domain renewals manual.
- Monthly/annual hosting. Seven-day grace period after failed payment, then suspend while preserving data and restore after payment.
- NGN/USD; one currency per order. Paystack intended, subject to account activation.
- Clients pay developers directly. Developers record client payments and remit an agreed percentage or fixed amount; admins confirm receipt. No commissions or payout requests.
- Public/private schemas, RLS, immutable double-entry ledger, admin-controlled pricing snapshots.
- Support through WhatsApp and email.

## Important status
The committed public site and role-based workspace screens are a frontend preview only. Authentication, persistence, live upload, GitHub integration, Cloudflare deployment, Hostinger, Paystack, subscription billing and accounting are not connected. No Supabase SQL/configuration or provider secrets are included. No production deploy until integrations and acceptance testing are complete.
