-- Sync schema drift against 0000_initial_schema.sql and add orders.idempotency_key (R2.3 & R3.2)

-- 1. Users authentication & lockout columns
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "password_hash" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "session_version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "failed_login_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "locked_until" timestamp with time zone;
--> statement-breakpoint

-- 2. Password reset tokens table & indexes
CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "password_reset_tokens_hash_idx" ON "password_reset_tokens" ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "password_reset_tokens_user_idx" ON "password_reset_tokens" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "password_reset_tokens_expires_idx" ON "password_reset_tokens" ("expires_at");
--> statement-breakpoint

-- 3. Uploaded images table & unique filename index
CREATE TABLE IF NOT EXISTS "uploaded_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"filename" varchar(255) NOT NULL,
	"mime_type" varchar(64) NOT NULL,
	"size_bytes" integer NOT NULL,
	"data_base64" text NOT NULL,
	"uploaded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uploaded_images_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uploaded_images_filename_idx" ON "uploaded_images" ("filename");
--> statement-breakpoint

-- 4. Store settings notification columns & INR currency default
ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "notification_email" varchar(255);
--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "approval_alert_mode" varchar(20) DEFAULT 'instant' NOT NULL;
--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "low_stock_alerts_enabled" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "weekly_digest_enabled" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "store_settings" ALTER COLUMN "currency" SET DEFAULT 'INR';
--> statement-breakpoint

-- 5. Orders idempotency key column & composite unique index
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(256);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "orders_user_idempotency_key_idx" ON "orders" ("user_id", "idempotency_key");
