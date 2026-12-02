-- Explicitly allow-listed test accounts and simulated member payment history.
-- Demo rows are not Paystack transactions and must never affect real revenue.
CREATE TABLE IF NOT EXISTS billing_demo_accounts (
  user_id TEXT PRIMARY KEY NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS billing_demo_payments (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL,
  domain_name TEXT,
  amount_kobo INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'NGN',
  status TEXT NOT NULL CHECK (status IN ('success','pending','failed')),
  created_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_billing_demo_payments_user_created
  ON billing_demo_payments(user_id, created_at DESC);
