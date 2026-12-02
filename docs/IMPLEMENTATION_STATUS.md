# DEVPAGES implementation status

## Phase 1 — Core platform
- [x] Rebuild consolidated into the repository's `main` branch by fast-forward; no history was discarded.
- [x] Supabase core schema applied: 33 application tables across public/private schemas.
- [x] Row-level security enabled on all 33 application tables; private tables have no end-user policies and remain server-only.
- [x] Public/private schema permissions verified: service_role can access private schema; authenticated users cannot.
- [x] Customer signup trigger creates the customer role and private profile.
- [x] Supabase email/password registration, login, session persistence and logout are connected in the app.
- [x] Password recovery flow and authenticated password changes implemented in the app.
- [x] Self-service account profile editing implemented with restricted profile-column grants.
- [x] Multi-role accounts supported in the database and workspace role switching added to the app.
- [x] Developer invitations are admin-created, email-bound, one-time hashed tokens with expiry.
- [x] Safe first-admin bootstrap implemented: requires a verified email matching the server-side `BOOTSTRAP_ADMIN_EMAIL` secret, and a database advisory lock ensures only one first admin can be created.
- [x] Initial public developer-profile auto-creation removed; developer profiles are created when an invitation is accepted.
- [x] Phase 1 identity hardening migration applied and recorded.
- [x] Supabase `platform-api` deployed and active at version 6 with verified-email invitation acceptance and the one-time first-admin bootstrap endpoint.
- [x] Supabase security advisor currently reports no warning findings.

## Phase 2 onward
- Website project creation, ZIP upload and Cloudflare deployment require end-to-end implementation and verification.
- GitHub OAuth/app authorization, repository selection and secure token storage remain.
- Hostinger registrar integration and external-domain workflows remain.
- Paystack checkout, signed webhook verification, refunds and NGN/USD account capability verification remain.
- Hosting plan catalogue/pricing administration, orders, subscriptions, seven-day grace-period scheduler, suspension/restoration and renewal notifications remain.
- Immutable double-entry ledger posting/reversal and complete finance reconciliation remain.
- Admin management screens and functional customer domain/billing screens remain.
- Email delivery, production monitoring, backup/restore drills, rate limits and integrated security/performance testing remain.

## Configuration and release gates
- Browser only receives `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
- Set `BOOTSTRAP_ADMIN_EMAIL` as a Supabase Edge Function secret before the first administrator claims access.
- Server secrets must be configured in Supabase Edge Function secrets; never commit provider credentials.
- No production website deployment, domain purchase, or live payment has been triggered.
- `main` is now the working implementation branch. Cloudflare publishing remains a separate release action.

## Testing status
The database structure and Supabase security findings have been inspected. The full browser acceptance suite is intentionally deferred until all implementation phases are complete. No end-to-end or production-readiness claim is made yet.
