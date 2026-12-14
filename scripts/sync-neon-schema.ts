/**
 * Idempotent Neon PostgreSQL schema sync script.
 * Safe to run on existing db:push-initialized databases where `drizzle-kit migrate`
 * cannot replay 0000_initial_schema.sql enum definitions.
 *
 * Usage:
 *   npm run db:sync
 */

import { neon } from "@neondatabase/serverless";
import * as fs from "fs";
import * as path from "path";

function loadEnv() {
  for (const filename of [".env.local", ".env"]) {
    const envPath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let value = trimmed.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  }
}

loadEnv();

const rawDbUrl =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.DATABASE_URL ||
  process.env.DATABASE_URL_POOLED;

if (!rawDbUrl) {
  console.error("❌  No DATABASE_URL found. Configure .env.local or env vars first.");
  process.exit(1);
}

const parsedDbUrl = new URL(rawDbUrl);
if (
  parsedDbUrl.hostname !== "localhost" &&
  parsedDbUrl.hostname !== "127.0.0.1" &&
  !parsedDbUrl.searchParams.has("sslmode")
) {
  parsedDbUrl.searchParams.set("sslmode", "require");
}

const sql = neon(parsedDbUrl.toString());

async function syncSchema() {
  console.log("🔄  Syncing Neon PostgreSQL schema idempotently...");

  await sql`ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(256)`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "orders_user_idempotency_key_idx" ON "orders" ("user_id", "idempotency_key")`;

  await sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "password_hash" text`;
  await sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "session_version" integer DEFAULT 1 NOT NULL`;
  await sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "failed_login_attempts" integer DEFAULT 0 NOT NULL`;
  await sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "locked_until" timestamp with time zone`;

  await sql`ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "notification_email" varchar(255)`;
  await sql`ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "approval_alert_mode" varchar(20) DEFAULT 'instant' NOT NULL`;
  await sql`ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "low_stock_alerts_enabled" boolean DEFAULT true NOT NULL`;
  await sql`ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "weekly_digest_enabled" boolean DEFAULT true NOT NULL`;
  await sql`ALTER TABLE "store_settings" ALTER COLUMN "currency" SET DEFAULT 'INR'`;
  await sql`UPDATE "store_settings" SET "currency" = 'INR', "updated_at" = now() WHERE "currency" = 'USD'`;
  await sql`UPDATE "store_settings" SET "approval_alert_mode" = 'instant', "updated_at" = now() WHERE "approval_alert_mode" = 'daily'`;

  await sql`
    CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
      "token_hash" varchar(64) NOT NULL,
      "expires_at" timestamp with time zone NOT NULL,
      "used_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "password_reset_tokens_hash_idx" ON "password_reset_tokens" ("token_hash")`;
  await sql`CREATE INDEX IF NOT EXISTS "password_reset_tokens_user_idx" ON "password_reset_tokens" ("user_id")`;
  await sql`CREATE INDEX IF NOT EXISTS "password_reset_tokens_expires_idx" ON "password_reset_tokens" ("expires_at")`;

  await sql`
    CREATE TABLE IF NOT EXISTS "uploaded_images" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "filename" varchar(255) NOT NULL,
      "mime_type" varchar(64) NOT NULL,
      "size_bytes" integer NOT NULL,
      "data_base64" text NOT NULL,
      "uploaded_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "uploaded_images_filename_idx" ON "uploaded_images" ("filename")`;

  try {
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS "products_name_idx" ON "products" ("name")`;
  } catch (err) {
    console.warn("⚠️  Skipped products_name_idx (duplicate product names exist):", err);
  }

  console.log("✅  Neon schema sync complete.");
}

syncSchema().catch((err) => {
  console.error("❌  Schema sync failed:", err);
  process.exit(1);
});
