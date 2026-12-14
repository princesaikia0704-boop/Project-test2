/**
 * Corporate Office Store - Store Configuration Repository
 * Manages singleton store settings (branding, currency, auto-approve threshold).
 */

import { eq } from "drizzle-orm";
import { db, schema, mockDataStore, DbTransaction } from "@/lib/db";
import { StoreSettings } from "@/lib/db/schema";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { withSchemaRecovery } from "@/lib/db/ensure-schema";

export interface IConfigRepository {
  getStoreSettings(tx?: DbTransaction): Promise<StoreSettings>;
  updateStoreSettings(
    data: Partial<Omit<StoreSettings, "id" | "updatedAt">>,
    tx?: DbTransaction
  ): Promise<StoreSettings>;
}

export class ConfigRepository implements IConfigRepository {
  async getStoreSettings(tx?: DbTransaction): Promise<StoreSettings> {
    if (isDatabaseMocked()) {
      return mockDataStore.getStoreSettings();
    }

    const runQuery = async (): Promise<StoreSettings> => {
      const rows = tx
        ? await tx
            .select()
            .from(schema.storeSettings)
            .where(eq(schema.storeSettings.id, 1))
            .limit(1)
        : await db
            .select()
            .from(schema.storeSettings)
            .where(eq(schema.storeSettings.id, 1))
            .limit(1);

      if (rows.length > 0) {
        return rows[0];
      }

      // Initialize singleton default row if not found
      const defaultSettings = {
        id: 1,
        autoApproveLimitCents: 10000,
        companyName: "Office Store",
        primaryColor: "#0F172A",
        currency: "INR",
      };
      const [seeded] = tx
        ? await tx
            .insert(schema.storeSettings)
            .values(defaultSettings)
            .onConflictDoNothing()
            .returning()
        : await db
            .insert(schema.storeSettings)
            .values(defaultSettings)
            .onConflictDoNothing()
            .returning();

      if (seeded) return seeded;

      const [existing] = tx
        ? await tx
            .select()
            .from(schema.storeSettings)
            .where(eq(schema.storeSettings.id, 1))
            .limit(1)
        : await db
            .select()
            .from(schema.storeSettings)
            .where(eq(schema.storeSettings.id, 1))
            .limit(1);

      return existing;
    };

    return tx ? await runQuery() : await withSchemaRecovery(runQuery);
  }

  async updateStoreSettings(
    data: Partial<Omit<StoreSettings, "id" | "updatedAt">>,
    tx?: DbTransaction
  ): Promise<StoreSettings> {
    if (isDatabaseMocked()) {
      return mockDataStore.updateStoreSettings(data);
    }

    const runMutation = async (): Promise<StoreSettings> => {
      const setValues = {
        ...data,
        updatedAt: new Date(),
      };
      const [updated] = tx
        ? await tx
            .update(schema.storeSettings)
            .set(setValues)
            .where(eq(schema.storeSettings.id, 1))
            .returning()
        : await db
            .update(schema.storeSettings)
            .set(setValues)
            .where(eq(schema.storeSettings.id, 1))
            .returning();

      if (!updated) {
        // Ensure row exists
        await this.getStoreSettings(tx);
        const [reAttempt] = tx
          ? await tx
              .update(schema.storeSettings)
              .set(setValues)
              .where(eq(schema.storeSettings.id, 1))
              .returning()
          : await db
              .update(schema.storeSettings)
              .set(setValues)
              .where(eq(schema.storeSettings.id, 1))
              .returning();
        return reAttempt;
      }

      return updated;
    };

    return tx ? await runMutation() : await withSchemaRecovery(runMutation);
  }
}

export const configRepo = new ConfigRepository();
