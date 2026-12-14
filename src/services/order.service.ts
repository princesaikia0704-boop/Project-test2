/**
 * Corporate Office Store - Order Domain Service
 * Enforces ACID checkout transactions, deadlock prevention via sorted row locks,
 * dynamic auto-approval thresholds, and atomic cancellation/rejection rollbacks.
 */

import { sql } from "drizzle-orm";
import { txDb, mockDataStore } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { productRepo } from "@/repositories/product.repo";
import { orderRepo } from "@/repositories/order.repo";
import { configRepo } from "@/repositories/config.repo";
import { auditRepo } from "@/repositories/audit.repo";
import { isUuid, normalizeDepartmentUuid, normalizeUserUuid } from "@/lib/utils";
import { extractPgUniqueError } from "@/lib/auth/db-auth-utils";
import { dispatchNotificationEvent } from "@/lib/notifications/dispatch";
import { withSchemaRecovery } from "@/lib/db/ensure-schema";

const PG_MAX_INT = 2_147_483_647;

export class DomainError extends Error {
  constructor(
    public override name: string,
    message: string,
    public statusCode = 400
  ) {
    super(message);
  }
}

export interface CreateOrderInput {
  userId: string;
  userEmail?: string;
  departmentId: string;
  items: { productId: string; quantity: number }[];
  idempotencyKey?: string;
  notes?: string | null;
}

export interface CreateOrderResult {
  orderId: string;
  status: "PENDING_APPROVAL" | "APPROVED";
  totalCents: number;
  itemsCount: number;
}

function isIdempotencyUniqueViolation(err: unknown): boolean {
  const { code, constraint, detail } = extractPgUniqueError(err);
  if (code !== "23505") return false;
  const c = constraint.toLowerCase();
  if (c) {
    return c === "orders_user_idempotency_key_idx" || c.includes("idempotency");
  }
  const d = detail.toLowerCase();
  return d.includes("orders_user_idempotency_key_idx") || d.includes("idempotency_key");
}

function aggregateSortedOrderItems(
  items: { productId: string; quantity: number }[]
): { sortedProductIds: string[]; aggregated: [string, number][] } {
  const qtyMap = new Map<string, number>();
  for (const item of items) {
    qtyMap.set(item.productId, (qtyMap.get(item.productId) || 0) + item.quantity);
  }
  const sortedProductIds = Array.from(qtyMap.keys()).sort((a, b) => a.localeCompare(b));
  const aggregated: [string, number][] = sortedProductIds.map((id) => [id, qtyMap.get(id)!]);
  return { sortedProductIds, aggregated };
}

/**
 * Atomically creates an order with ACID guarantees, sorted row locks (preventing deadlocks),
 * and dynamic auto-approval threshold checks.
 *
 * @param input - Order creation payload including user, department, items, and optional idempotency key
 * @returns Details of created order (id, status, total, items count)
 * @throws {DomainError} If payload is invalid, items empty, product not found, or stock insufficient
 */
export async function createOrderWithACID(input: CreateOrderInput): Promise<CreateOrderResult> {
  // 1. Validation
  if (!input.items || !Array.isArray(input.items) || input.items.length === 0) {
    throw new DomainError("InvalidOrderPayload", "Cart items cannot be empty", 400);
  }

  for (const it of input.items) {
    if (!it.productId || typeof it.quantity !== "number" || it.quantity <= 0 || !Number.isInteger(it.quantity)) {
      throw new DomainError("InvalidQuantity", "Item quantity must be a positive integer", 400);
    }
    if (!isDatabaseMocked() && !isUuid(it.productId)) {
      throw new DomainError("InvalidProductId", "Valid product UUID is required", 400);
    }
  }

  // 2. Deadlock Elimination: Deterministically sort requested items ascending by productId
  const sortedItems = [...input.items].sort((a, b) => a.productId.localeCompare(b.productId));
  const productIds = Array.from(new Set(sortedItems.map((i) => i.productId)));

  // Aggregate duplicate items by productId for cumulative stock validation
  const aggregatedQuantities = new Map<string, number>();
  for (const item of sortedItems) {
    aggregatedQuantities.set(
      item.productId,
      (aggregatedQuantities.get(item.productId) || 0) + item.quantity
    );
  }

  const normalizedIdempotencyKey =
    typeof input.idempotencyKey === "string" && input.idempotencyKey.trim().length > 0
      ? input.idempotencyKey.trim().slice(0, 256)
      : null;
  const deptUuid = normalizeDepartmentUuid(input.departmentId);
  const userUuid = normalizeUserUuid(input.userId);

  if (normalizedIdempotencyKey) {
    const existingOrder = await orderRepo.findByUserAndIdempotencyKey(
      userUuid,
      normalizedIdempotencyKey
    );
    if (existingOrder) {
      return {
        orderId: existingOrder.id,
        status: existingOrder.status as CreateOrderResult["status"],
        totalCents: existingOrder.totalCents,
        itemsCount: existingOrder.itemsCount,
      };
    }
  }

  const lowStockWarnings: { productName: string; remainingStock: number }[] = [];
  let createdOrderNumber: string | undefined;
  let result: CreateOrderResult;

  // 3. Execution Branch: Live Neon PostgreSQL vs Mock
  if (!isDatabaseMocked()) {
    // Live PostgreSQL Mode with pooled WebSocket transaction
    try {
      result = await withSchemaRecovery(
        async () =>
          await txDb.transaction(async (tx) => {
            // Session timeouts for SLA boundaries
            await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);
            await tx.execute(sql`SET LOCAL statement_timeout = '5s';`);

            // 1. Lock Products in Ascending ID Order
            const lockedProducts = await productRepo.batchFindByIds(productIds, true, tx);
            const productMap = new Map(lockedProducts.map((p) => [p.id, p]));

            for (const [pId, totalQty] of aggregatedQuantities.entries()) {
              const prod = productMap.get(pId);
              if (!prod) {
                throw new DomainError("ProductNotFound", `Product not found: ${pId}`, 422);
              }
              if (!prod.isActive) {
                throw new DomainError("ProductUnavailable", `Product ${prod.name} is currently inactive`, 422);
              }
              if (prod.stockQuantity < totalQty) {
                throw new DomainError(
                  "InsufficientStock",
                  `Requested quantity (${totalQty}) exceeds available stock (${prod.stockQuantity}) for ${prod.name}`,
                  422
                );
              }
            }

            let calculatedTotalCents = 0;
            const itemsData: { productId: string; quantity: number; unitPriceCents: number; totalPriceCents: number }[] = [];

            for (const item of sortedItems) {
              const prod = productMap.get(item.productId)!;
              const lineTotal = prod.priceCents * item.quantity;
              if (!Number.isSafeInteger(lineTotal) || lineTotal > PG_MAX_INT || calculatedTotalCents + lineTotal > PG_MAX_INT) {
                throw new DomainError("IntegerOverflow", "Order total exceeds maximum allowed integer value", 400);
              }
              calculatedTotalCents += lineTotal;
              itemsData.push({
                productId: item.productId,
                quantity: item.quantity,
                unitPriceCents: prod.priceCents,
                totalPriceCents: lineTotal,
              });
            }

            // Decrease available stock count in the database by ordered quantity (sorted deterministically)
            for (const [pId, totalQty] of aggregatedQuantities.entries()) {
              await productRepo.updateStock(pId, -totalQty, tx);
            }

            for (const [pId, totalQty] of aggregatedQuantities.entries()) {
              const prod = productMap.get(pId);
              if (prod) {
                const newStock = prod.stockQuantity - totalQty;
                if (newStock <= prod.lowStockThreshold && prod.stockQuantity > prod.lowStockThreshold) {
                  lowStockWarnings.push({ productName: prod.name, remainingStock: newStock });
                }
              }
            }

            // 2. Dynamic Auto-Approval Threshold Check
            const storeSettings = await configRepo.getStoreSettings(tx);
            const threshold = storeSettings?.autoApproveLimitCents ?? 10000;
            const status: "APPROVED" | "PENDING_APPROVAL" =
              calculatedTotalCents < threshold ? "APPROVED" : "PENDING_APPROVAL";

            // 3. Insert Order Record and Items in database (after product locks)
            const { order, items } = await orderRepo.createOrderRecord(
              {
                userId: userUuid,
                departmentId: deptUuid,
                totalCents: calculatedTotalCents,
                status,
                notes: input.notes || null,
                idempotencyKey: normalizedIdempotencyKey,
                approvedByUserId: null,
                rejectionReason: null,
              },
              itemsData,
              tx
            );
            createdOrderNumber = order.orderNumber;

            return {
              orderId: order.id,
              status,
              totalCents: calculatedTotalCents,
              itemsCount: items.length,
            };
          })
      );
    } catch (err) {
      // Catch DB unique idempotency constraint OUTSIDE txDb.transaction so stock deductions roll back cleanly
      if (normalizedIdempotencyKey && isIdempotencyUniqueViolation(err)) {
        const existingOrder = await orderRepo.findByUserAndIdempotencyKey(
          userUuid,
          normalizedIdempotencyKey
        );
        if (existingOrder) {
          return {
            orderId: existingOrder.id,
            status: existingOrder.status as CreateOrderResult["status"],
            totalCents: existingOrder.totalCents,
            itemsCount: existingOrder.itemsCount,
          };
        }
      }
      if (err instanceof Error && err.message.includes("INSUFFICIENT_STOCK")) {
        throw new DomainError("InsufficientStock", "One or more items do not have sufficient stock", 422);
      }
      throw err;
    }
  } else {
    try {
      result = await mockDataStore.transaction(async () => {
        // 3.1 Verify Products & Inventory
        for (const [pId, totalQty] of aggregatedQuantities.entries()) {
          const prod = mockDataStore.getProductById(pId);
          if (!prod) {
            throw new DomainError("ProductNotFound", `Product not found: ${pId}`, 422);
          }
          if (!prod.isActive) {
            throw new DomainError("ProductUnavailable", `Product ${prod.name} is currently inactive`, 422);
          }
          if (prod.stockQuantity < totalQty) {
            throw new DomainError(
              "InsufficientStock",
              `Requested quantity (${totalQty}) exceeds available stock (${prod.stockQuantity}) for ${prod.name}`,
              422
            );
          }
        }

        let calculatedTotalCents = 0;
        const itemsData: { productId: string; quantity: number; unitPriceCents: number }[] = [];

        for (const item of sortedItems) {
          const prod = mockDataStore.getProductById(item.productId)!;
          const lineTotal = prod.priceCents * item.quantity;
          if (!Number.isSafeInteger(lineTotal) || lineTotal > PG_MAX_INT || calculatedTotalCents + lineTotal > PG_MAX_INT) {
            throw new DomainError("IntegerOverflow", "Order total exceeds maximum allowed integer value", 400);
          }
          calculatedTotalCents += lineTotal;
          itemsData.push({
            productId: item.productId,
            quantity: item.quantity,
            unitPriceCents: prod.priceCents,
          });
        }

        // Decrease available stock count in the database by ordered quantity
        for (const [pId, totalQty] of aggregatedQuantities.entries()) {
          mockDataStore.updateStock(pId, -totalQty);
        }

        for (const [pId, totalQty] of aggregatedQuantities.entries()) {
          const prod = mockDataStore.getProductById(pId);
          if (prod && prod.stockQuantity <= prod.lowStockThreshold && prod.stockQuantity + totalQty > prod.lowStockThreshold) {
            lowStockWarnings.push({ productName: prod.name, remainingStock: prod.stockQuantity });
          }
        }

        // 3.5 Dynamic Auto-Approval Threshold Check
        const storeSettings = mockDataStore.getStoreSettings();
        const threshold = storeSettings?.autoApproveLimitCents ?? 10000;
        const status: "APPROVED" | "PENDING_APPROVAL" =
          calculatedTotalCents < threshold ? "APPROVED" : "PENDING_APPROVAL";

        // 3.6 Create Order & Order Items via repository (supports spy injection and mock parity)
        const created = await orderRepo.createOrderRecord(
          {
            userId: userUuid,
            departmentId: deptUuid,
            totalCents: calculatedTotalCents,
            status,
            notes: input.notes || null,
            idempotencyKey: normalizedIdempotencyKey,
            approvedByUserId: null,
            rejectionReason: null,
          },
          itemsData.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            unitPriceCents: i.unitPriceCents,
            totalPriceCents: i.unitPriceCents * i.quantity,
          }))
        );
        createdOrderNumber = created.order.orderNumber;

        return {
          orderId: created.order.id,
          status,
          totalCents: calculatedTotalCents,
          itemsCount: created.items.length,
        };
      });
    } catch (err) {
      if (normalizedIdempotencyKey && isIdempotencyUniqueViolation(err)) {
        const existingOrder = await orderRepo.findByUserAndIdempotencyKey(
          userUuid,
          normalizedIdempotencyKey
        );
        if (existingOrder) {
          return {
            orderId: existingOrder.id,
            status: existingOrder.status as CreateOrderResult["status"],
            totalCents: existingOrder.totalCents,
            itemsCount: existingOrder.itemsCount,
          };
        }
      }
      throw err;
    }
  }

  // Post-commit non-blocking notifications
  const notifications: Promise<void>[] = [];
  if (result.status === "PENDING_APPROVAL") {
    notifications.push(
      dispatchNotificationEvent({
        type: "APPROVAL_NEEDED",
        orderId: result.orderId,
        orderNumber: createdOrderNumber,
        status: result.status,
        totalCents: result.totalCents,
        userId: input.userId,
      })
    );
  }
  if (input.userEmail) {
    notifications.push(
      dispatchNotificationEvent({
        type: "ORDER_CREATED",
        orderId: result.orderId,
        orderNumber: createdOrderNumber,
        status: result.status,
        totalCents: result.totalCents,
        userId: input.userId,
        recipient: input.userEmail,
      })
    );
  }
  for (const warn of lowStockWarnings) {
    notifications.push(
      dispatchNotificationEvent({
        type: "LOW_STOCK_ALERT",
        productName: warn.productName,
        remainingStock: warn.remainingStock,
      })
    );
  }
  if (notifications.length > 0) {
    await Promise.allSettled(notifications);
  }

  return result;
}

/**
 * Approves a pending purchase order and records an immutable audit log entry.
 *
 * @param orderId - UUID of the order to approve
 * @param managerUserId - UUID of the approving manager
 * @param comment - Optional approval comments or notes
 * @throws {DomainError} If order does not exist or is not in PENDING_APPROVAL status
 */
export async function approveOrder(
  orderId: string,
  managerUserId: string,
  comment?: string,
  actorContext?: { role: "MANAGER" | "ADMIN"; departmentId: string | null }
): Promise<void> {
  const order = await orderRepo.findByIdWithItems(orderId);
  if (!order) {
    throw new DomainError("OrderNotFound", `Order ${orderId} not found`, 404);
  }

  // Enforce department isolation & prevent self-approval for Managers (Admins can decide on any order)
  if (actorContext) {
    if (
      actorContext.role === "MANAGER" &&
      (!actorContext.departmentId || order.departmentId !== actorContext.departmentId)
    ) {
      throw new DomainError("Forbidden", "Cannot approve order outside your department", 403);
    }
    const normalizedActorId = normalizeUserUuid(managerUserId);
    if (
      actorContext.role !== "ADMIN" &&
      (order.userId === managerUserId || order.userId === normalizedActorId)
    ) {
      throw new DomainError("Forbidden", "Cannot approve your own purchase order", 403);
    }
  }

  if (order.status === "APPROVED") {
    throw new DomainError("OrderAlreadyResolved", "Order is already approved", 409);
  }
  if (order.status === "CANCELLED") {
    throw new DomainError("InvalidOrderState", "Cannot approve a cancelled order", 409);
  }
  if (order.status !== "PENDING_APPROVAL") {
    throw new DomainError("OrderAlreadyResolved", `Order is in status ${order.status}`, 409);
  }

  if (isDatabaseMocked()) {
    await mockDataStore.transaction(async () => {
      await orderRepo.updatePendingStatusAtomically(orderId, "APPROVED", managerUserId, null);
    });
  } else {
    await withSchemaRecovery(
      async () =>
        await txDb.transaction(async (tx) => {
          await orderRepo.updatePendingStatusAtomically(orderId, "APPROVED", managerUserId, null, tx);
        })
    );
  }

  await auditRepo.record({
    adminUserId: managerUserId,
    action: "APPROVE",
    entityType: "ORDER",
    entityId: orderId,
    oldValue: JSON.stringify({ status: order.status }),
    newValue: JSON.stringify({ status: "APPROVED", comment: comment || null }),
  });

  if (order.user?.email) {
    await dispatchNotificationEvent({
      type: "ORDER_APPROVED",
      orderId,
      orderNumber: order.orderNumber,
      status: "APPROVED",
      userId: order.userId,
      recipient: order.user.email,
    });
  }
}

/**
 * Rejects a pending purchase order, restoring reserved product stock quantities
 * and recording an audit trail.
 * Enforces department ownership and atomic pending-state lock to prevent double restores.
 */
export async function rejectOrder(
  orderId: string,
  managerUserId: string,
  reason: string,
  actorContext?: { role: "MANAGER" | "ADMIN"; departmentId: string | null }
): Promise<void> {
  if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
    throw new DomainError("MissingRejectionReason", "Rejection reason comment is required", 400);
  }

  const order = await orderRepo.findByIdWithItems(orderId);
  if (!order) {
    throw new DomainError("OrderNotFound", `Order ${orderId} not found`, 404);
  }

  if (actorContext) {
    if (
      actorContext.role === "MANAGER" &&
      (!actorContext.departmentId || order.departmentId !== actorContext.departmentId)
    ) {
      throw new DomainError("Forbidden", "Cannot reject order outside your department", 403);
    }
    const normalizedActorId = normalizeUserUuid(managerUserId);
    if (
      actorContext.role !== "ADMIN" &&
      (order.userId === managerUserId || order.userId === normalizedActorId)
    ) {
      throw new DomainError("Forbidden", "Cannot reject your own purchase order via approval endpoint", 403);
    }
  }

  if (order.status !== "PENDING_APPROVAL") {
    throw new DomainError("OrderAlreadyResolved", `Order is in status ${order.status}`, 409);
  }

  if (!isDatabaseMocked()) {
    const { sortedProductIds, aggregated } = aggregateSortedOrderItems(order.items);
    await withSchemaRecovery(
      async () =>
        await txDb.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);
          await tx.execute(sql`SET LOCAL statement_timeout = '5s';`);
          // 1. Lock Products FIRST in deterministic ascending ID order (matches createOrderWithACID)
          if (sortedProductIds.length > 0) {
            await productRepo.batchFindByIds(sortedProductIds, true, tx);
          }
          // 2. Atomically transition PENDING_APPROVAL -> REJECTED SECOND (eliminates TOCTOU double-refund)
          await orderRepo.updatePendingStatusAtomically(orderId, "REJECTED", managerUserId, reason.trim(), tx);
          // 3. Restore Stock deterministically by productId THIRD
          for (const [productId, qty] of aggregated) {
            await productRepo.updateStock(productId, qty, tx);
          }
        })
    );
  } else {
    await mockDataStore.transaction(async () => {
      await orderRepo.updatePendingStatusAtomically(orderId, "REJECTED", managerUserId, reason.trim());
    });
  }

  await auditRepo.record({
    adminUserId: managerUserId,
    action: "REJECT",
    entityType: "ORDER",
    entityId: orderId,
    oldValue: JSON.stringify({ status: order.status }),
    newValue: JSON.stringify({ status: "REJECTED", reason: reason.trim() }),
  });

  if (order.user?.email) {
    await dispatchNotificationEvent({
      type: "ORDER_REJECTED",
      orderId,
      orderNumber: order.orderNumber,
      status: "REJECTED",
      rejectionReason: reason.trim(),
      userId: order.userId,
      recipient: order.user.email,
    });
  }
}

/**
 * Cancels a pending order placed by a user, safely restoring inventory stock
 * and logging the event.
 */
export async function cancelOrder(
  orderId: string,
  userId: string,
  reason?: string,
  isAdmin = false
): Promise<void> {
  if (!userId || !userId.trim()) {
    throw new DomainError("Unauthorized", "User identity is required", 401);
  }

  const order = await orderRepo.findByIdWithItems(orderId);
  if (!order) {
    throw new DomainError("OrderNotFound", `Order ${orderId} not found`, 404);
  }

  const normalizedUserId = normalizeUserUuid(userId);
  if (!isAdmin && order.userId !== userId && order.userId !== normalizedUserId) {
    throw new DomainError("Forbidden", "Cannot cancel order belonging to another user", 403);
  }

  if (order.status === "APPROVED") {
    throw new DomainError("InvalidOrderState", "Approved orders cannot be self-cancelled", 400);
  }
  if (order.status === "CANCELLED") {
    throw new DomainError("InvalidOrderState", "Order is already cancelled", 400);
  }
  if (order.status !== "PENDING_APPROVAL") {
    throw new DomainError("InvalidOrderState", `Cannot cancel order in status ${order.status}`, 400);
  }

  if (!isDatabaseMocked()) {
    const { sortedProductIds, aggregated } = aggregateSortedOrderItems(order.items);
    await withSchemaRecovery(
      async () =>
        await txDb.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);
          await tx.execute(sql`SET LOCAL statement_timeout = '5s';`);
          // 1. Lock Products FIRST in deterministic ascending ID order (matches createOrderWithACID)
          if (sortedProductIds.length > 0) {
            await productRepo.batchFindByIds(sortedProductIds, true, tx);
          }
          // 2. Atomically transition PENDING_APPROVAL -> CANCELLED SECOND (eliminates TOCTOU double-refund)
          await orderRepo.updatePendingStatusAtomically(orderId, "CANCELLED", null, reason || null, tx);
          // 3. Restore Stock deterministically by productId THIRD
          for (const [productId, qty] of aggregated) {
            await productRepo.updateStock(productId, qty, tx);
          }
        })
    );
  } else {
    await mockDataStore.transaction(async () => {
      await orderRepo.updatePendingStatusAtomically(orderId, "CANCELLED", null, reason || null);
    });
  }

  await auditRepo.record({
    adminUserId: userId,
    action: "UPDATE",
    entityType: "ORDER",
    entityId: orderId,
    oldValue: JSON.stringify({ status: order.status }),
    newValue: JSON.stringify({ status: "CANCELLED", reason: reason || null }),
  });
}
