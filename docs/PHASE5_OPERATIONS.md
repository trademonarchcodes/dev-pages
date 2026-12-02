# Phase 5 — Security, operations and release preparation

## Current release posture

Phase 5 implementation is in progress. Do not enable live payments, invite production Developer Partners for live lead distribution, or describe the platform as production-tested until the integrated acceptance plan has passed.

## Security hardening implemented

- The authenticated `platform-api` Edge Function applies atomic database-backed limits per user: 180 requests per 60 seconds globally and 40 requests per 60 seconds per action.
- Rate-limit counters live in the non-exposed `private` schema. End-user roles have no table or function privileges; only `service_role` can call the limiter.
- Rate limiting is shared across Edge Function instances through a PostgreSQL upsert, rather than process memory.
- Rejected requests return HTTP 429 and `Retry-After: 60`. If the limiter database call fails, the API fails closed with HTTP 503.
- The limiter stores user/action bucket identifiers, not client IP addresses.
- The `platform-api` function remains JWT-protected.

The limiter is a baseline abuse-control layer, not a replacement for provider-side fraud controls, CAPTCHA on public signup, or tailored limits for future public unauthenticated endpoints. CI is a source-validation gate only; it does not prove Edge Function deployment, Cloudflare publishing, provider connectivity or browser acceptance.

## Isolated designated Paystack test account

- The exact authenticated email `trademonarchofficial@gmail.com` is the only account eligible for Paystack test-mode credentials. The Admin identity remains `devlyonofficial@gmail.com`; it does not receive the test-mode checkout by default.
- Hosting checkout and Developer Partner application checkout now initialize real Paystack test-mode transactions for the designated account. The payment rows retain `provider=test` and `is_test=true`; successful test payments are verified with the test secret before the existing isolated test settlement/activation path runs.
- The designated account's test checkout fails closed with a configuration error until `PAYSTACK_TEST_SECRET_KEY` is added to Supabase Edge Function secrets. It must never fall back to the live key.
- Admin refunds against a marked test transaction use the Paystack test secret; refunds against genuine payments use the live secret. Refund records retain the `is_test` marker.
- The live Paystack key remains the default for every other account. Credential selection is server-side and cannot be changed by a browser request.
- Client payment records created by the designated account remain marked `is_test=true`.
- Internal test markers are removed from ordinary Admin/member finance responses; test payments retain the normal Paystack presentation in dashboards.
- Test records are scoped by explicit `is_test=true` flags on payments, orders, partner applications, client payment records and refunds. Any later cleanup must target only these flagged rows and preserve genuine records. No test records have been purged.
- The current browser return flow verifies hosting and Developer Partner payments directly with Paystack. The existing webhook endpoint is still configured for the live environment; test webhook delivery must not be enabled until its signature/settlement routing is extended for test transactions.

## Provider configuration checklist

Configure secrets only in Supabase Edge Function secrets. Never commit them or put them in browser `VITE_*` variables.

- [ ] `BOOTSTRAP_ADMIN_EMAIL`: verified email for one-time first-admin bootstrap.
- [ ] `CLOUDFLARE_ACCOUNT_ID` and least-privilege `CLOUDFLARE_API_TOKEN`: Pages project and deployment operations.
- [ ] `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_OAUTH_STATE_SECRET` and `GITHUB_TOKEN_ENCRYPTION_KEY`: OAuth credentials, independent random secrets of at least 32 characters for state signing and token encryption.
- [ ] `DEVPAGES_APP_URL`: canonical application origin; GitHub OAuth callback must be `<DEVPAGES_APP_URL>/auth/github/callback`.
- [ ] `PAYSTACK_SECRET_KEY`: live Paystack secret key used by every account except the designated test account.
- [ ] `PAYSTACK_TEST_SECRET_KEY`: Paystack test secret key used only by `trademonarchofficial@gmail.com`; the test checkout is blocked until this is configured.
- [ ] `PAYSTACK_WEBHOOK_SECRET`: live webhook signing secret. Test webhook routing is not yet enabled; use the authenticated browser-return verification flow for test transactions.
- [ ] `PAYSTACK_ENABLED_CURRENCIES=NGN`: keep USD disabled until the merchant account's USD capability is confirmed and a successful USD sandbox flow is accepted.
- [ ] `BILLING_CRON_SECRET`: independent random secret of at least 32 characters.
- [ ] Paystack webhook URL: `https://xkkczzhjffocfywjlukr.supabase.co/functions/v1/paystack-webhook`.
- [ ] Daily scheduled POST to `https://xkkczzhjffocfywjlukr.supabase.co/functions/v1/billing-maintenance` with `x-devpages-cron-secret`.
- [ ] Verify GitHub OAuth callback and Cloudflare Pages permissions before enabling those flows.

Do not switch Paystack to live credentials until sandbox acceptance, reconciliation and refund checks are complete.

## Backup and restore procedure

### Database

1. Confirm the Supabase project's backup/PITR entitlement and retention in the Supabase dashboard; do not assume a retention period from the application.
2. Before a schema migration or release, confirm a recent successful backup exists and record its timestamp.
3. For an incident, pause risky write operations and record the incident time and affected release.
4. Use Supabase's supported dashboard restore/PITR workflow to restore to a recovery point. For a full project restore, follow the dashboard's project restore procedure and verify the resulting project is healthy.
5. If restoring into a separate project, apply the reviewed migration history and restore the required data using Supabase-supported backup tooling. Reconfigure secrets separately; secrets are not database rows.
6. Verify Auth users, roles, project ownership, subscriptions, payment references, ledger balance and storage object availability before reconnecting the application.
7. Never test restore against the only production database. Schedule a separate restore drill before launch and record the outcome.

### Website source and deployments

1. Keep the source ZIP and GitHub repository connection associated with each website project.
2. To roll back application code, revert the offending Git commit on `main`; the connected Cloudflare Pages integration builds the new commit.
3. To roll back a customer website, redeploy its last known-good saved source upload from the project deployment history.
4. Verify the Cloudflare deployment reaches success and that the expected `.pages.dev` address serves the restored version.
5. Do not delete previous source uploads or deployment records during incident response.

### Secrets and credentials

- Store provider credentials only in Supabase Edge Function secrets or the relevant provider dashboard.
- Rotate a compromised credential at its provider, update the Supabase secret, redeploy/restart the affected function if required, and revoke the old credential.
- Never put service-role keys, Paystack secret keys, GitHub client secrets, OAuth encryption keys or cron secrets in GitHub, browser bundles, issue comments or chat messages.

## Deployment and rollback

- The working branch is `main`; commits trigger the connected Cloudflare Pages build.
- GitHub Actions validates TypeScript and production build output.
- Supabase migrations are forward-only production changes. Prefer additive changes; for a faulty migration, write a corrective migration rather than manually editing migration history.
- Edge Function releases are versioned. Keep the prior source commit available so the previous function version can be redeployed if a new version causes a regression.
- A successful GitHub build is not proof of successful Cloudflare publishing or browser acceptance.
- Do not create a release-candidate tag until Phase 4 implementation, Phase 5 security/configuration documentation and the required deployment gates are complete.

## Release checklist

- [x] CI now runs explicit `npm run typecheck` and `npm run build` steps with read-only repository permissions, concurrency cancellation and a 15-minute job timeout. The first run after this workflow change must pass before release.
- [ ] Supabase migration history matches reviewed repository migrations. The live database records 25 migrations while the repository contains 23 SQL files. Two live baseline migrations (`20261127072945_create_developer_profiles`, `20261201095643_partner_evidence_storage`) are absent from the current repository directory. Multiple later SQL files use different timestamps/names from their applied live counterparts (for example, live `20261202144650_phase_five_api_rate_limits` vs repository `20261202180000_phase_five_api_rate_limits`). Preserve applied history; reconcile by restoring an auditable baseline/manifest and verifying SQL hashes before any future migration deployment.
- [x] Security advisor reviewed: no warning-level findings; 29 informational private-schema RLS-without-policy findings are present and are expected for service-role-only tables. Recheck after schema changes.
- [ ] Provider secrets are configured securely; no live Paystack credentials until sandbox acceptance.
- [ ] Cloudflare and GitHub OAuth provider permissions are least-privilege.
- [ ] Billing maintenance schedule and webhook configuration are confirmed.
- [ ] Backup timestamp and restore procedure are confirmed; a separate restore drill is recorded.
- [ ] Integrated acceptance plan passes across customer, Developer Partner and admin roles, including negative authorization, payment and failure cases.
- [ ] Implementation freeze is declared and a release-candidate tag is created.

## Known boundaries

- The rate limiter currently applies to authenticated `platform-api` requests. Public signup and provider webhooks use separate controls and must retain their own abuse/signature protections.
- The database limiter is fail-closed: if its SQL function is unavailable, platform API calls return 503 rather than bypassing request protection.
- Full acceptance tests are intentionally not run during Phase 5; they remain the final integrated test session after all implementation phases are complete.
