-- Drop unused department_budgets table and remove unused DEPARTMENT_BUDGET enum value.
-- NOTE: Does NOT touch the active `departments` table.

DROP TABLE IF EXISTS "department_budgets";
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'entity_type'
      AND e.enumlabel = 'DEPARTMENT_BUDGET'
  ) AND NOT EXISTS (
    SELECT 1
    FROM "audit_logs"
    WHERE "entity_type"::text = 'DEPARTMENT_BUDGET'
  ) THEN
    CREATE TYPE "public"."entity_type_new" AS ENUM(
      'PRODUCT',
      'CATEGORY',
      'ORDER',
      'STORE_SETTINGS',
      'USER',
      'DEPARTMENT'
    );
    ALTER TABLE "audit_logs"
      ALTER COLUMN "entity_type" TYPE "public"."entity_type_new"
      USING ("entity_type"::text::"public"."entity_type_new");
    DROP TYPE "public"."entity_type";
    ALTER TYPE "public"."entity_type_new" RENAME TO "entity_type";
  END IF;
END $$;
