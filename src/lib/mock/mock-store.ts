/**
 * In-Memory Reactive Data Store & Drizzle Query Adapter
 * Provides zero-crash fallback resilience when live database is unconfigured.
 */

import { randomBytes } from "crypto";
import {
  SEED_DEPARTMENTS,
  SEED_USERS,
  SEED_CATEGORIES,
  SEED_PRODUCTS,
  SEED_STORE_SETTINGS,
  SEED_AUDIT_LOGS,
  DepartmentSeed,
  UserSeed,
  CategorySeed,
  ProductSeed,
  StoreSettingsSeed,
} from "./seed-data";

export interface OrderItemRecord {
  id: string;
  orderId: string;
  productId: string;
  quantity: number;
  unitPriceCents: number;
  totalPriceCents: number;
  createdAt: Date;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  userId: string;
  departmentId: string;
  totalCents: number;
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "FULFILLED" | "CANCELLED";
  approvedByUserId: string | null;
  rejectionReason: string | null;
  notes: string | null;
  idempotencyKey?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuditLogRecord {
  id: string;
  adminUserId: string | null;
  action: "CREATE" | "UPDATE" | "DELETE" | "APPROVE" | "REJECT" | "STOCK_ADJUST" | "CONFIG_UPDATE";
  entityType: "PRODUCT" | "CATEGORY" | "ORDER" | "STORE_SETTINGS" | "DEPARTMENT_BUDGET" | "USER" | "DEPARTMENT";
  entityId: string;
  oldValue: string | null;
  newValue: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: Date;
}

export interface PasswordResetTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

function getOrderCreatedAtTimestamp(value: unknown): number {
  const timestamp =
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? Date.parse(value)
        : NaN;

  if (!Number.isFinite(timestamp)) {
    throw new TypeError("Order createdAt must be a valid Date or date string");
  }
  return timestamp;
}

export class MockDataStore {
  public departments = new Map<string, DepartmentSeed>();
  public users = new Map<string, UserSeed>();
  public passwordResetTokens = new Map<string, PasswordResetTokenRecord>();
  public categories = new Map<string, CategorySeed>();
  public products = new Map<string, ProductSeed>();
  public orders = new Map<string, OrderRecord>();
  public orderItems = new Map<string, OrderItemRecord>();
  public storeSettings: StoreSettingsSeed = { ...SEED_STORE_SETTINGS };
  public auditLogs: AuditLogRecord[] = [];
  private txQueue: Promise<void> = Promise.resolve();

  constructor() {
    this.reset();
  }

  /**
   * Resets all store collections back to initial clean seed state.
   */
  public reset(): void {
    this.departments.clear();
    for (const d of SEED_DEPARTMENTS) this.departments.set(d.id, { ...d });

    this.users.clear();
    this.passwordResetTokens.clear();
    for (const u of SEED_USERS) this.users.set(u.id, { ...u });
    // Also register mock persona users
    this.users.set("user-bob-emp", {
      id: "user-bob-emp",
      clerkId: "mock_bob",
      email: "bob@company.com",
      name: "Bob Staff Engineer",
      role: "EMPLOYEE",
      departmentId: "10000000-0000-0000-0000-000000000001",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.users.set("user-carol-mgr", {
      id: "user-carol-mgr",
      clerkId: "mock_carol",
      email: "carol@company.com",
      name: "Carol Manager",
      role: "MANAGER",
      departmentId: "10000000-0000-0000-0000-000000000001",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.users.set("user-dave-adm", {
      id: "user-dave-adm",
      clerkId: "mock_dave",
      email: "dave@company.com",
      name: "Dave Administrator",
      role: "ADMIN",
      departmentId: "10000000-0000-0000-0000-000000000002",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Ensure Operations department and legacy slug alias exist in mock store
    if (!this.departments.has("10000000-0000-0000-0000-000000000005")) {
      this.departments.set("10000000-0000-0000-0000-000000000005", {
        id: "10000000-0000-0000-0000-000000000005",
        name: "Operations",
        code: "OPS",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    if (!this.departments.has("dept-ops")) {
      this.departments.set("dept-ops", {
        id: "dept-ops",
        name: "Operations",
        code: "OPS",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    this.categories.clear();
    for (const c of SEED_CATEGORIES) this.categories.set(c.id, { ...c });

    this.products.clear();
    for (const p of SEED_PRODUCTS) this.products.set(p.id, { ...p });

    this.orders.clear();
    this.orderItems.clear();
    this.storeSettings = { ...SEED_STORE_SETTINGS };
    this.auditLogs = SEED_AUDIT_LOGS.map((a) => ({
      ...a,
      ipAddress: a.ipAddress ?? null,
      userAgent: a.userAgent ?? null,
    }));

    // Seed realistic sample orders for instant dashboard and approvals population
    const sampleOrderId1 = "60000000-0000-0000-0000-000000000001";
    this.orders.set(sampleOrderId1, {
      id: sampleOrderId1,
      orderNumber: "ORD-SAMPLE-0001",
      userId: "30000000-0000-0000-0000-000000000001", // Alex Chen
      departmentId: "10000000-0000-0000-0000-000000000001", // Engineering
      totalCents: 7000, // ₹70
      status: "APPROVED",
      approvedByUserId: "user-carol-mgr", // Carol Manager
      rejectionReason: null,
      notes: "Sample initial order - Precision Mouse",
      idempotencyKey: null,
      createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    });
    this.orderItems.set("70000000-0000-0000-0000-000000000001", {
      id: "70000000-0000-0000-0000-000000000001",
      orderId: sampleOrderId1,
      productId: "50000000-0000-0000-0000-000000000006", // Precision Mouse
      quantity: 1,
      unitPriceCents: 7000,
      totalPriceCents: 7000,
      createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    });

    // Pending Requisition 1: Ergonomic Mesh Chair
    const pendingOrderId1 = "60000000-0000-0000-0000-000000000002";
    this.orders.set(pendingOrderId1, {
      id: pendingOrderId1,
      orderNumber: "ORD-REQ-2026-002",
      userId: "user-bob-emp", // Bob Staff Engineer
      departmentId: "10000000-0000-0000-0000-000000000001", // Engineering
      totalCents: 35000, // ₹350
      status: "PENDING_APPROVAL",
      approvedByUserId: null,
      rejectionReason: null,
      notes: "Ergonomic Mesh Task Chair for remote workstation",
      idempotencyKey: null,
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000), // 2 hours ago
      updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    });
    this.orderItems.set("70000000-0000-0000-0000-000000000002", {
      id: "70000000-0000-0000-0000-000000000002",
      orderId: pendingOrderId1,
      productId: "50000000-0000-0000-0000-000000000001", // Ergonomic Mesh Task Chair
      quantity: 1,
      unitPriceCents: 35000,
      totalPriceCents: 35000,
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    });

    // Pending Requisition 2: Standing Desk Converter
    const pendingOrderId2 = "60000000-0000-0000-0000-000000000003";
    this.orders.set(pendingOrderId2, {
      id: pendingOrderId2,
      orderNumber: "ORD-REQ-2026-003",
      userId: "30000000-0000-0000-0000-000000000001", // Alex Chen
      departmentId: "10000000-0000-0000-0000-000000000001", // Engineering
      totalCents: 19000, // ₹190
      status: "PENDING_APPROVAL",
      approvedByUserId: null,
      rejectionReason: null,
      notes: "Height-Adjustable Standing Desk Converter for sprint station",
      idempotencyKey: null,
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000), // 1 day ago
      updatedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    this.orderItems.set("70000000-0000-0000-0000-000000000003", {
      id: "70000000-0000-0000-0000-000000000003",
      orderId: pendingOrderId2,
      productId: "50000000-0000-0000-0000-000000000003", // Standing Desk Converter
      quantity: 1,
      unitPriceCents: 19000,
      totalPriceCents: 19000,
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });

    // History Requisition 3 (Rejected): Active Sitting Stool
    const rejectedOrderId = "60000000-0000-0000-0000-000000000004";
    this.orders.set(rejectedOrderId, {
      id: rejectedOrderId,
      orderNumber: "ORD-REQ-2026-004",
      userId: "user-bob-emp", // Bob Staff Engineer
      departmentId: "10000000-0000-0000-0000-000000000001", // Engineering
      totalCents: 11900, // ₹119
      status: "REJECTED",
      approvedByUserId: "user-carol-mgr",
      rejectionReason: "Quarterly ergonomic allowance exceeded. Please re-submit next fiscal cycle.",
      notes: "Active Sitting Balance Stool",
      idempotencyKey: null,
      createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), // 3 days ago
      updatedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    });
    this.orderItems.set("70000000-0000-0000-0000-000000000004", {
      id: "70000000-0000-0000-0000-000000000004",
      orderId: rejectedOrderId,
      productId: "50000000-0000-0000-0000-000000000004", // Active Sitting Stool
      quantity: 1,
      unitPriceCents: 11900,
      totalPriceCents: 11900,
      createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    });
  }

  // ---------------------------------------------------------------------------
  // CATALOG & PRODUCTS
  // ---------------------------------------------------------------------------

  public getProducts(filter?: {
    categoryId?: string;
    search?: string;
    isActive?: boolean;
    lowStockOnly?: boolean;
    limit?: number;
    offset?: number;
  }): { products: ProductSeed[]; total: number } {
    let list = Array.from(this.products.values());

    if (filter?.isActive !== undefined) {
      list = list.filter((p) => p.isActive === filter.isActive);
    }
    if (filter?.categoryId) {
      list = list.filter((p) => p.categoryId === filter.categoryId);
    }
    if (filter?.search) {
      const q = filter.search.toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q)
      );
    }
    if (filter?.lowStockOnly) {
      list = list.filter((p) => p.stockQuantity <= p.lowStockThreshold);
    }

    const total = list.length;
    const offset = filter?.offset ?? 0;
    const limit = filter?.limit ?? 50;
    const paged = list.slice(offset, offset + limit);

    return { products: paged, total };
  }

  public getProductById(id: string): ProductSeed | null {
    return this.products.get(id) ?? null;
  }

  public createProduct(data: Omit<ProductSeed, "id" | "createdAt" | "updatedAt">): ProductSeed {
    const id = `50000000-${Date.now().toString(16).padStart(12, "0")}`;
    const now = new Date();
    const product: ProductSeed = {
      id,
      ...data,
      createdAt: now,
      updatedAt: now,
    };
    this.products.set(id, product);
    return { ...product };
  }

  public updateProduct(id: string, data: Partial<ProductSeed>): ProductSeed {
    const p = this.products.get(id);
    if (!p) throw new Error(`Product not found: ${id}`);
    const updated = { ...p, ...data, updatedAt: new Date() };
    this.products.set(id, updated);
    return { ...updated };
  }

  public deleteProduct(id: string): boolean {
    return this.products.delete(id);
  }

  public updateStock(productId: string, delta: number): ProductSeed {
    const p = this.products.get(productId);
    if (!p) throw new Error(`Product not found: ${productId}`);
    const nextStock = p.stockQuantity + delta;
    if (nextStock < 0) {
      throw new Error(`INSUFFICIENT_STOCK: Product ${p.name} has only ${p.stockQuantity} remaining.`);
    }
    p.stockQuantity = nextStock;
    p.updatedAt = new Date();
    return { ...p };
  }

  // ---------------------------------------------------------------------------
  // CATEGORIES
  // ---------------------------------------------------------------------------

  public getCategories(filter?: { isActive?: boolean }): CategorySeed[] {
    let list = Array.from(this.categories.values());
    if (filter?.isActive !== undefined) {
      list = list.filter((c) => c.isActive === filter.isActive);
    }
    return list.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  public getCategoryById(id: string): CategorySeed | null {
    return this.categories.get(id) ?? null;
  }

  public createCategory(data: Omit<CategorySeed, "id" | "createdAt" | "updatedAt">): CategorySeed {
    const id = `40000000-${Date.now().toString(16).padStart(12, "0")}`;
    const now = new Date();
    const cat: CategorySeed = {
      id,
      ...data,
      createdAt: now,
      updatedAt: now,
    };
    this.categories.set(id, cat);
    return { ...cat };
  }

  public updateCategory(id: string, data: Partial<CategorySeed>): CategorySeed {
    const c = this.categories.get(id);
    if (!c) throw new Error(`Category not found: ${id}`);
    const updated = { ...c, ...data, updatedAt: new Date() };
    this.categories.set(id, updated);
    return { ...updated };
  }

  // ---------------------------------------------------------------------------
  // DEPARTMENTS
  // ---------------------------------------------------------------------------

  public getDepartments(): DepartmentSeed[] {
    return Array.from(this.departments.values());
  }

  public getDepartmentById(id: string): DepartmentSeed | null {
    return this.departments.get(id) ?? null;
  }

  // ---------------------------------------------------------------------------
  // USERS
  // ---------------------------------------------------------------------------

  public getUsers(): UserSeed[] {
    return Array.from(this.users.values());
  }

  public getUserById(id: string): UserSeed | null {
    return this.users.get(id) ?? null;
  }

  public getUserByEmail(email: string): UserSeed | null {
    for (const u of this.users.values()) {
      if (u.email.toLowerCase() === email.toLowerCase()) return { ...u };
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // ORDER PROCESSING & ACID SIMULATION
  // ---------------------------------------------------------------------------

  public createOrder(
    orderData: Omit<OrderRecord, "id" | "orderNumber" | "createdAt" | "updatedAt">,
    itemsData: { productId: string; quantity: number; unitPriceCents: number }[]
  ): { order: OrderRecord; items: OrderItemRecord[] } {
    if (orderData.idempotencyKey) {
      for (const existing of this.orders.values()) {
        if (
          existing.userId === orderData.userId &&
          existing.idempotencyKey === orderData.idempotencyKey
        ) {
          throw Object.assign(
            new Error('duplicate key value violates unique constraint "orders_user_idempotency_key_idx"'),
            { code: "23505", constraint: "orders_user_idempotency_key_idx" }
          );
        }
      }
    }

    const orderId = crypto.randomUUID();
    const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    let orderNumber = `ORD-${datePrefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const collision = Array.from(this.orders.values()).some((o) => o.orderNumber === orderNumber);
      if (!collision) break;
      orderNumber = `ORD-${datePrefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
    }
    const now = new Date();

    const order: OrderRecord = {
      id: orderId,
      orderNumber,
      ...orderData,
      idempotencyKey: orderData.idempotencyKey ?? null,
      createdAt: now,
      updatedAt: now,
    };

    const createdItems: OrderItemRecord[] = [];
    for (const it of itemsData) {
      const itemId = crypto.randomUUID();
      const rec: OrderItemRecord = {
        id: itemId,
        orderId,
        productId: it.productId,
        quantity: it.quantity,
        unitPriceCents: it.unitPriceCents,
        totalPriceCents: it.quantity * it.unitPriceCents,
        createdAt: now,
      };
      this.orderItems.set(itemId, rec);
      createdItems.push(rec);
    }

    this.orders.set(orderId, order);
    return { order, items: createdItems };
  }

  public findOrderByUserAndIdempotencyKey(
    userId: string,
    idempotencyKey: string
  ): (OrderRecord & { items: (OrderItemRecord & { product?: ProductSeed })[]; itemsCount: number }) | null {
    for (const order of this.orders.values()) {
      if (order.userId === userId && order.idempotencyKey === idempotencyKey) {
        const detailed = this.getOrderById(order.id);
        if (detailed) {
          return { ...detailed, itemsCount: detailed.items.length };
        }
      }
    }
    return null;
  }

  public getOrderById(id: string): (OrderRecord & { items: (OrderItemRecord & { product?: ProductSeed })[]; user?: UserSeed; department?: DepartmentSeed }) | null {
    const order = this.orders.get(id);
    if (!order) return null;

    const items: (OrderItemRecord & { product?: ProductSeed })[] = [];
    for (const item of this.orderItems.values()) {
      if (item.orderId === id) {
        items.push({
          ...item,
          product: this.products.get(item.productId) ?? undefined,
        });
      }
    }

    return {
      ...order,
      items,
      user: this.users.get(order.userId) ?? undefined,
      department: this.departments.get(order.departmentId) ?? undefined,
    };
  }

  public getOrders(filter?: {
    userId?: string;
    departmentId?: string;
    status?: OrderRecord["status"];
    limit?: number;
    offset?: number;
  }): OrderRecord[] {
    let list = Array.from(this.orders.values());

    if (filter?.userId) {
      list = list.filter((o) => o.userId === filter.userId);
    }
    if (filter?.departmentId) {
      list = list.filter(
        (o) =>
          o.departmentId === filter.departmentId ||
          (filter.departmentId === "dept-eng" &&
            o.departmentId === "10000000-0000-0000-0000-000000000001") ||
          (filter.departmentId === "10000000-0000-0000-0000-000000000001" &&
            o.departmentId === "dept-eng")
      );
    }
    if (filter?.status) {
      list = list.filter((o) => o.status === filter.status);
    }

    list.sort(
      (a, b) =>
        getOrderCreatedAtTimestamp(b.createdAt) -
        getOrderCreatedAtTimestamp(a.createdAt)
    );

    const offset = filter?.offset ?? 0;
    const limit = filter?.limit ?? 50;
    return list.slice(offset, offset + limit);
  }

  public updateOrderStatus(
    orderId: string,
    status: OrderRecord["status"],
    approvedByUserId?: string | null,
    rejectionReason?: string | null
  ): OrderRecord {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`Order not found: ${orderId}`);

    const oldStatus = order.status;
    order.status = status;
    order.updatedAt = new Date();

    if (approvedByUserId !== undefined) order.approvedByUserId = approvedByUserId;
    if (rejectionReason !== undefined) order.rejectionReason = rejectionReason;

    // Automatic rollback if order is rejected or cancelled
    if ((status === "REJECTED" || status === "CANCELLED") && oldStatus !== "REJECTED" && oldStatus !== "CANCELLED") {
      // Restore stock for all line items
      for (const item of this.orderItems.values()) {
        if (item.orderId === orderId) {
          const product = this.products.get(item.productId);
          if (product) {
            product.stockQuantity += item.quantity;
            product.updatedAt = new Date();
          }
        }
      }
    }

    return { ...order };
  }

  // ---------------------------------------------------------------------------
  // STORE SETTINGS
  // ---------------------------------------------------------------------------

  public getStoreSettings(): StoreSettingsSeed {
    return { ...this.storeSettings };
  }

  public updateStoreSettings(data: Partial<StoreSettingsSeed>): StoreSettingsSeed {
    const definedEntries = Object.entries(data).filter(([, val]) => val !== undefined);
    const cleanData = Object.fromEntries(definedEntries) as Partial<StoreSettingsSeed>;
    this.storeSettings = {
      ...this.storeSettings,
      ...cleanData,
      id: 1, // ensure singleton id remains 1
      updatedAt: new Date(),
    };
    return { ...this.storeSettings };
  }

  // ---------------------------------------------------------------------------
  // USERS & AUTHENTICATION
  // ---------------------------------------------------------------------------

  public findUserByEmail(email: string): UserSeed | null {
    const normalized = email.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.email.toLowerCase() === normalized) {
        return { ...u };
      }
    }
    return null;
  }

  public findUserById(id: string): UserSeed | null {
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  public createLocalUser(data: {
    email: string;
    name: string;
    passwordHash: string;
    departmentId: string | null;
  }): UserSeed {
    const existing = this.findUserByEmail(data.email);
    if (existing) {
      throw new Error("Account with this email already exists");
    }
    const id = crypto.randomUUID();
    const now = new Date();
    const created: UserSeed = {
      id,
      clerkId: `local_${id}`,
      email: data.email.trim().toLowerCase(),
      name: data.name.trim(),
      passwordHash: data.passwordHash,
      sessionVersion: 1,
      failedLoginAttempts: 0,
      lockedUntil: null,
      role: "EMPLOYEE", // Least-privilege default on self-registration
      departmentId: data.departmentId,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(id, created);
    return { ...created };
  }

  public updateUserAuth(
    userId: string,
    updates: Partial<
      Pick<UserSeed, "passwordHash" | "sessionVersion" | "failedLoginAttempts" | "lockedUntil">
    >
  ): UserSeed | null {
    const u = this.users.get(userId);
    if (!u) return null;
    const updated: UserSeed = {
      ...u,
      ...updates,
      updatedAt: new Date(),
    };
    this.users.set(userId, updated);
    return { ...updated };
  }

  public createPasswordResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date
  ): PasswordResetTokenRecord {
    // Invalidate any prior unused tokens for this user
    for (const rec of this.passwordResetTokens.values()) {
      if (rec.userId === userId && !rec.usedAt) {
        rec.usedAt = new Date();
      }
    }
    const id = crypto.randomUUID();
    const record: PasswordResetTokenRecord = {
      id,
      userId,
      tokenHash,
      expiresAt,
      usedAt: null,
      createdAt: new Date(),
    };
    this.passwordResetTokens.set(tokenHash, record);
    return { ...record };
  }

  public consumePasswordResetToken(
    tokenHash: string,
    newPasswordHash: string
  ): { userId: string } | null {
    const rec = this.passwordResetTokens.get(tokenHash);
    if (!rec) return null;
    if (rec.usedAt !== null) return null;
    if (rec.expiresAt.getTime() <= Date.now()) return null;

    rec.usedAt = new Date();
    const user = this.users.get(rec.userId);
    if (!user) return null;

    user.passwordHash = newPasswordHash;
    user.sessionVersion = (user.sessionVersion ?? 1) + 1;
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    user.updatedAt = new Date();
    this.users.set(user.id, user);
    return { userId: user.id };
  }

  // ---------------------------------------------------------------------------
  // AUDIT LOGS
  // ---------------------------------------------------------------------------

  public addAuditLog(entry: Omit<AuditLogRecord, "id" | "createdAt">): AuditLogRecord {
    const id = crypto.randomUUID ? crypto.randomUUID() : `80000000-${Date.now().toString(16)}-${Math.random().toString(36).substring(2, 9)}`;
    const rec: AuditLogRecord = {
      id,
      ...entry,
      createdAt: new Date(),
    };
    this.auditLogs.unshift(rec);
    return { ...rec };
  }

  public getFilteredAuditLogs(filter?: {
    entityType?: string;
    entityId?: string;
    adminUserId?: string;
    action?: string;
    from?: string;
    to?: string;
  }): AuditLogRecord[] {
    let list = this.auditLogs;
    if (filter?.entityType && filter.entityType !== "ALL") {
      list = list.filter((l) => l.entityType === filter.entityType);
    }
    if (filter?.action && filter.action !== "ALL") {
      list = list.filter((l) => l.action === filter.action);
    }
    if (filter?.entityId) {
      list = list.filter((l) => l.entityId === filter.entityId);
    }
    if (filter?.adminUserId) {
      list = list.filter((l) => l.adminUserId === filter.adminUserId);
    }
    if (filter?.from) {
      const fromDate = new Date(filter.from);
      list = list.filter((l) => new Date(l.createdAt) >= fromDate);
    }
    if (filter?.to) {
      const toDate = new Date(filter.to);
      toDate.setHours(23, 59, 59, 999);
      list = list.filter((l) => new Date(l.createdAt) <= toDate);
    }
    return list;
  }

  public getAuditLogs(filter?: {
    entityType?: string;
    entityId?: string;
    adminUserId?: string;
    action?: string;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  }): AuditLogRecord[] {
    const list = this.getFilteredAuditLogs(filter);
    const offset = filter?.offset ?? 0;
    const limit = filter?.limit ?? 50;
    return list.slice(offset, offset + limit);
  }

  public countAuditLogs(filter?: {
    entityType?: string;
    entityId?: string;
    adminUserId?: string;
    action?: string;
    from?: string;
    to?: string;
  }): number {
    return this.getFilteredAuditLogs(filter).length;
  }

  // ---------------------------------------------------------------------------
  // SNAPSHOT & TRANSACTION ROLLBACK
  // ---------------------------------------------------------------------------

  public snapshot(): string {
    return JSON.stringify({
      departments: Array.from(this.departments.entries()),
      users: Array.from(this.users.entries()),
      categories: Array.from(this.categories.entries()),
      products: Array.from(this.products.entries()),
      orders: Array.from(this.orders.entries()),
      orderItems: Array.from(this.orderItems.entries()),
      storeSettings: this.storeSettings,
      auditLogs: this.auditLogs,
    });
  }

  public restore(snapshotStr: string): void {
    const data = JSON.parse(snapshotStr);
    this.departments = new Map(data.departments);
    this.users = new Map(data.users);
    this.categories = new Map(data.categories);
    this.products = new Map(data.products);
    this.orders = new Map(data.orders);
    this.orderItems = new Map(data.orderItems);
    this.storeSettings = data.storeSettings;
    this.auditLogs = data.auditLogs;
  }

  public async transaction<T>(callback: () => Promise<T>): Promise<T> {
    const previous = this.txQueue;
    let release!: () => void;
    this.txQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;

    const snap = this.snapshot();
    try {
      return await callback();
    } catch (err) {
      this.restore(snap);
      throw err;
    } finally {
      release();
    }
  }
}

// -----------------------------------------------------------------------------
// SINGLETON & DRIZZLE MOCK ADAPTER
// -----------------------------------------------------------------------------

declare global {
  // eslint-disable-next-line no-var
  var _mockDataStore: MockDataStore | undefined;
}

export const mockDataStore = globalThis._mockDataStore ?? new MockDataStore();
globalThis._mockDataStore = mockDataStore;

export type MockDrizzleQueryOptions = NonNullable<
  Parameters<MockDataStore["getProducts"]>[0]
> &
  NonNullable<Parameters<MockDataStore["getOrders"]>[0]> &
  NonNullable<Parameters<MockDataStore["getAuditLogs"]>[0]>;

interface MockTableRef {
  _?: { name?: string };
  tableName?: string;
}

interface MockSelectBuilder {
  _table?: string;
  from: (table: MockTableRef) => MockSelectBuilder;
  where: () => MockSelectBuilder;
  orderBy: () => MockSelectBuilder;
  limit: () => MockSelectBuilder;
  offset: () => MockSelectBuilder;
  then: <TResult = unknown>(resolve: (rows: unknown[]) => TResult) => TResult;
}

export interface MockDrizzleClient {
  query: Record<
    string,
    {
      findMany: (options?: MockDrizzleQueryOptions) => Promise<unknown[]>;
      findFirst: (_options?: MockDrizzleQueryOptions) => Promise<unknown>;
    }
  >;
  select: () => MockSelectBuilder;
  insert: (_table: unknown) => {
    values: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
      returning: () => Promise<Record<string, unknown>[]>;
      then: <TResult = unknown>(resolve: (rows: Record<string, unknown>[]) => TResult) => TResult;
    };
  };
  update: (_table: unknown) => {
    set: (vals: Record<string, unknown>) => {
      where: () => {
        returning: () => Promise<Record<string, unknown>[]>;
        then: <TResult = unknown>(resolve: (rows: Record<string, unknown>[]) => TResult) => TResult;
      };
    };
  };
  delete: (_table: unknown) => {
    where: () => Promise<never[]>;
  };
  execute: () => Promise<never[]>;
  transaction: <TResult>(cb: (tx: MockDrizzleClient) => Promise<TResult>) => Promise<TResult>;
}

/**
 * Creates a Drizzle-compatible database proxy routing to MockDataStore
 */
export function getMockDrizzleClient(): MockDrizzleClient {
  const queryProxy = new Proxy(
    {} as MockDrizzleClient["query"],
    {
      get(_target, prop: string) {
        return {
          findMany: async (options?: MockDrizzleQueryOptions) => {
            if (prop === "products") {
              const res = mockDataStore.getProducts(options);
              return res.products;
            }
            if (prop === "categories") return mockDataStore.getCategories();
            if (prop === "departments") return mockDataStore.getDepartments();
            if (prop === "users") return mockDataStore.getUsers();
            if (prop === "orders") return mockDataStore.getOrders(options);
            if (prop === "orderItems") return Array.from(mockDataStore.orderItems.values());
            if (prop === "storeSettings") return [mockDataStore.getStoreSettings()];
            if (prop === "auditLogs") return mockDataStore.getAuditLogs(options);
            return [];
          },
          findFirst: async (_options?: MockDrizzleQueryOptions) => {
            if (prop === "storeSettings") return mockDataStore.getStoreSettings();
            if (prop === "products") {
              const res = Array.from(mockDataStore.products.values());
              return res[0] ?? null;
            }
            if (prop === "users") {
              const res = Array.from(mockDataStore.users.values());
              return res[0] ?? null;
            }
            if (prop === "orders") {
              const res = Array.from(mockDataStore.orders.values());
              return res[0] ?? null;
            }
            if (prop === "categories") {
              const res = Array.from(mockDataStore.categories.values());
              return res[0] ?? null;
            }
            if (prop === "departments") {
              const res = Array.from(mockDataStore.departments.values());
              return res[0] ?? null;
            }
            return null;
          },
        };
      },
    }
  );

  return {
    query: queryProxy,
    select: () => {
      const builder: MockSelectBuilder = {
        from: (table: MockTableRef) => {
          const tableName = table?._?.name ?? table?.tableName ?? "products";
          builder._table = tableName;
          return builder;
        },
        where: () => builder,
        orderBy: () => builder,
        limit: () => builder,
        offset: () => builder,
        then: <TResult = unknown>(resolve: (rows: unknown[]) => TResult): TResult => {
          const table = builder._table;
          if (table === "products") return resolve(Array.from(mockDataStore.products.values()));
          if (table === "categories") return resolve(mockDataStore.getCategories());
          if (table === "departments") return resolve(mockDataStore.getDepartments());
          if (table === "users") return resolve(mockDataStore.getUsers());
          if (table === "orders") return resolve(mockDataStore.getOrders());
          if (table === "order_items" || table === "orderItems")
            return resolve(Array.from(mockDataStore.orderItems.values()));
          if (table === "store_settings" || table === "storeSettings")
            return resolve([mockDataStore.getStoreSettings()]);
          if (table === "audit_logs" || table === "auditLogs")
            return resolve(mockDataStore.getAuditLogs());
          return resolve([]);
        },
      };
      return builder;
    },
    insert: (_table: unknown) => {
      return {
        values: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
          const records = Array.isArray(vals) ? vals : [vals];
          return {
            returning: () => Promise.resolve(records),
            then: <TResult = unknown>(resolve: (rows: Record<string, unknown>[]) => TResult) =>
              resolve(records),
          };
        },
      };
    },
    update: (_table: unknown) => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: () => Promise.resolve([vals]),
          then: <TResult = unknown>(resolve: (rows: Record<string, unknown>[]) => TResult) =>
            resolve([vals]),
        }),
      }),
    }),
    delete: (_table: unknown) => ({
      where: () => Promise.resolve([]),
    }),
    execute: async () => [],
    transaction: async <TResult>(cb: (tx: MockDrizzleClient) => Promise<TResult>): Promise<TResult> => {
      return await mockDataStore.transaction(async () => {
        return await cb(getMockDrizzleClient());
      });
    },
  };
}
