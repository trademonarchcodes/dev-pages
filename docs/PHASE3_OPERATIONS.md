# Phase 3 operations and provider setup

Phase 3 code is implemented and deployed. Do not enable live checkout until the test flow is verified.

## 1. Supabase Edge Function secrets

In the Supabase project settings, add these secrets to Edge Functions. Never commit these values or paste them into source files.

- `PAYSTACK_SECRET_KEY`: begin with the Paystack test secret key.
- `PAYSTACK_WEBHOOK_SECRET`: Paystack's webhook signing secret (`whsec_...`).
- `PAYSTACK_ENABLED_CURRENCIES`: set to `NGN` initially. Add `USD` only after the merchant account has USD enabled and a successful USD test payment has been verified.
- `DEVPAGES_APP_URL`: the canonical DEVPAGES app origin, without a trailing slash.
- `BILLING_CRON_SECRET`: a separate random secret with at least 32 characters.
- Keep the existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` server environment values available to Edge Functions.

The Paystack secret key is server-only. The browser must never receive it.

## 2. Paystack webhook

Set the webhook URL in the Paystack dashboard to:

`https://xkkczzhjffocfywjlukr.supabase.co/functions/v1/paystack-webhook`

The endpoint has JWT verification disabled because Paystack does not send a Supabase user token. It instead verifies Paystack's timestamped HMAC-SHA512 `Paystack-Signature` against the raw request body, rejects stale timestamps, and keeps a legacy `x-paystack-signature` fallback during migration.

It records webhook event keys before settlement and verifies `charge.success` against Paystack's transaction verification API before posting the payment and activating hosting.

## 3. Checkout and currencies

- Customers select a plan, project and currency; each order is stored in one currency only.
- Amounts are stored and sent in minor units (kobo/cents).
- The backend checks the saved amount and currency against Paystack's verified transaction response.
- `PAYSTACK_ENABLED_CURRENCIES` defaults to `NGN`; do not enable USD based only on the fact that Paystack's API lists USD. Confirm USD capability on the merchant account first.
- Monthly and annual renewals are customer-initiated checkout flows. No saved-card or automatic debit flow is enabled.

## 4. Seven-day grace period

The `billing-maintenance` Edge Function is deployed with JWT verification disabled and requires the secret header:

`x-devpages-cron-secret: <BILLING_CRON_SECRET>`

Configure a daily scheduled POST to:

`https://xkkczzhjffocfywjlukr.supabase.co/functions/v1/billing-maintenance`

The function:
1. Moves active subscriptions whose paid period has ended into a seven-day grace period.
2. Sends an in-app renewal reminder.
3. Suspends the website after grace expires, without deleting its files or project.
4. Sends an in-app suspension notice.
5. Cancels abandoned pending subscriptions older than seven days.

A successful later payment restores the subscription and website project. Until the daily schedule is configured, an administrator can run the manual maintenance action from the Hosting dashboard.

## 5. Financial ledger

All amounts remain currency-specific. The chart of accounts is seeded for NGN and USD. Posted journal entries are immutable, and a deferred database trigger rejects entries whose debit and credit totals do not balance in the entry currency.

- Paystack settlements debit net clearing and provider fees, and credit deferred hosting revenue.
- Developer client payment records post the agreed remittance receivable and revenue.
- Confirmed developer remittances debit clearing and credit the receivable.
- Processed refunds reverse deferred revenue against clearing.
- Admin cost and adjustment entries require a matching debit and credit.

For operating costs, debit an expense account and credit clearing. For hosting revenue earned, debit deferred hosting revenue and credit hosting revenue. Never edit or delete posted entries; create a reversing adjustment instead.

## 6. Release checks

Before live launch:
- Run successful NGN test checkout, callback verification and webhook settlement.
- Test duplicate and invalid webhook signatures.
- Test failed payment, seven-day grace and suspension, then payment restoration.
- Test partial and full refunds and their webhook settlement.
- Test fixed and percentage developer remittances and admin confirmation.
- Reconcile journal debit/credit totals per currency.
- Confirm the Paystack account's USD support before enabling USD.
- Rotate test credentials to production secrets only after sandbox acceptance is complete.
