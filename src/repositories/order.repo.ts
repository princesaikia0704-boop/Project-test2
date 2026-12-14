/**
 * Corporate Office Store - Order Repository
 * Handles transactional order placement, relations expansion, approval queue, and state mutations.
 */

import { randomBytes } from "crypto";
import { desc, eq, and, inArray, sql, SQL } from "drizzle-orm";
import { db, schema, mockDataStore, DbTransaction } from "@/lib/db";
import type { OrderRecord } from "@/lib/mock/mock-store";
import type { UserSeed } from "@/lib/mock/seed-data";
import {
  Order,
  NewOrder,
  OrderItem,
  NewOrderItem,
  User,
  Department,
  Product,
} from "@/lib/db/schema";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { normalizeDepartmentUuid, normalizeUserUuid } from "@/lib/utils";
import { extractPgUniqueError } from "@/lib/auth/db-auth-utils";
import { withSchemaRecovery } from "@/lib/db/ensure-schema";

export interface EnrichedOrderItem extends OrderItem {
  productName: string;
  product?: Product;
}

export interface EnrichedOrder extends Order {
  userName: string;
  userEmail: string | null;
  departmentName: string;
  items: EnrichedOrderItem[];
}

export interface OrderWithRelations extends Order {
  items: (OrderItem & { product?: Product })[];
  user?: User;
  department?: Department;
}

function normalizeMockOrder(order: OrderRecord): Order {
  return {
    ...order,
    idempotencyKey: order.idempotencyKey ?? null,
  };
}

function normalizeMockUser(user: UserSeed): User {
  return {
    ...user,
    passwordHash: user.passwordHash ?? null,
    sessionVersion: user.sessionVersion ?? 1,
    failedLoginAttempts: user.failedLoginAttempts ?? 0,
    lockedUntil: user.lockedUntil ?? null,
  };
}

function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randomPart = randomBytes(3).toString("hex").toUpperCase();
  return `ORD-${datePart}-${randomPart}`;
}

function isOrderNumberCollision(err: unknown): boolean {
  const { code, constraint, detail } = extractPgUniqueError(err);
  if (code !== "23505") return false;
  const c = constraint.toLowerCase();
  if (c) {
    if (c.includes("idempotency")) return false;
    return c === "orders_order_number_idx" || c.includes("order_number");
  }
  const d = detail.toLowerCase();
  if (d.includes("idempotency")) return false;
  return d.includes("orders_order_number_idx") || d.includes("order_number");
}

export interface ListOrdersOptions {
  userId?: string;
  departmentId?: string;
  status?: Order["status"];
  limit?: number;
  offset?: number;
}

export interface IOrderRepository {
  createOrderRecord(
    orderData: Omit<NewOrder, "id" | "orderNumber" | "createdAt" | "updatedAt">,
    itemsData: Omit<NewOrderItem, "id" | "orderId" | "createdAt">[],
    tx?: DbTransaction
  ): Promise<{ order: Order; items: OrderItem[] }>;
  findByIdWithItems(orderId: string, tx?: DbTransaction): Promise<OrderWithRelations | null>;
  findByUserAndIdempotencyKey(
    userId: string,
    idempotencyKey: string,
    tx?: DbTransaction
  ): Promise<(Order & { itemsCount: number }) | null>;
  listByUserId(userId: string, options?: { limit?: number; offset?: number }): Promise<Order[]>;
  listPendingApprovals(departmentId?: string, options?: { limit?: number; offset?: number }): Promise<EnrichedOrder[]>;
  listDepartmentOrders(departmentId?: string, options?: { status?: Order["status"]; limit?: number; offset?: number }): Promise<EnrichedOrder[]>;
  updateStatus(
    orderId: string,
    status: Order["status"],
    approvedByUserId?: string | null,
    rejectionReason?: string | null,
    tx?: DbTransaction
  ): Promise<Order>;
  updatePendingStatusAtomically(
    orderId: string,
    status: Extract<Order["status"], "APPROVED" | "REJECTED" | "CANCELLED">,
    approvedByUserId?: string | null,
    rejectionReason?: string | null,
    tx?: DbTransaction
  ): Promise<Order>;
  cancelOrder(orderId: string, userId: string, tx?: DbTransaction): Promise<Order>;
}

export class OrderRepository implements IOrderRepository {
  async createOrderRecord(
    orderData: Omit<NewOrder, "id" | "orderNumber" | "createdAt" | "updatedAt">,
    itemsData: Omit<NewOrderItem, "id" | "orderId" | "createdAt">[],
    tx?: DbTransaction
  ): Promise<{ order: Order; items: OrderItem[] }> {
    if (isDatabaseMocked()) {
      const res = mockDataStore.createOrder(
        {
          userId: orderData.userId,
          departmentId: orderData.departmentId,
          totalCents: orderData.totalCents,
          status: orderData.status ?? "PENDING_APPROVAL",
          approvedByUserId: orderData.approvedByUserId ?? null,
          rejectionReason: orderData.rejectionReason ?? null,
          notes: orderData.notes ?? null,
          idempotencyKey: orderData.idempotencyKey ?? null,
        },
        itemsData.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
        }))
      );
      return {
        order: normalizeMockOrder(res.order),
        items: res.items,
      };
    }

    const maxAttempts = 5;
    let createdOrder: Order | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const orderNumber = generateOrderNumber();
      const valuesToInsert = {
        ...orderData,
        idempotencyKey: orderData.idempotencyKey ?? null,
        orderNumber,
      };

      try {
        if (tx) {
          // Nested savepoint prevents a 23505 on order_number from aborting the outer tx (25P02)
          const [inserted] = await tx.transaction(async (sp) => {
            return await sp
              .insert(schema.orders)
              .values(valuesToInsert)
              .returning();
          });
          createdOrder = inserted;
        } else {
          const [inserted] = await db
            .insert(schema.orders)
            .values(valuesToInsert)
            .returning();
          createdOrder = inserted;
        }
        break;
      } catch (err) {
        if (isOrderNumberCollision(err) && attempt < maxAttempts) {
          continue;
        }
        throw err;
      }
    }

    if (!createdOrder) {
      throw new Error("Failed to generate a unique order number after maximum retries");
    }

    const lineItemsToInsert = itemsData.map((item) => ({
      ...item,
      orderId: createdOrder.id,
    }));

    const createdItems = tx
      ? await tx
          .insert(schema.orderItems)
          .values(lineItemsToInsert)
          .returning()
      : await db
          .insert(schema.orderItems)
          .values(lineItemsToInsert)
          .returning();

    return { order: createdOrder, items: createdItems };
  }

  async findByUserAndIdempotencyKey(
    userId: string,
    idempotencyKey: string,
    tx?: DbTransaction
  ): Promise<(Order & { itemsCount: number }) | null> {
    if (!idempotencyKey) return null;

    if (isDatabaseMocked()) {
      let normalized = userId;
      try {
        normalized = normalizeUserUuid(userId);
      } catch {
        normalized = userId;
      }
      const found =
        mockDataStore.findOrderByUserAndIdempotencyKey(normalized, idempotencyKey) ??
        (normalized !== userId
          ? mockDataStore.findOrderByUserAndIdempotencyKey(userId, idempotencyKey)
          : null);
      return found
        ? { ...normalizeMockOrder(found), itemsCount: found.itemsCount }
        : null;
    }

    const validUserId = normalizeUserUuid(userId);
    const idempWhere = and(
      eq(schema.orders.userId, validUserId),
      eq(schema.orders.idempotencyKey, idempotencyKey)
    );

    const runQuery = async () => {
      const [order] = tx
        ? await tx.select().from(schema.orders).where(idempWhere).limit(1)
        : await db.select().from(schema.orders).where(idempWhere).limit(1);

      if (!order) return null;

      const countRows = tx
        ? await tx
            .select({ count: sql<number>`count(*)` })
            .from(schema.orderItems)
            .where(eq(schema.orderItems.orderId, order.id))
        : await db
            .select({ count: sql<number>`count(*)` })
            .from(schema.orderItems)
            .where(eq(schema.orderItems.orderId, order.id));

      return {
        ...order,
        itemsCount: Number(countRows[0]?.count ?? 0),
      };
    };

    return tx ? await runQuery() : await withSchemaRecovery(runQuery);
  }

  async findByIdWithItems(orderId: string, tx?: DbTransaction): Promise<OrderWithRelations | null> {
    if (isDatabaseMocked()) {
      const detailed = mockDataStore.getOrderById(orderId);
      if (!detailed) return null;
      return {
        ...normalizeMockOrder(detailed),
        items: detailed.items,
        user: detailed.user ? normalizeMockUser(detailed.user) : undefined,
        department: detailed.department,
      };
    }

    const runQuery = async (): Promise<OrderWithRelations | null> => {
      const [order] = tx
        ? await tx
            .select()
            .from(schema.orders)
            .where(eq(schema.orders.id, orderId))
            .limit(1)
        : await db
            .select()
            .from(schema.orders)
            .where(eq(schema.orders.id, orderId))
            .limit(1);

      if (!order) return null;

      const items = tx
        ? await tx
            .select()
            .from(schema.orderItems)
            .leftJoin(schema.products, eq(schema.orderItems.productId, schema.products.id))
            .where(eq(schema.orderItems.orderId, orderId))
        : await db
            .select()
            .from(schema.orderItems)
            .leftJoin(schema.products, eq(schema.orderItems.productId, schema.products.id))
            .where(eq(schema.orderItems.orderId, orderId));

      const [user] = tx
        ? await tx
            .select()
            .from(schema.users)
            .where(eq(schema.users.id, order.userId))
            .limit(1)
        : await db
            .select()
            .from(schema.users)
            .where(eq(schema.users.id, order.userId))
            .limit(1);

      const [department] = tx
        ? await tx
            .select()
            .from(schema.departments)
            .where(eq(schema.departments.id, order.departmentId))
            .limit(1)
        : await db
            .select()
            .from(schema.departments)
            .where(eq(schema.departments.id, order.departmentId))
            .limit(1);

      return {
        ...order,
        items: items.map((row) => ({
          ...row.order_items,
          product: row.products ?? undefined,
        })),
        user: user ?? undefined,
        department: department ?? undefined,
      };
    };

    return tx ? await runQuery() : await withSchemaRecovery(runQuery);
  }

  async listByUserId(userId: string, options?: { limit?: number; offset?: number }): Promise<Order[]> {
    if (isDatabaseMocked()) {
      const orders = mockDataStore.getOrders({
        userId,
        limit: options?.limit,
        offset: options?.offset,
      });
      return orders.map(normalizeMockOrder);
    }

    const validUserId = normalizeUserUuid(userId);
    return await withSchemaRecovery(
      async () =>
        await db
          .select()
          .from(schema.orders)
          .where(eq(schema.orders.userId, validUserId))
          .orderBy(desc(schema.orders.createdAt))
          .limit(options?.limit ?? 50)
          .offset(options?.offset ?? 0)
    );
  }

  private async listEnrichedOrdersLive(
    whereClause: SQL | undefined,
    limit: number,
    offset: number
  ): Promise<EnrichedOrder[]> {
    return await withSchemaRecovery(async () => {
      const joinedRows = await db
        .select({
          order: schema.orders,
          userName: schema.users.name,
          userEmail: schema.users.email,
          departmentName: schema.departments.name,
        })
        .from(schema.orders)
        .leftJoin(schema.users, eq(schema.orders.userId, schema.users.id))
        .leftJoin(schema.departments, eq(schema.orders.departmentId, schema.departments.id))
        .where(whereClause)
        .orderBy(desc(schema.orders.createdAt))
        .limit(limit)
        .offset(offset);

      const orderIds = joinedRows.map((r) => r.order.id);
      const itemsByOrderId = new Map<string, EnrichedOrderItem[]>();

      if (orderIds.length > 0) {
        const itemRows = await db
          .select({
            item: schema.orderItems,
            product: schema.products,
          })
          .from(schema.orderItems)
          .leftJoin(schema.products, eq(schema.orderItems.productId, schema.products.id))
          .where(inArray(schema.orderItems.orderId, orderIds));

        for (const row of itemRows) {
          const list = itemsByOrderId.get(row.item.orderId) ?? [];
          list.push({
            ...row.item,
            productName: row.product?.name || row.item.productId,
            product: row.product ?? undefined,
          });
          itemsByOrderId.set(row.item.orderId, list);
        }
      }

      return joinedRows.map((row) => ({
        ...row.order,
        notes: row.order.notes ?? null,
        userName: row.userName || row.userEmail || row.order.userId,
        userEmail: row.userEmail ?? null,
        departmentName: row.departmentName || row.order.departmentId,
        items: itemsByOrderId.get(row.order.id) ?? [],
      }));
    });
  }

  async listPendingApprovals(
    departmentId?: string,
    options?: { limit?: number; offset?: number }
  ): Promise<EnrichedOrder[]> {
    if (isDatabaseMocked()) {
      const orders = mockDataStore.getOrders({
        departmentId,
        status: "PENDING_APPROVAL",
        limit: options?.limit,
        offset: options?.offset,
      });
      return orders.map((o) => {
        const detailed = mockDataStore.getOrderById(o.id);
        const enrichedItems: EnrichedOrderItem[] = (detailed?.items ?? []).map((it) => ({
          ...it,
          productName: it.product?.name || it.productId,
          product: it.product,
        }));
        return {
          ...normalizeMockOrder(o),
          notes: o.notes ?? null,
          items: enrichedItems,
          userName: detailed?.user?.name || detailed?.user?.email || o.userId,
          userEmail: detailed?.user?.email ?? null,
          departmentName: detailed?.department?.name || o.departmentId,
        };
      });
    }

    const conditions: SQL[] = [eq(schema.orders.status, "PENDING_APPROVAL")];
    if (departmentId) {
      const validDeptId = normalizeDepartmentUuid(departmentId);
      conditions.push(eq(schema.orders.departmentId, validDeptId));
    }

    return await this.listEnrichedOrdersLive(
      and(...conditions),
      options?.limit ?? 50,
      options?.offset ?? 0
    );
  }

  async listDepartmentOrders(
    departmentId?: string,
    options?: { status?: Order["status"]; limit?: number; offset?: number }
  ): Promise<EnrichedOrder[]> {
    if (isDatabaseMocked()) {
      const orders = mockDataStore.getOrders({
        departmentId,
        status: options?.status,
        limit: options?.limit ?? 100,
        offset: options?.offset ?? 0,
      });
      return orders.map((o) => {
        const detailed = mockDataStore.getOrderById(o.id);
        const enrichedItems: EnrichedOrderItem[] = (detailed?.items ?? []).map((it) => ({
          ...it,
          productName: it.product?.name || it.productId,
          product: it.product,
        }));
        return {
          ...normalizeMockOrder(o),
          notes: o.notes ?? null,
          items: enrichedItems,
          userName: detailed?.user?.name || detailed?.user?.email || o.userId,
          userEmail: detailed?.user?.email ?? null,
          departmentName: detailed?.department?.name || o.departmentId,
        };
      });
    }

    const conditions: SQL[] = [];
    if (departmentId) {
      const validDeptId = normalizeDepartmentUuid(departmentId);
      conditions.push(eq(schema.orders.departmentId, validDeptId));
    }
    if (options?.status) {
      conditions.push(eq(schema.orders.status, options.status));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    return await this.listEnrichedOrdersLive(
      whereClause,
      options?.limit ?? 100,
      options?.offset ?? 0
    );
  }

  async updateStatus(
    orderId: string,
    status: Order["status"],
    approvedByUserId?: string | null,
    rejectionReason?: string | null,
    tx?: DbTransaction
  ): Promise<Order> {
    if (isDatabaseMocked()) {
      return normalizeMockOrder(
        mockDataStore.updateOrderStatus(
          orderId,
          status,
          approvedByUserId ?? undefined,
          rejectionReason ?? undefined
        )
      );
    }

    const updatePayload: Partial<NewOrder> = {
      status,
      updatedAt: new Date(),
    };

    if (approvedByUserId !== undefined) {
      updatePayload.approvedByUserId = approvedByUserId ? normalizeUserUuid(approvedByUserId) : null;
    }
    if (rejectionReason !== undefined) {
      updatePayload.rejectionReason = rejectionReason;
    }

    const [updated] = tx
      ? await tx
          .update(schema.orders)
          .set(updatePayload)
          .where(eq(schema.orders.id, orderId))
          .returning()
      : await db
          .update(schema.orders)
          .set(updatePayload)
          .where(eq(schema.orders.id, orderId))
          .returning();

    if (!updated) {
      throw new Error(`Order not found: ${orderId}`);
    }

    return updated;
  }

  async updatePendingStatusAtomically(
    orderId: string,
    status: Extract<Order["status"], "APPROVED" | "REJECTED" | "CANCELLED">,
    approvedByUserId?: string | null,
    rejectionReason?: string | null,
    tx?: DbTransaction
  ): Promise<Order> {
    if (isDatabaseMocked()) {
      const existing = mockDataStore.getOrderById(orderId);
      if (!existing) {
        const notFoundErr = new Error(`Order not found: ${orderId}`) as Error & { statusCode?: number };
        notFoundErr.name = "OrderNotFound";
        notFoundErr.statusCode = 404;
        throw notFoundErr;
      }
      if (existing.status !== "PENDING_APPROVAL") {
        const conflictErr = new Error(`Order is already in state ${existing.status}`) as Error & { statusCode?: number };
        conflictErr.name = "OrderAlreadyResolved";
        conflictErr.statusCode = 409;
        throw conflictErr;
      }
      return normalizeMockOrder(
        mockDataStore.updateOrderStatus(
          orderId,
          status,
          approvedByUserId ?? null,
          rejectionReason ?? null
        )
      );
    }

    const updatePayload: Partial<NewOrder> = {
      status,
      updatedAt: new Date(),
    };
    if (approvedByUserId !== undefined) {
      updatePayload.approvedByUserId = approvedByUserId ? normalizeUserUuid(approvedByUserId) : null;
    }
    if (rejectionReason !== undefined) {
      updatePayload.rejectionReason = rejectionReason;
    }

    const pendingWhere = and(
      eq(schema.orders.id, orderId),
      eq(schema.orders.status, "PENDING_APPROVAL")
    );
    const [updated] = tx
      ? await tx
          .update(schema.orders)
          .set(updatePayload)
          .where(pendingWhere)
          .returning()
      : await db
          .update(schema.orders)
          .set(updatePayload)
          .where(pendingWhere)
          .returning();

    if (!updated) {
      const conflictErr = new Error(`Order ${orderId} was already resolved or does not exist`) as Error & { statusCode?: number };
      conflictErr.name = "OrderAlreadyResolved";
      conflictErr.statusCode = 409;
      throw conflictErr;
    }

    return updated;
  }

  async cancelOrder(orderId: string, userId: string, tx?: DbTransaction): Promise<Order> {
    if (!userId || !userId.trim()) {
      throw new Error("Unauthorized: User ID is required");
    }

    const existing = await this.findByIdWithItems(orderId, tx);
    if (!existing) {
      throw new Error(`Order not found: ${orderId}`);
    }

    const normalizedUserId = normalizeUserUuid(userId);
    if (existing.userId !== userId && existing.userId !== normalizedUserId) {
      throw new Error("Forbidden: Cannot cancel order belonging to another user");
    }

    if (existing.status !== "PENDING_APPROVAL") {
      throw new Error(`InvalidOrderState: Cannot cancel order in state ${existing.status}`);
    }

    return await this.updatePendingStatusAtomically(orderId, "CANCELLED", null, null, tx);
  }
}

export const orderRepo = new OrderRepository();
