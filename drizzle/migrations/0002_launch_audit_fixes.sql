-- Add unique index on products.name to prevent concurrent duplicate CSV inserts,
-- convert legacy USD currency rows to INR, and normalize legacy daily alert mode to instant.

CREATE UNIQUE INDEX IF NOT EXISTS "products_name_idx" ON "products" ("name");
--> statement-breakpoint
UPDATE "store_settings"
SET "currency" = 'INR', "updated_at" = now()
WHERE "currency" = 'USD';
--> statement-breakpoint
UPDATE "store_settings"
SET "approval_alert_mode" = 'instant', "updated_at" = now()
WHERE "approval_alert_mode" = 'daily';
