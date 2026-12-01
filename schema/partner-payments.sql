-- Partner Developer payment tracking. Existing production table is kept compatible.
CREATE TABLE IF NOT EXISTS partner_payments (
  reference TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed','refunded')),
  provider TEXT NOT NULL DEFAULT 'paystack',
  provider_payload_json TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_partner_payments_user ON partner_payments(user_id, created_at DESC);
ALTER TABLE partner_profiles ADD COLUMN application_submitted_at TEXT;
