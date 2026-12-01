-- One-time Partner Developer application payments.
CREATE TABLE IF NOT EXISTS partner_payments (
  reference TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  currency TEXT NOT NULL DEFAULT 'NGN',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_partner_payments_user ON partner_payments(user_id, created_at DESC);
ALTER TABLE partner_profiles ADD COLUMN application_submitted_at TEXT;
