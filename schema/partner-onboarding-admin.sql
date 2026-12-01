-- DEVPAGES Partner Developer onboarding and admin controls
-- Apply to the production D1 database only after preview verification.
ALTER TABLE partner_profiles ADD COLUMN agreement_full_name TEXT;
ALTER TABLE partner_profiles ADD COLUMN agreement_phone TEXT;
ALTER TABLE partner_profiles ADD COLUMN agreement_location TEXT;
ALTER TABLE partner_profiles ADD COLUMN agreement_signature TEXT;
ALTER TABLE partner_profiles ADD COLUMN agreement_version TEXT;
ALTER TABLE partner_profiles ADD COLUMN agreement_signed_at TEXT;
ALTER TABLE partner_profiles ADD COLUMN admin_granted INTEGER NOT NULL DEFAULT 0 CHECK (admin_granted IN (0,1));
CREATE INDEX IF NOT EXISTS idx_partner_profiles_status_fee ON partner_profiles(status,fee_status);
