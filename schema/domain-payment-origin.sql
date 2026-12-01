-- Track internally completed member billing separately from real Paystack cash receipts.
-- Apply to devpages-production D1.
ALTER TABLE domain_payments ADD COLUMN payment_origin TEXT NOT NULL DEFAULT 'paystack' CHECK (payment_origin IN ('paystack','internal'));
