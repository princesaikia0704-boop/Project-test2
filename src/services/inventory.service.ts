/**
 * Corporate Office Store - Inventory Domain Service
 * Coordinates inventory level adjustments, negative inventory guards,
 * threshold alerting, and mandatory audit log generation.
 */

import { eq, sql } from "drizzle-orm";
import { txDb, schema, mockDataStore } from "@/lib/db";
import { productRepo } from "@/repositories/product.repo";
import { auditRepo } from "@/repositories/audit.repo";
import { Product } from "@/lib/db/schema";
import { DomainError } from "@/services/order.service";
import { dispatchNotificationEvent } from "@/lib/notifications/dispatch";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { extractPgErrorCode } from "@/lib/auth/db-auth-utils";
import { isUuid } from "@/lib/utils";

const PG_MAX_INT = 2_147_483_647;

export interface StockAdjustmentInput {
  productId: string;
  newQuantity?: number;
  delta?: number;
  reason: string;
  adminUserId?: string;
}

export interface StockAdjustmentResult {
  productId: string;
  oldStock: number;
  newStock: number;
  isLowStock: boolean;
}

/**
 * Adjusts product inventory stock by delta or direct assignment,
 * preventing negative stock and creating an audit record.
 *
 * @param input - Product ID, delta or newQuantity, reason, and admin user ID
 * @returns Product stock details and low stock warning flag
 * @throws {DomainError} If product does not exist, reason is omitted, or stock would become negative
 */
export async function adjustProductStock(
  input: StockAdjustmentInput
): Promise<StockAdjustmentResult> {
  // 1. Validation
  if (!input.reason || typeof input.reason !== "string" || input.reason.trim().length === 0) {
    throw new DomainError("MissingReason", "Adjustment reason is required", 400);
  }

  if (!isDatabaseMocked() && !isUuid(input.productId)) {
    throw new DomainError("InvalidProductId", "Valid product UUID is required", 400);
  }

  if (typeof input.delta === "number" && typeof input.newQuantity === "number") {
    throw new DomainError(
      "ValidationError",
      "Cannot provide both newQuantity and delta simultaneously",
      400
    );
  }

  // 2. Fetch Target Product
  const product = await productRepo.findById(input.productId);
  if (!product) {
    throw new DomainError("ProductNotFound", `Product ${input.productId} not found`, 404);
  }

  let oldStock: number;
  let targetStock: number;
  let updatedProduct: Product;

  if (typeof input.delta === "number") {
    if (!Number.isInteger(input.delta)) {
      throw new DomainError("ValidationError", "Delta must be an integer", 400);
    }
    if (
      input.delta < -PG_MAX_INT ||
      input.delta > PG_MAX_INT ||
      product.stockQuantity + input.delta > PG_MAX_INT
    ) {
      throw new DomainError(
        "IntegerOverflow",
        "Stock quantity exceeds maximum allowed 32-bit integer limit",
        400
      );
    }
    const deltaValue = input.delta;
    try {
      if (isDatabaseMocked()) {
        const txRes = await mockDataStore.transaction(async () => {
          const saved = await productRepo.updateStock(input.productId, deltaValue);
          const prevStock = saved.stockQuantity - deltaValue;
          await auditRepo.record({
            adminUserId: input.adminUserId ?? null,
            action: "STOCK_ADJUST",
            entityType: "PRODUCT",
            entityId: input.productId,
            oldValue: JSON.stringify({ stockQuantity: prevStock }),
            newValue: JSON.stringify({ stockQuantity: saved.stockQuantity, reason: input.reason.trim() }),
          });
          return { saved, prevStock };
        });
        updatedProduct = txRes.saved;
      } else {
        const txRes = await txDb.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);
          await tx.execute(sql`SET LOCAL statement_timeout = '5s';`);
          const saved = await productRepo.updateStock(input.productId, deltaValue, tx);
          const prevStock = saved.stockQuantity - deltaValue;
          await auditRepo.record(
            {
              adminUserId: input.adminUserId ?? null,
              action: "STOCK_ADJUST",
              entityType: "PRODUCT",
              entityId: input.productId,
              oldValue: JSON.stringify({ stockQuantity: prevStock }),
              newValue: JSON.stringify({ stockQuantity: saved.stockQuantity, reason: input.reason.trim() }),
            },
            tx
          );
          return { saved, prevStock };
        });
        updatedProduct = txRes.saved;
      }
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        throw err;
      }
      if (extractPgErrorCode(err) === "22003") {
        throw new DomainError(
          "IntegerOverflow",
          "Stock quantity exceeds maximum allowed 32-bit integer limit",
          400
        );
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("INSUFFICIENT_STOCK")) {
        throw new DomainError("NegativeStockError", "Stock quantity cannot be less than 0", 400);
      }
      if (msg.toLowerCase().includes("not found")) {
        throw new DomainError("ProductNotFound", `Product ${input.productId} not found`, 404);
      }
      throw err;
    }
    targetStock = updatedProduct.stockQuantity;
    oldStock = updatedProduct.stockQuantity - input.delta;
  } else if (typeof input.newQuantity === "number") {
    if (!Number.isInteger(input.newQuantity) || input.newQuantity < 0) {
      throw new DomainError("NegativeStockError", "Stock quantity cannot be less than 0", 400);
    }
    if (input.newQuantity > PG_MAX_INT) {
      throw new DomainError(
        "IntegerOverflow",
        "Stock quantity exceeds maximum allowed 32-bit integer limit",
        400
      );
    }
    targetStock = input.newQuantity;
    if (isDatabaseMocked()) {
      const txRes = await mockDataStore.transaction(async () => {
        const locked = await productRepo.findById(input.productId);
        if (!locked) {
          throw new DomainError("ProductNotFound", `Product ${input.productId} not found`, 404);
        }
        const prevStock = locked.stockQuantity;
        const saved = await productRepo.setAbsoluteStock(input.productId, targetStock);
        await auditRepo.record({
          adminUserId: input.adminUserId ?? null,
          action: "STOCK_ADJUST",
          entityType: "PRODUCT",
          entityId: input.productId,
          oldValue: JSON.stringify({ stockQuantity: prevStock }),
          newValue: JSON.stringify({ stockQuantity: targetStock, reason: input.reason.trim() }),
        });
        return { prevStock, saved };
      });
      oldStock = txRes.prevStock;
      updatedProduct = txRes.saved;
    } else {
      const txRes = await txDb.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);
        await tx.execute(sql`SET LOCAL statement_timeout = '5s';`);
        const lockedRows = await tx
          .select()
          .from(schema.products)
          .where(eq(schema.products.id, input.productId))
          .for("update");
        const lockedProduct = lockedRows[0];
        if (!lockedProduct) {
          throw new DomainError("ProductNotFound", `Product ${input.productId} not found`, 404);
        }
        const prevStock = lockedProduct.stockQuantity;
        const saved = await productRepo.setAbsoluteStock(input.productId, targetStock, tx);
        await auditRepo.record(
          {
            adminUserId: input.adminUserId ?? null,
            action: "STOCK_ADJUST",
            entityType: "PRODUCT",
            entityId: input.productId,
            oldValue: JSON.stringify({ stockQuantity: prevStock }),
            newValue: JSON.stringify({ stockQuantity: targetStock, reason: input.reason.trim() }),
          },
          tx
        );
        return { prevStock, saved };
      });
      oldStock = txRes.prevStock;
      updatedProduct = txRes.saved;
    }
  } else {
    throw new DomainError(
      "MissingQuantityOrDelta",
      "Either newQuantity or delta must be provided",
      400
    );
  }

  const lowStockThreshold = updatedProduct.lowStockThreshold;
  const isLowStock = targetStock <= lowStockThreshold;
  if (isLowStock && oldStock > lowStockThreshold) {
    await dispatchNotificationEvent({
      type: "LOW_STOCK_ALERT",
      productName: updatedProduct.name,
      remainingStock: targetStock,
    });
  }

  return {
    productId: input.productId,
    oldStock,
    newStock: targetStock,
    isLowStock,
  };
}

export async function getLowStockAlerts(): Promise<Product[]> {
  return await productRepo.findLowStockProducts();
}
