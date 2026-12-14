/**
 * Idempotent Runtime Schema Recovery & Live PostgreSQL Sync Guard.
 * Safely adds incremental columns/tables introduced after 0000_initial_schema.sql
 * (such as orders.idempotency_key and store_settings notification columns) when a
 * live Neon PostgreSQL instance reports error 42703 (undefined column) or 42P01.
 */

import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { extractPgErrorCode } from "@/lib/auth/db-auth-utils";

const SYNC_FAILURE_COOLDOWN_MS = 60_000;

let schemaSynced = false;
let syncInFlight: Promise<boolean> | null = null;
let lastFailedSyncAt = 0;

function hasLiveConnectionString(): boolean {
  const raw = (
    process.env.DATABASE_URL_POOLED ||
    process.env.DATABASE_URL ||
    ""
  ).trim();
  return raw.length > 0;
}

export function isMissingSchemaError(err: unknown): boolean {
  const code = extractPgErrorCode(err);
  if (code === "42703" || code === "42P01") {
    return true;
  }
  const msg = err instanceof Error ? err.message : "";
  const causeMsg =
    err && typeof err === "object" && "cause" in err && err.cause instanceof Error
      ? err.cause.message
      : "";
  const combined = `${msg} ${causeMsg}`;
  return (
    combined.includes("does not exist") &&
    (combined.includes("column ") || combined.includes("relation "))
  );
}

/**
 * Applies idempotent schema sync statements once per runtime when live Postgres
 * has missing incremental columns/tables. Safe on db:push-initialized databases
 * because it never re-runs non-idempotent enum CREATE TYPE statements.
 */
export async function ensureLiveSchemaSynced(): Promise<boolean> {
  if (schemaSynced) return true;
  if (isDatabaseMocked() || !hasLiveConnectionString()) {
    return false;
  }
  if (lastFailedSyncAt > 0 && Date.now() - lastFailedSyncAt < SYNC_FAILURE_COOLDOWN_MS) {
    return false;
  }
  if (syncInFlight) {
    return await syncInFlight;
  }

  syncInFlight = (async () => {
    try {
      // 1. Orders idempotency column & unique composite index (0001_sync_schema)
      await db.execute(
        sql`ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(256)`
      );
      await db.execute(
        sql`CREATE UNIQUE INDEX IF NOT EXISTS "orders_user_idempotency_key_idx" ON "orders" ("user_id", "idempotency_key")`
      );

      // 2. Users auth & lockout columns (0001_sync_schema)
      await db.execute(
        sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "password_hash" text`
      );
      await db.execute(
        sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "session_version" integer DEFAULT 1 NOT NULL`
      );
      await db.execute(
        sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "failed_login_attempts" integer DEFAULT 0 NOT NULL`
      );
      await db.execute(
        sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "locked_until" timestamp with time zone`
      );

      // 3. Store settings notification fields & currency normalization (0001 + 0002)
      await db.execute(
        sql`ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "notification_email" varchar(255)`
      );
      await db.execute(
        sql`ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "approval_alert_mode" varchar(20) DEFAULT 'instant' NOT NULL`
      );
      await db.execute(
        sql`ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "low_stock_alerts_enabled" boolean DEFAULT true NOT NULL`
      );
      await db.execute(
        sql`ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "weekly_digest_enabled" boolean DEFAULT true NOT NULL`
      );
      await db.execute(
        sql`ALTER TABLE "store_settings" ALTER COLUMN "currency" SET DEFAULT 'INR'`
      );
      await db.execute(
        sql`UPDATE "store_settings" SET "currency" = 'INR', "updated_at" = now() WHERE "currency" = 'USD'`
      );
      await db.execute(
        sql`UPDATE "store_settings" SET "approval_alert_mode" = 'instant', "updated_at" = now() WHERE "approval_alert_mode" = 'daily'`
      );

      // 4. Auxiliary tables added in 0001_sync_schema
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
          "token_hash" varchar(64) NOT NULL,
          "expires_at" timestamp with time zone NOT NULL,
          "used_at" timestamp with time zone,
          "created_at" timestamp with time zone DEFAULT now() NOT NULL
        )
      `);
      await db.execute(
        sql`CREATE UNIQUE INDEX IF NOT EXISTS "password_reset_tokens_hash_idx" ON "password_reset_tokens" ("token_hash")`
      );
      await db.execute(
        sql`CREATE INDEX IF NOT EXISTS "password_reset_tokens_user_idx" ON "password_reset_tokens" ("user_id")`
      );
      await db.execute(
        sql`CREATE INDEX IF NOT EXISTS "password_reset_tokens_expires_idx" ON "password_reset_tokens" ("expires_at")`
      );

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "uploaded_images" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "filename" varchar(255) NOT NULL,
          "mime_type" varchar(64) NOT NULL,
          "size_bytes" integer NOT NULL,
          "data_base64" text NOT NULL,
          "uploaded_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
          "created_at" timestamp with time zone DEFAULT now() NOT NULL
        )
      `);
      await db.execute(
        sql`CREATE UNIQUE INDEX IF NOT EXISTS "uploaded_images_filename_idx" ON "uploaded_images" ("filename")`
      );

      // 5. Best-effort products_name_idx (never fail order flow if legacy duplicates exist)
      try {
        await db.execute(
          sql`CREATE UNIQUE INDEX IF NOT EXISTS "products_name_idx" ON "products" ("name")`
        );
      } catch (indexErr) {
        console.warn(
          "[db/ensure-schema] Skipped unique products_name_idx creation:",
          indexErr instanceof Error ? indexErr.message : String(indexErr)
        );
      }

      schemaSynced = true;
      lastFailedSyncAt = 0;
      return true;
    } catch (syncErr) {
      lastFailedSyncAt = Date.now();
      console.error(
        "[db/ensure-schema] Failed to apply incremental live schema sync:",
        syncErr instanceof Error ? syncErr.message : String(syncErr)
      );
      return false;
    } finally {
      syncInFlight = null;
    }
  })();

  return await syncInFlight;
}

/**
 * Executes a non-mocked PostgreSQL operation and automatically performs a
 * one-time incremental schema sync + retry if Postgres reports a missing column/table.
 */
export async function withSchemaRecovery<T>(
  operation: () => Promise<T>
): Promise<T> {
  try {
    return await operation();
  } catch (err: unknown) {
    if (!isDatabaseMocked() && isMissingSchemaError(err)) {
      const synced = await ensureLiveSchemaSynced();
      if (synced) {
        return await operation();
      }
    }
    throw err;
  }
}

export function resetSchemaSyncStateForTest(): void {
  schemaSynced = false;
  syncInFlight = null;
  lastFailedSyncAt = 0;
}
