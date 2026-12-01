-- DEVPAGES Partner Developer programme
-- Portable SQLite/D1 schema. Apply only after reviewing the matching application/API release.
-- Existing member, website, domain and payment tables are intentionally left unchanged.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS partner_profiles (
  user_id TEXT PRIMARY KEY,
  email TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','suspended','banned','rejected')),
  fee_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (fee_status IN ('unpaid','pending','paid','waived','refunded')),
  fee_usd_cents INTEGER NOT NULL DEFAULT 1000 CHECK (fee_usd_cents >= 0),
  fee_paid_minor INTEGER,
  fee_currency TEXT,
  invitation_id TEXT,
  portfolio_hostname TEXT,
  portfolio_verified_at TEXT,
  terms_version TEXT,
  terms_accepted_at TEXT,
  approved_by TEXT,
  approved_at TEXT,
  suspended_reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS partner_invitations (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  fee_waived INTEGER NOT NULL DEFAULT 1 CHECK (fee_waived IN (0,1)),
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses > 0),
  uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
  expires_at TEXT,
  revoked_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS partner_payments (
  reference TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','success','failed','refunded')),
  provider TEXT NOT NULL DEFAULT 'paystack',
  provider_payload_json TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  category TEXT,
  phone TEXT,
  phone_normalized TEXT,
  whatsapp TEXT,
  email TEXT,
  website_url TEXT,
  website_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (website_status IN ('has_website','no_website','unknown')),
  location TEXT,
  notes TEXT,
  source_label TEXT,
  source_date TEXT,
  record_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (record_status IN ('draft','published','archived')),
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available','claimed','contacted','interested','converted','no_response','not_interested','invalid')),
  claimed_by TEXT,
  claimed_at TEXT,
  last_activity_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS lead_claims (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL,
  partner_user_id TEXT NOT NULL,
  claim_state TEXT NOT NULL DEFAULT 'active'
    CHECK (claim_state IN ('active','released','completed','revoked')),
  claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at TEXT,
  released_by TEXT,
  release_reason TEXT
);

CREATE TABLE IF NOT EXISTS lead_reports (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL,
  partner_user_id TEXT NOT NULL,
  outcome TEXT NOT NULL
    CHECK (outcome IN ('contacted','interested','converted','no_response','not_interested','invalid')),
  contact_method TEXT,
  notes TEXT,
  next_follow_up_at TEXT,
  client_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (client_confirmed IN (0,1)),
  project_hostname TEXT,
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TEXT,
  reviewed_by TEXT,
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','accepted','rejected','needs_more_proof'))
);

CREATE TABLE IF NOT EXISTS lead_evidence (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  partner_user_id TEXT NOT NULL,
  object_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  sha256 TEXT,
  uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS partner_activity (
  id TEXT PRIMARY KEY,
  partner_user_id TEXT,
  lead_id TEXT,
  actor_user_id TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('admin','partner','system')),
  action TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS partner_notifications (
  id TEXT PRIMARY KEY,
  recipient_user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_leads_phone_normalized
  ON leads(phone_normalized) WHERE phone_normalized IS NOT NULL AND phone_normalized <> '';
CREATE INDEX IF NOT EXISTS idx_leads_publish_status
  ON leads(record_status,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_claimed_by
  ON leads(claimed_by,status);
CREATE INDEX IF NOT EXISTS idx_lead_claims_partner
  ON lead_claims(partner_user_id,claimed_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_claims_one_active_per_lead
  ON lead_claims(lead_id) WHERE claim_state='active';
CREATE INDEX IF NOT EXISTS idx_lead_reports_partner
  ON lead_reports(partner_user_id,submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_reports_lead
  ON lead_reports(lead_id,submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_evidence_report
  ON lead_evidence(report_id);
CREATE INDEX IF NOT EXISTS idx_partner_activity_created
  ON partner_activity(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_activity_partner
  ON partner_activity(partner_user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_notifications_unread
  ON partner_notifications(recipient_user_id,read_at,created_at DESC);
