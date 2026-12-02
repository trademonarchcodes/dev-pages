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

## Phase 2 — Website creation and hosting
- [x] Owner-scoped website project creation and editing, with address validation and project ownership transfer restricted to administrators.
- [x] Private ZIP upload registration with archive-size, path-traversal, file-count and extraction limits.
- [x] Individual-file updates merged into the last deployed source archive without deleting untouched files.
- [x] GitHub OAuth flow with signed, expiring state; access tokens are encrypted server-side; users can list repositories, import a branch, sync and disconnect.
- [x] Cloudflare Pages Direct Upload pipeline: create/link project, request short-lived upload JWT, check missing assets, upload content-addressed assets and submit deployment manifest.
- [x] Deployment records track source uploads and asynchronous Cloudflare deployment IDs; customers can refresh status, inspect deployment logs and redeploy saved source.
- [x] Custom-domain requests are linked to projects and recorded for manual Hostinger registration; customer domain centre and admin DNS/status/expiry management are connected.
- [x] Cloudflare Pages custom-domain attach and verification refresh are integrated; DNS validation/verification instructions are stored against each domain.
- [x] Domain renewals remain manual as approved.
- [x] Supabase Edge Function `platform-api` deployed at version 17 with Phase 2 and Phase 3 endpoints.
- [x] Supabase Edge Function `paystack-webhook` deployed at version 2 with Paystack refund-reference matching and idempotent settlement.
- [x] Supabase Edge Functions `paystack-webhook` and `billing-maintenance` deployed (public endpoints protected by Paystack HMAC signature and a dedicated cron secret respectively).
- [ ] Configure Cloudflare Pages and GitHub OAuth secrets in Supabase before provider-dependent live flows can operate.
- [ ] Complete integrated customer/browser tests during the final acceptance phase; no test customer website has been deployed.

## Phase 3 — Payments and business operations
- [x] Paystack NGN/USD-ready checkout initialization, server-side transaction verification and callback handling; currencies are allow-listed server-side (NGN only until USD is confirmed on the merchant account).
- [x] Public Paystack webhook endpoint with timestamped HMAC-SHA512 signature verification, legacy signature transition support and idempotent event recording.
- [x] Hosting plan administration, immutable order price snapshots, monthly/annual subscriptions, payment records and refund requests.
- [x] Seven-day grace-period state machine, data-preserving suspension/restoration and customer notifications; daily scheduled maintenance function is deployed, awaiting secret and schedule configuration.
- [x] Developer agreement validation, client payment recording, exact fixed/percentage remittance calculation, duplicate prevention, admin receipt confirmation and double-entry ledger postings.
- [x] Partner profiles, partner lead capture and admin lead pipeline management.
- [x] NGN/USD chart of accounts, balanced journal entries, immutable posted ledger, idempotent payment/refund settlement, provider fee recognition and administrator cost/adjustment entries.
- [x] Customer billing, admin hosting plans/payments/refunds/ledger, developer finance/remittances, partner profiles and partner lead pipeline interfaces.
- [x] Customer notifications on successful hosting payments/refunds and grace-period/suspension events.
- [ ] Configure `PAYSTACK_TEST_SECRET_KEY` in Supabase Edge Function secrets; confirm the live `PAYSTACK_SECRET_KEY` remains configured there. Test checkout fails closed until the test secret exists.
- [ ] Configure the daily Supabase scheduled invocation for `billing-maintenance`.
- [ ] End-to-end payment, webhook, refund and subscription failure testing after test credentials are configured.
- [x] GitHub Actions production build and TypeScript validation passed on the latest Phase 3 dashboard changes.

## Phase 4 — Dashboards and UX
- [x] Customer dashboard workspace for websites, domains, hosting billing and account settings.
- [x] Consolidated Developer Partner workspace (one role, not separate developer and partner roles): lead capture, own projects, assigned client projects, client payment records, remittance tracking and profile.
- [x] Admin dashboard combines Developer Partner management, lead pipeline, project assignment, hosting, payments, refunds, pricing, remittances, ledger and audit workflows.
- [x] Dashboard-wide notification centre with unread badge, read state, timestamped activity, automatic read-on-open and periodic refresh.
- [x] Administrators can assign DEVPAGES-sourced leads to Developer Partners; self-registered leads are also supported. Lead assignment and status changes notify the owning Developer Partner; new self-registered leads notify administrators.
- [x] Support information available from every dashboard: WhatsApp +2349135424851 and devlyonofficial@gmail.com.
- [x] Responsive dashboard navigation, notification panel, support links and workspace layouts integrated for desktop and mobile breakpoints.
- [x] Supabase auth event handling avoids nested database calls inside the auth callback; `/account` now resolves directly to the login screen when signed out.
- [x] Dashboard role normalisation maps legacy `partner` accounts to the single Developer Partner workspace; multi-role workspace switching remains available.
- [x] Logout clears the in-memory user and role state; notification polling is scoped to the active authenticated user.
- [x] Phase 4 implementation and automated build validation complete. Full role-by-role acceptance checks remain deferred to the final integrated test session.

## Phase 5 — Final preparation
- [x] Reviewed the server-side role checks, private-schema boundary, user/project ownership checks, ZIP path and extraction limits, payment verification and signed webhook handling.
- [x] Added atomic database-backed rate limits to authenticated `platform-api`: 180 requests per user per minute globally and 40 per user/action per minute; fail-closed on limiter errors.
- [x] Added private rate-limit storage and a restricted `service_role`-only SQL function; applied the migration to the connected Supabase project.
- [x] Deployed `platform-api` version 31 with JWT verification enabled, database-backed rate limits and account-specific Paystack credential selection.
- [x] Reviewed Supabase security advisors: no warning-level finding was returned; latest scan shows 29 informational RLS-without-policy findings on service-role-only private tables (including the new rate-limit table). These are informational and expected under the private-schema access model.
- [x] Added provider configuration, backup/restore, deployment/rollback and release checklists in `docs/PHASE5_OPERATIONS.md`.
- [x] Updated the exact-email test account `trademonarchofficial@gmail.com` to initialize and verify real Paystack test-mode transactions using `PAYSTACK_TEST_SECRET_KEY`; verified hosting payments use the isolated server-only test settlement path, Developer Partner applications activate only after test transaction verification, and Admin refunds for test transactions use the test API credentials. The live key remains the default for every other account. Test flags remain internal; `devlyonofficial@gmail.com` remains the separate Admin identity.
- [x] Marked test-account orders and Developer Partner client-payment records with `is_test`; payment, application, refund and client-payment records remain individually identifiable for later selective cleanup.
- [x] CI workflow upgraded to run explicit TypeScript validation and production build, with least-privilege read permissions and concurrency control. Confirm the latest workflow result before release.
- [ ] Review audit coverage and complete a separate backup/restore drill before launch (requires a separate safe restore target; not run against the live project).
- [ ] Configure outstanding provider secrets, OAuth callback, Paystack webhook and daily billing schedule securely; these require owner-supplied provider credentials and dashboard configuration. Keep live payments disabled until sandbox acceptance.
- [ ] Register/confirm the two designated Auth identities in Supabase: `devlyonofficial@gmail.com` (Admin bootstrap) and `trademonarchofficial@gmail.com` (isolated test account). Current Auth inspection returned zero users, so no account was created or assigned a role by this implementation session. The exact-email test bypass is already implemented server-side; it activates only after that exact email signs in.
- [ ] Reconcile repository migration names/timestamps with live Supabase migration history. The four previously absent historical migration sources have now been restored: two were recovered from original GitHub commits and two test-payment migrations were reconstructed from the already-applied live schema/function definitions. The repository now tracks the 29 migration versions present in live history. The two reconstructed files are explicitly marked as archival reconstructions, not byte-identical originals; exact SQL hash reconciliation and naming/timestamp review remain required before any future migration rollout.
- [ ] Freeze feature development and tag a release candidate after all implementation gates are satisfied.
- [ ] Full integrated acceptance suite across all roles and failure cases — run once after Phases 1–5 implementation is complete.

## Configuration and release gates
- Browser only receives `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
- Configure `BOOTSTRAP_ADMIN_EMAIL`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_OAUTH_STATE_SECRET`, `GITHUB_TOKEN_ENCRYPTION_KEY`, `DEVPAGES_APP_URL`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_TEST_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRET`, `PAYSTACK_ENABLED_CURRENCIES` and `BILLING_CRON_SECRET` in Supabase Edge Function secrets before using the corresponding flows.
- Server secrets must be configured in Supabase Edge Function secrets; never commit provider credentials.
- No customer website deployment, external domain purchase or live payment has been initiated. The existing DEVPAGES Cloudflare Pages project is connected to GitHub `main` and automatically builds pushed commits.
- `main` is now the working implementation branch. Cloudflare publishing remains a separate release action.

## Testing status
The database structure and Supabase security findings have been inspected. The full browser acceptance suite is intentionally deferred until all implementation phases are complete. No end-to-end or production-readiness claim is made yet.
