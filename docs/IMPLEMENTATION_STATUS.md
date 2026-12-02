# DEVPAGES implementation status

## Implemented and connected
- Responsive dark electric-blue public site, address explorer and indicative pricing UI.
- Customer, developer, partner and administrator workspace shells.
- Supabase Auth sign-up/login/session persistence using the publishable key.
- Role lookup from `public.user_roles`; customer project draft creation and listing.
- Private ZIP archive storage (50 MB limit) and server-side upload registration.
- Active Supabase `platform-api` function with server-side role checks for admin role grants, invitation creation/acceptance, developer agreements, client-payment records, agreement-based remittances, partner leads and admin overview counts.
- Supabase public/private schema separation, RLS enabled on application tables, private schema access restricted to server-side service role.
- Supabase migrations currently applied to the connected project are recorded in the project migration history. The repository still needs a reviewed, reproducible migration snapshot.

## Implemented but not yet end-to-end verified
- Auth and workspace integration; no integrated browser acceptance suite has run.
- ZIP upload and metadata registration; archive inspection, extraction and deployment are not connected.
- Role-based server workflows; invitation race/idempotency, remittance accounting and full adversarial authorization tests remain.

## Not yet implemented
- Cloudflare Pages project provisioning, ZIP extraction/validation, Direct Upload asset pipeline, deployment status polling, retry/rollback and file-level updates.
- GitHub OAuth/app authorization, repository selection and secure token storage.
- Hostinger registrar integration and external-domain workflows.
- Paystack checkout, signed webhook verification, refunds and NGN/USD account capability verification.
- Hosting plan catalogue/pricing administration, orders, subscriptions, seven-day grace-period scheduler, suspension/restoration and renewal notifications.
- Immutable double-entry ledger posting/reversal and complete finance reconciliation.
- Admin management screens and functional customer domain/billing screens.
- Email delivery, production monitoring, backup/restore drills, rate limits and integrated security/performance testing.

## Configuration and release gates
- Browser only receives `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
- Server secrets must be configured in Supabase Edge Function secrets; never commit provider credentials.
- Cloudflare Pages, Paystack and Hostinger operations remain disabled until account access, permissions, quotas and sandbox capabilities are verified.
- No production deployment, domain purchase, or live payment has been triggered.
- Production `main` remains untouched; all work is on `devpages-rebuild`.

## Testing status
No clean install, TypeScript build, browser E2E, ZIP security suite, provider sandbox test or full integrated acceptance test has yet been completed. Do not treat the current branch as production-ready.
