-- Custom domain checkout and registrar provisioning fields.
-- Applied to the devpages-production D1 database.
ALTER TABLE domain_orders ADD COLUMN hostinger_item_id TEXT;
ALTER TABLE domain_orders ADD COLUMN customer_amount_kobo INTEGER;
ALTER TABLE domain_orders ADD COLUMN paystack_reference TEXT;
ALTER TABLE domain_orders ADD COLUMN customer_details_json TEXT;
ALTER TABLE domain_orders ADD COLUMN registration_status TEXT NOT NULL DEFAULT 'not_started';
ALTER TABLE domain_orders ADD COLUMN registrar_response_json TEXT;
ALTER TABLE domain_orders ADD COLUMN paid_at TEXT;
ALTER TABLE domain_orders ADD COLUMN expires_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_domain_orders_paystack_reference ON domain_orders(paystack_reference) WHERE paystack_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_domain_orders_user_created ON domain_orders(user_id, created_at);
ALTER TABLE domain_orders ADD COLUMN registrar_order_id TEXT;
ALTER TABLE domain_orders ADD COLUMN cloudflare_zone_id TEXT;
ALTER TABLE domain_orders ADD COLUMN pages_project_name TEXT;
ALTER TABLE domain_orders ADD COLUMN dns_status TEXT NOT NULL DEFAULT 'not_started';
