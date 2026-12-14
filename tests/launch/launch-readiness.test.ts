import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { mockDataStore, db } from "@/lib/db";
import { resetSchemaSyncStateForTest } from "@/lib/db/ensure-schema";
import { isDatabaseMocked, isServiceMocked } from "@/lib/mock/utils";
import { redis, getIdempotencyKey } from "@/lib/cache/redis";
import { verifySignatureAppRouter } from "@/lib/queue/qstash";
import { withApiReliability } from "@/lib/http/api-handler";
import {
  createOrderWithACID,
  rejectOrder,
  cancelOrder,
  approveOrder,
} from "@/services/order.service";
import { orderRepo } from "@/repositories/order.repo";
import { productRepo } from "@/repositories/product.repo";
import { adjustProductStock } from "@/services/inventory.service";
import { auditRepo } from "@/repositories/audit.repo";
import { signSessionToken, SESSION_COOKIE_NAME, ACCOUNTS_COOKIE_NAME } from "@/lib/auth/session";
import middleware from "@/middleware";
import { GET as getAuditLogsRoute } from "@/app/api/admin/audit-logs/route";
import { GET as getProductsRoute } from "@/app/api/products/route";
import { GET as getOrdersRoute, POST as postOrdersRoute } from "@/app/api/orders/route";
import { POST as postOrderDecisionRoute } from "@/app/api/orders/[orderId]/approve/route";
import { GET as getStoreConfigRoute, PATCH as patchStoreConfigRoute } from "@/app/api/admin/store-config/route";
import { GET as getAdminApprovalsRoute } from "@/app/api/admin/approvals/route";
import { GET as getAdminUsersRoute, PATCH as patchAdminUsersRoute } from "@/app/api/admin/users/route";
import { POST as postAdminProductsRoute, PATCH as patchAdminProductsRoute } from "@/app/api/admin/products/route";
import { GET as getBillingExportRoute } from "@/app/api/admin/billing/export/route";
import { POST as postLogoutRoute } from "@/app/api/auth/logout/route";
import { POST as postRegisterRoute } from "@/app/api/auth/register/route";
import { POST as postForgotPasswordRoute } from "@/app/api/auth/forgot-password/route";
import { POST as postInventoryImportRoute } from "@/app/api/admin/inventory/import/route";
import { POST as postNotificationsWorkerRoute } from "@/app/api/workers/notifications/route";
import { POST as postUploadRoute } from "@/app/api/admin/upload/route";
import { POST as postStockAdjustRoute } from "@/app/api/admin/products/[productId]/stock/route";
import { verifyCsrfOrigin } from "@/lib/security/csrf";
import { isOriginAllowed } from "@/lib/security/cors";

describe("Launch Readiness Verification Suite (Mock Mode)", () => {
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    vi.stubEnv("NODE_ENV", "test");
    process.env.ENABLE_MOCK_SERVICES = "true";
    process.env.MOCK_DATABASE = "true";
    process.env.SESSION_SECRET =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.NEXT_PUBLIC_APP_URL = "https://store.example.com";
    process.env.ALLOWED_ORIGINS = "https://store.example.com";
    mockDataStore.reset();
    resetSchemaSyncStateForTest();
    await redis.flushall();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    vi.unstubAllEnvs();
  });

  describe("1. Order Creation: Collision-Free Order Number & Idempotency Key", () => {
    it("generates a 6+ char collision-safe orderNumber and deduplicates retries by idempotencyKey", async () => {
      const productId = "50000000-0000-0000-0000-000000000006"; // Precision Mouse (stock 30, ₹70)
      const initialStock = mockDataStore.getProductById(productId)!.stockQuantity;
      const userId = "30000000-0000-0000-0000-000000000001";
      const deptId = "10000000-0000-0000-0000-000000000001";
      const idempotencyKey = "checkout-idem-key-001";

      const first = await createOrderWithACID({
        userId,
        departmentId: deptId,
        items: [{ productId, quantity: 2 }],
        idempotencyKey,
        notes: "Urgent peripheral restock",
      });

      const createdRecord = mockDataStore.getOrderById(first.orderId);
      expect(createdRecord).not.toBeNull();
      // ORD-YYYYMMDD-<6+ random chars>
      expect(createdRecord!.orderNumber).toMatch(/^ORD-\d{8}-[A-Za-z0-9]{6,}$/);
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(initialStock - 2);

      // Duplicate submission with same userId + idempotencyKey must NOT deduct stock again
      const duplicate = await createOrderWithACID({
        userId,
        departmentId: deptId,
        items: [{ productId, quantity: 2 }],
        idempotencyKey,
        notes: "Urgent peripheral restock",
      });

      expect(duplicate.orderId).toBe(first.orderId);
      expect(duplicate.totalCents).toBe(first.totalCents);
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(initialStock - 2);
    });
  });

  describe("2. API Reliability: Timeout Lock Retention & Redis Resilience", () => {
    it("retains IN_PROGRESS idempotency lock on 504 timeout and caches late 200 completion", async () => {
      let resolveSlowHandler!: (res: NextResponse) => void;
      const slowHandler = vi.fn(
        () =>
          new Promise<NextResponse>((resolve) => {
            resolveSlowHandler = resolve;
          })
      );

      const wrapped = withApiReliability(slowHandler, {
        requireIdempotency: true,
        timeoutMs: 120,
      });

      const empId = "30000000-0000-0000-0000-000000000001";
      const empToken = await signSessionToken({
        sub: empId,
        role: "EMPLOYEE",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "alex.chen@company.com",
        name: "Alex Chen",
        ver: 1,
      });

      const key = "timeout-lock-key-001";
      const req1 = new NextRequest("https://store.example.com/api/orders", {
        method: "POST",
        headers: {
          host: "store.example.com",
          origin: "https://store.example.com",
          "idempotency-key": key,
          "x-timeout-ms": "100",
          cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
        },
      });

      const res1 = await wrapped(req1);
      expect(res1.status).toBe(504);

      // Lock MUST still exist in IN_PROGRESS state so immediate retry returns 409
      const lockEntry = await redis.get<{ state: string }>(
        getIdempotencyKey(empId, "POST", "/api/orders", key)
      );
      expect(lockEntry?.state).toBe("IN_PROGRESS");

      const req2 = new NextRequest("https://store.example.com/api/orders", {
        method: "POST",
        headers: {
          host: "store.example.com",
          origin: "https://store.example.com",
          "idempotency-key": key,
          cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
        },
      });
      const res2 = await wrapped(req2);
      expect(res2.status).toBe(409);

      // Once slow handler finishes with 200, late completion saves idempotency replay
      resolveSlowHandler(NextResponse.json({ orderId: "ord-late-123" }, { status: 201 }));
      await new Promise((r) => setTimeout(r, 25));

      const req3 = new NextRequest("https://store.example.com/api/orders", {
        method: "POST",
        headers: {
          host: "store.example.com",
          origin: "https://store.example.com",
          "idempotency-key": key,
          cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
        },
      });
      const res3 = await wrapped(req3);
      expect(res3.status).toBe(201);
      expect(await res3.json()).toEqual({ orderId: "ord-late-123" });
      expect(slowHandler).toHaveBeenCalledTimes(1);
    });

    it("degrades gracefully without 500 when Redis idempotency operations throw", async () => {
      vi.spyOn(redis, "get").mockRejectedValue(new Error("Redis ECONNREFUSED"));
      vi.spyOn(redis, "set").mockRejectedValue(new Error("Redis ECONNREFUSED"));
      vi.spyOn(redis, "del").mockRejectedValue(new Error("Redis ECONNREFUSED"));

      const empToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000001",
        role: "EMPLOYEE",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "alex.chen@company.com",
        name: "Alex Chen",
        ver: 1,
      });

      const wrapped = withApiReliability(
        async () => NextResponse.json({ ok: true }, { status: 200 }),
        { requireIdempotency: true }
      );

      const req = new NextRequest("https://store.example.com/api/orders", {
        method: "POST",
        headers: {
          host: "store.example.com",
          origin: "https://store.example.com",
          "idempotency-key": "redis-outage-key",
          cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
        },
      });

      const res = await wrapped(req);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    });
  });

  describe("3. Reject & Cancel Order: Stock Restoration & 409 Conflict Guard", () => {
    it("restores stock on rejectOrder and blocks double-resolution with 409", async () => {
      const productId = "50000000-0000-0000-0000-000000000001"; // Chair ₹350 -> PENDING_APPROVAL
      const initialStock = mockDataStore.getProductById(productId)!.stockQuantity;

      const created = await createOrderWithACID({
        userId: "30000000-0000-0000-0000-000000000001",
        departmentId: "10000000-0000-0000-0000-000000000001",
        items: [{ productId, quantity: 2 }],
      });
      expect(created.status).toBe("PENDING_APPROVAL");
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(initialStock - 2);

      await rejectOrder(
        created.orderId,
        "30000000-0000-0000-0000-000000000002",
        "Budget freeze for furniture",
        { role: "MANAGER", departmentId: "10000000-0000-0000-0000-000000000001" }
      );

      expect(mockDataStore.getOrderById(created.orderId)!.status).toBe("REJECTED");
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(initialStock);

      // Re-rejecting or approving must fail with 409
      await expect(
        rejectOrder(created.orderId, "30000000-0000-0000-0000-000000000002", "Duplicate")
      ).rejects.toMatchObject({ statusCode: 409 });

      await expect(
        approveOrder(created.orderId, "30000000-0000-0000-0000-000000000002")
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it("restores stock on cancelOrder and rejects subsequent cancel", async () => {
      const productId = "50000000-0000-0000-0000-000000000003"; // Desk Converter ₹190 -> PENDING_APPROVAL
      const initialStock = mockDataStore.getProductById(productId)!.stockQuantity;
      const userId = "30000000-0000-0000-0000-000000000001";

      const created = await createOrderWithACID({
        userId,
        departmentId: "10000000-0000-0000-0000-000000000001",
        items: [{ productId, quantity: 1 }],
      });
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(initialStock - 1);

      await cancelOrder(created.orderId, userId, "No longer needed");
      expect(mockDataStore.getOrderById(created.orderId)!.status).toBe("CANCELLED");
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(initialStock);

      await expect(cancelOrder(created.orderId, userId, "Retry")).rejects.toMatchObject({
        statusCode: 400,
      });
    });
  });

  describe("4. Order Repository Enriched Approval & Department Queries", () => {
    it("returns userName, departmentName, notes, and items[].productName for pending approvals and department orders", async () => {
      const productId = "50000000-0000-0000-0000-000000000005"; // Split Keyboard ₹130
      const created = await createOrderWithACID({
        userId: "30000000-0000-0000-0000-000000000001",
        departmentId: "10000000-0000-0000-0000-000000000001",
        items: [{ productId, quantity: 1 }],
        notes: "Needed for ergonomic desk setup",
      });

      const pending = await orderRepo.listPendingApprovals(
        "10000000-0000-0000-0000-000000000001"
      );
      const targetPending = pending.find((o) => o.id === created.orderId);
      expect(targetPending).toBeDefined();
      expect(targetPending?.userName).toBe("Alex Chen");
      expect(targetPending?.departmentName).toBe("Engineering");
      expect(targetPending?.notes).toBe("Needed for ergonomic desk setup");
      expect(Array.isArray(targetPending?.items)).toBe(true);
      expect(targetPending?.items[0]?.productName).toBe("Wireless Ergonomic Split Keyboard");

      const deptOrders = await orderRepo.listDepartmentOrders(
        "10000000-0000-0000-0000-000000000001"
      );
      const targetDeptOrder = deptOrders.find((o) => o.id === created.orderId);
      expect(targetDeptOrder).toBeDefined();
      expect(targetDeptOrder?.userName).toBe("Alex Chen");
      expect(targetDeptOrder?.departmentName).toBe("Engineering");
      expect(targetDeptOrder?.items[0]?.productName).toBe("Wireless Ergonomic Split Keyboard");
    });
  });

  describe("5. Inventory Service: Atomic Delta & Negative Stock Guard", () => {
    it("applies atomic delta adjustments and rejects negative stock results", async () => {
      const productId = "50000000-0000-0000-0000-000000000006"; // stock 30
      const res = await adjustProductStock({
        productId,
        delta: -5,
        reason: "Damaged batch write-off",
        adminUserId: "30000000-0000-0000-0000-000000000003",
      });

      expect(res.oldStock).toBe(30);
      expect(res.newStock).toBe(25);
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(25);

      await expect(
        adjustProductStock({
          productId,
          delta: -100,
          reason: "Invalid over-deduction",
          adminUserId: "30000000-0000-0000-0000-000000000003",
        })
      ).rejects.toMatchObject({
        name: "NegativeStockError",
        statusCode: 400,
      });
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(25);
    });
  });

  describe("6. Dynamic Audit Log User Name Resolution", () => {
    it("resolves arbitrary user names dynamically without hardcoded USERS_MAP", async () => {
      const customUser = mockDataStore.createLocalUser({
        email: "priya.nair@company.com",
        name: "Priya Nair",
        passwordHash: "hashed",
        departmentId: "10000000-0000-0000-0000-000000000001",
      });

      await auditRepo.record({
        adminUserId: customUser.id,
        action: "UPDATE",
        entityType: "PRODUCT",
        entityId: "50000000-0000-0000-0000-000000000001",
        oldValue: JSON.stringify({ stockQuantity: 10 }),
        newValue: JSON.stringify({ stockQuantity: 12 }),
      });

      const { logs } = await auditRepo.listLogsWithCount({ adminUserId: customUser.id });
      expect(logs.length).toBe(1);
      expect(logs[0].adminUserName).toBe("Priya Nair");

      const adminToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000003",
        role: "ADMIN",
        dept: "10000000-0000-0000-0000-000000000005",
        email: "david.vance@company.com",
        name: "David Vance",
        ver: 1,
      });

      const req = new NextRequest("https://store.example.com/api/admin/audit-logs?limit=20", {
        method: "GET",
        headers: {
          host: "store.example.com",
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
        },
      });

      const res = await getAuditLogsRoute(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      const matched = body.logs.find((l: any) => l.adminUserId === customUser.id);
      expect(matched).toBeDefined();
      expect(matched.adminUserName).toBe("Priya Nair");
    });
  });

  describe("7. Pre-Launch P0/P1 Security & Privacy Regressions", () => {
    it("blocks unauthenticated GET /api/products and strips price/threshold fields for EMPLOYEE", async () => {
      const unauthRes = await getProductsRoute(
        new NextRequest("https://store.example.com/api/products", { method: "GET" })
      );
      expect(unauthRes.status).toBe(401);

      const empToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000001",
        role: "EMPLOYEE",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "alex.chen@company.com",
        name: "Alex Chen",
        ver: 1,
      });

      const empRes = await getProductsRoute(
        new NextRequest("https://store.example.com/api/products?sort=price-asc", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${empToken}` },
        })
      );
      expect(empRes.status).toBe(200);
      const body = await empRes.json();
      expect(Array.isArray(body.products)).toBe(true);
      expect(body.products.length).toBeGreaterThan(0);
      expect(body.products[0].priceCents).toBeUndefined();
      expect(body.products[0].lowStockThreshold).toBeUndefined();
    });

    it("strips totalCents and auto_approve_limit_cents for EMPLOYEE across orders and store-config", async () => {
      const empToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000001",
        role: "EMPLOYEE",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "alex.chen@company.com",
        name: "Alex Chen",
        ver: 1,
      });

      const cfgRes = await getStoreConfigRoute(
        new NextRequest("https://store.example.com/api/admin/store-config", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${empToken}` },
        })
      );
      expect(cfgRes.status).toBe(200);
      const cfgBody = await cfgRes.json();
      expect(cfgBody.config.auto_approve_limit_cents).toBeUndefined();
      expect(cfgBody.settings.autoApproveLimitCents).toBeUndefined();

      const createRes = await postOrdersRoute(
        new NextRequest("https://store.example.com/api/orders", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "idempotency-key": "emp-strip-test-1",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
          },
          body: JSON.stringify({
            items: [{ productId: "50000000-0000-0000-0000-000000000006", quantity: 1 }],
          }),
        })
      );
      expect(createRes.status).toBe(201);
      const createBody = await createRes.json();
      expect(createBody.orderId).toBeDefined();
      expect(createBody.totalCents).toBeUndefined();

      const listRes = await getOrdersRoute(
        new NextRequest("https://store.example.com/api/orders", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${empToken}` },
        })
      );
      expect(listRes.status).toBe(200);
      const listBody = await listRes.json();
      expect(listBody.orders.length).toBeGreaterThan(0);
      expect(listBody.orders[0].totalCents).toBeUndefined();
    });

    it("revokes server sessionVersion on logout, blocks null-dept Manager, and tightens CSRF/CORS", async () => {
      const empId = "30000000-0000-0000-0000-000000000001";
      const empToken = await signSessionToken({
        sub: empId,
        role: "EMPLOYEE",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "alex.chen@company.com",
        name: "Alex Chen",
        ver: 1,
      });

      const logoutRes = await postLogoutRoute(
        new NextRequest("https://store.example.com/api/auth/logout", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
          },
        })
      );
      expect(logoutRes.status).toBe(200);
      expect(mockDataStore.findUserById(empId)?.sessionVersion).toBe(2);

      const postLogoutProducts = await getProductsRoute(
        new NextRequest("https://store.example.com/api/products", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${empToken}` },
        })
      );
      expect(postLogoutProducts.status).toBe(401);

      const nullDeptMgrId = "30000000-0000-0000-0000-000000000099";
      const now = new Date();
      mockDataStore.users.set(nullDeptMgrId, {
        id: nullDeptMgrId,
        clerkId: `local_${nullDeptMgrId}`,
        email: "no-dept-mgr@company.com",
        name: "No Dept Manager",
        passwordHash: "hashed",
        sessionVersion: 1,
        failedLoginAttempts: 0,
        lockedUntil: null,
        role: "MANAGER",
        departmentId: null,
        createdAt: now,
        updatedAt: now,
      });
      const mgrToken = await signSessionToken({
        sub: nullDeptMgrId,
        role: "MANAGER",
        dept: null,
        email: "no-dept-mgr@company.com",
        name: "No Dept Manager",
        ver: 1,
      });
      const mgrRes = await getAdminApprovalsRoute(
        new NextRequest("https://store.example.com/api/admin/approvals", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${mgrToken}` },
        })
      );
      expect(mgrRes.status).toBe(403);

      const csrfMissingHeadersReq = new NextRequest("https://store.example.com/api/orders", {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${mgrToken}` },
      });
      expect(verifyCsrfOrigin(csrfMissingHeadersReq).ok).toBe(false);

      const spoofedCorsReq = new NextRequest("https://store.example.com/api/products", {
        method: "GET",
        headers: {
          "x-forwarded-host": "evil.example.com",
          host: "evil.example.com",
        },
      });
      expect(isOriginAllowed(spoofedCorsReq, "https://evil.example.com")).toBe(false);
    });
  });

  describe("8. Production Fail-Closed, Middleware Revocation & CSV Import Regressions", () => {
    it("throws in production when DATABASE_URL is missing/mock and fails closed on localhost reset URL", async () => {
      vi.stubEnv("NODE_ENV", "production");
      delete process.env.NEXT_PHASE;
      delete process.env.DATABASE_URL;
      delete process.env.DATABASE_URL_POOLED;
      delete process.env.MOCK_DATABASE;
      delete process.env.ENABLE_MOCK_SERVICES;

      expect(() => isDatabaseMocked()).toThrow(/DATABASE_URL/i);

      process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
      const forgotRes = await postForgotPasswordRoute(
        new NextRequest("https://store.example.com/api/auth/forgot-password", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
          },
          body: JSON.stringify({ email: "alex.chen@company.com" }),
        })
      );
      expect(forgotRes.status).toBe(500);
    });

    it("enforces sessionVersion revocation at Edge middleware and surfaces DB logout revocation failure as 503", async () => {
      const empId = "30000000-0000-0000-0000-000000000001";
      const empToken = await signSessionToken({
        sub: empId,
        role: "EMPLOYEE",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "alex.chen@company.com",
        name: "Alex Chen",
        ver: 1,
      });

      const logoutRes = await postLogoutRoute(
        new NextRequest("https://store.example.com/api/auth/logout", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
          },
        })
      );
      expect(logoutRes.status).toBe(200);

      // Edge middleware must reject revoked token for protected SSR page /
      const mwRes = await middleware(
        new NextRequest("https://store.example.com/", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${empToken}` },
        })
      );
      expect(mwRes.status).toBe(307);
      expect(mwRes.headers.get("location")).toContain("/login");

      // Simulate PostgreSQL failure on logout revocation: must clear cookies and return 503
      process.env.MOCK_DATABASE = "false";
      process.env.DATABASE_URL = "postgresql://user:pass@ep-live.neon.tech/store?sslmode=require";
      const adminId = "30000000-0000-0000-0000-000000000003";
      const adminToken = await signSessionToken({
        sub: adminId,
        role: "ADMIN",
        dept: "10000000-0000-0000-0000-000000000005",
        email: "david.vance@company.com",
        name: "David Vance",
        ver: 1,
      });
      const selectChain = {
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: adminId,
                role: "ADMIN",
                departmentId: "10000000-0000-0000-0000-000000000005",
                email: "david.vance@company.com",
                name: "David Vance",
                sessionVersion: 1,
              },
            ],
          }),
        }),
      };
      vi.spyOn(db, "select").mockReturnValue(selectChain as unknown as ReturnType<typeof db.select>);
      vi.spyOn(db, "update").mockImplementation(() => {
        throw new Error("PG connection dropped during revoke");
      });

      const failedRevokeRes = await postLogoutRoute(
        new NextRequest("https://store.example.com/api/auth/logout", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
        })
      );
      expect(failedRevokeRes.status).toBe(503);
      expect(failedRevokeRes.cookies.get(SESSION_COOKIE_NAME)?.value).toBe("");
    });

    it("rolls back stock adjustment if audit write fails, validates /api/admin/inventory/import RBAC/SSRF, and coerces legacy daily mode", async () => {
      const productId = "50000000-0000-0000-0000-000000000006";
      const initialStock = mockDataStore.getProductById(productId)!.stockQuantity;
      vi.spyOn(auditRepo, "record").mockRejectedValueOnce(new Error("Audit DB write error"));

      await expect(
        adjustProductStock({
          productId,
          delta: -3,
          reason: "Atomic rollback check",
          adminUserId: "30000000-0000-0000-0000-000000000003",
        })
      ).rejects.toThrow("Audit DB write error");
      expect(mockDataStore.getProductById(productId)!.stockQuantity).toBe(initialStock);

      // Coerce legacy "daily" alert mode to "instant" & omit weekly_digest_enabled
      const adminToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000003",
        role: "ADMIN",
        dept: "10000000-0000-0000-0000-000000000005",
        email: "david.vance@company.com",
        name: "David Vance",
        ver: 1,
      });
      const patchRes = await patchStoreConfigRoute(
        new NextRequest("https://store.example.com/api/admin/store-config", {
          method: "PATCH",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({ approval_alert_mode: "daily" }),
        })
      );
      expect(patchRes.status).toBe(200);
      const patchBody = await patchRes.json();
      expect(patchBody.config.approval_alert_mode).toBe("instant");
      expect(patchBody.config.weekly_digest_enabled).toBeUndefined();

      // Admin CSV import endpoint rejects SSRF targets
      const ssrfImportRes = await postInventoryImportRoute(
        new NextRequest("https://store.example.com/api/admin/inventory/import", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({ fileUrl: "http://169.254.169.254/latest/meta-data/" }),
        })
      );
      expect(ssrfImportRes.status).toBe(400);
    });

    it("auto-recovers missing orders.idempotency_key (42703) via ensureLiveSchemaSynced and returns 503 if sync cannot run", async () => {
      process.env.MOCK_DATABASE = "false";
      process.env.DATABASE_URL = "postgresql://user:pass@ep-live.neon.tech/store?sslmode=require";
      resetSchemaSyncStateForTest();

      const empId = "30000000-0000-0000-0000-000000000001";
      const empToken = await signSessionToken({
        sub: empId,
        role: "EMPLOYEE",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "alex.chen@company.com",
        name: "Alex Chen",
        ver: 1,
      });

      const userRow = [
        {
          id: empId,
          role: "EMPLOYEE" as const,
          departmentId: "10000000-0000-0000-0000-000000000001",
          email: "alex.chen@company.com",
          name: "Alex Chen",
          sessionVersion: 1,
        },
      ];

      const missingColErr = Object.assign(new Error('Failed query: select ... from "orders"'), {
        cause: Object.assign(
          new Error('column "idempotency_key" of relation "orders" does not exist'),
          { code: "42703" }
        ),
      });

      let ordersSelectCount = 0;
      let selectCallCount = 0;
      vi.spyOn(db, "select").mockImplementation((() => {
        selectCallCount++;
        const isAuthLookup = selectCallCount === 1;
        if (isAuthLookup) {
          return {
            from: () => ({
              where: () => ({
                limit: async () => userRow,
              }),
            }),
          };
        }
        return {
          from: () => ({
            where: () => ({
              orderBy: () => ({
                limit: () => ({
                  offset: async () => {
                    ordersSelectCount++;
                    if (ordersSelectCount === 1) {
                      throw missingColErr;
                    }
                    return [];
                  },
                }),
              }),
            }),
          }),
        };
      }) as unknown as typeof db.select);

      const executeSpy = vi.spyOn(db, "execute").mockResolvedValue([] as never);

      // 1st GET /api/orders hits 42703, runs idempotent ALTER TABLE DDL, retries, and succeeds 200
      const okRes = await getOrdersRoute(
        new NextRequest("https://store.example.com/api/orders", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${empToken}` },
        })
      );
      expect(okRes.status).toBe(200);
      expect(ordersSelectCount).toBe(2);
      expect(executeSpy).toHaveBeenCalled();

      // If schema sync itself fails on POST /api/orders, surface 503 ServiceUnavailable instead of opaque 500
      resetSchemaSyncStateForTest();
      vi.restoreAllMocks();
      vi.spyOn(db, "select").mockImplementation((() => ({
        from: () => ({
          where: () => ({
            limit: async () => userRow,
          }),
        }),
      })) as unknown as typeof db.select);
      vi.spyOn(orderRepo, "findByUserAndIdempotencyKey").mockRejectedValue(missingColErr);

      const postRes = await postOrdersRoute(
        new NextRequest("https://store.example.com/api/orders", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "idempotency-key": "schema-503-test-1",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
          },
          body: JSON.stringify({
            items: [{ productId: "50000000-0000-0000-0000-000000000006", quantity: 1 }],
          }),
        })
      );
      expect(postRes.status).toBe(503);
      const postBody = await postRes.json();
      expect(postBody.error).toBe("ServiceUnavailable");
    });

    it("allows ADMIN to approve or reject their own order while still blocking MANAGER self-approval", async () => {
      const productId = "50000000-0000-0000-0000-000000000001"; // Chair ₹350 -> PENDING_APPROVAL
      const adminId = "30000000-0000-0000-0000-000000000003";
      const mgrId = "30000000-0000-0000-0000-000000000002";

      const adminOrder1 = await createOrderWithACID({
        userId: adminId,
        departmentId: "10000000-0000-0000-0000-000000000005",
        items: [{ productId, quantity: 1 }],
      });
      const adminOrder2 = await createOrderWithACID({
        userId: adminId,
        departmentId: "10000000-0000-0000-0000-000000000005",
        items: [{ productId, quantity: 1 }],
      });
      const mgrOrder = await createOrderWithACID({
        userId: mgrId,
        departmentId: "10000000-0000-0000-0000-000000000001",
        items: [{ productId, quantity: 1 }],
      });

      const adminToken = await signSessionToken({
        sub: adminId,
        role: "ADMIN",
        dept: "10000000-0000-0000-0000-000000000005",
        email: "david.vance@company.com",
        name: "David Vance",
        ver: 1,
      });
      const mgrToken = await signSessionToken({
        sub: mgrId,
        role: "MANAGER",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "carol.white@company.com",
        name: "Carol White",
        ver: 1,
      });

      const adminApproveRes = await postOrderDecisionRoute(
        new NextRequest(`https://store.example.com/api/orders/${adminOrder1.orderId}/approve`, {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({ decision: "APPROVE" }),
        }),
        { params: Promise.resolve({ orderId: adminOrder1.orderId }) }
      );
      expect(adminApproveRes.status).toBe(200);

      const adminRejectRes = await postOrderDecisionRoute(
        new NextRequest(`https://store.example.com/api/orders/${adminOrder2.orderId}/approve`, {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({ decision: "REJECT", comment: "Adjusted stock" }),
        }),
        { params: Promise.resolve({ orderId: adminOrder2.orderId }) }
      );
      expect(adminRejectRes.status).toBe(200);

      const mgrSelfRes = await postOrderDecisionRoute(
        new NextRequest(`https://store.example.com/api/orders/${mgrOrder.orderId}/approve`, {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${mgrToken}`,
          },
          body: JSON.stringify({ decision: "APPROVE" }),
        }),
        { params: Promise.resolve({ orderId: mgrOrder.orderId }) }
      );
      expect(mgrSelfRes.status).toBe(403);
    });
  });

  describe("9. Production Fail-Closed, Scoped Idempotency, Registration & Error Mapping", () => {
    it("scopes idempotency keys to authenticated mutations and skips GET/anonymous callers", async () => {
      const inner = vi.fn(async () => NextResponse.json({ ok: true }, { status: 200 }));
      const wrapped = withApiReliability(inner, { requireIdempotency: true });

      // Anonymous mutation with requireIdempotency must be rejected with 401 and never cache under anonymous
      const anonRes = await wrapped(
        new NextRequest("https://store.example.com/api/orders", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "idempotency-key": "anon-key-1",
          },
        })
      );
      expect(anonRes.status).toBe(401);
      expect(await redis.get(getIdempotencyKey("anonymous", "POST", "/api/orders", "anon-key-1"))).toBeNull();

      // GET requests must never write or replay idempotency cache even with Idempotency-Key
      const empId = "30000000-0000-0000-0000-000000000001";
      const empToken = await signSessionToken({
        sub: empId,
        role: "EMPLOYEE",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "alex.chen@company.com",
        name: "Alex Chen",
        ver: 1,
      });

      const getRes1 = await wrapped(
        new NextRequest("https://store.example.com/api/orders", {
          method: "GET",
          headers: {
            "idempotency-key": "get-key-1",
            cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
          },
        })
      );
      expect(getRes1.status).toBe(200);
      expect(await redis.get(getIdempotencyKey(empId, "GET", "/api/orders", "get-key-1"))).toBeNull();

      // Authenticated POST writes idemp:<userId>:POST:<pathname>:<key>
      const postRes = await wrapped(
        new NextRequest("https://store.example.com/api/orders", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "idempotency-key": "scoped-post-1",
            cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
          },
        })
      );
      expect(postRes.status).toBe(200);
      expect(
        await redis.get(getIdempotencyKey(empId, "POST", "/api/orders", "scoped-post-1"))
      ).not.toBeNull();
    });

    it("fails closed in production for isServiceMocked and QStash mock signatures", async () => {
      vi.stubEnv("NODE_ENV", "production");
      delete process.env.NEXT_PHASE;
      process.env.ENABLE_MOCK_SERVICES = "true";

      expect(() => isServiceMocked("redis")).toThrow(/prohibited in production/i);

      delete process.env.ENABLE_MOCK_SERVICES;
      expect(isServiceMocked("redis")).toBe(false);
      expect(isServiceMocked("qstash")).toBe(false);
      expect(isServiceMocked("r2")).toBe(false);
      expect(isServiceMocked("resend")).toBe(false);

      const forgedRes = await verifySignatureAppRouter(
        new NextRequest("https://store.example.com/api/workers/notifications", {
          method: "POST",
          headers: { "upstash-signature": "mock_valid_signature" },
        }),
        "{}"
      );
      expect(forgedRes.isValid).toBe(false);
    });

    it("defaults self-registration departmentId to null, enforces CSRF for accounts cookie, and throttles forgot-password per email", async () => {
      const regRes = await postRegisterRoute(
        new NextRequest("https://store.example.com/api/auth/register", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            name: "New Employee",
            email: "new.employee@company.com",
            password: "StrongPassword!2026",
          }),
        })
      );
      expect(regRes.status).toBe(201);
      const regBody = await regRes.json();
      expect(regBody.user.departmentId).toBeNull();

      // CSRF must reject missing Origin/Referer/Sec-Fetch-Site when office_store_accounts cookie is sent
      const csrfAccountsReq = new NextRequest("https://store.example.com/api/auth/switch-account", {
        method: "POST",
        headers: { cookie: `${ACCOUNTS_COOKIE_NAME}=signed-token` },
      });
      expect(verifyCsrfOrigin(csrfAccountsReq).ok).toBe(false);

      // Per-email rate limiting on /api/auth/forgot-password
      for (let i = 0; i < 3; i++) {
        const res = await postForgotPasswordRoute(
          new NextRequest("https://store.example.com/api/auth/forgot-password", {
            method: "POST",
            headers: {
              origin: "https://store.example.com",
              "content-type": "application/json",
            },
            body: JSON.stringify({ email: "ThrottleTarget@company.com" }),
          })
        );
        expect(res.status).toBe(200);
      }

      const throttledRes = await postForgotPasswordRoute(
        new NextRequest("https://store.example.com/api/auth/forgot-password", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
          },
          body: JSON.stringify({ email: "throttletarget@company.com" }),
        })
      );
      expect(throttledRes.status).toBe(429);
    });

    it("returns 502 from notifications worker on email failure, 400 on malformed upload, and 400 on integer overflow", async () => {
      process.env.ENABLE_MOCK_SERVICES = "false";
      process.env.MOCK_DATABASE = "true";
      process.env.RESEND_API_KEY = "re_test_upstream_failure_key";
      delete process.env.QSTASH_TOKEN;
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Resend upstream error" }), {
          status: 502,
          headers: { "content-type": "application/json" },
        })
      );

      const workerRes = await postNotificationsWorkerRoute(
        new NextRequest("https://store.example.com/api/workers/notifications", {
          method: "POST",
          headers: {
            "upstash-signature": "mock_valid_signature",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            type: "ORDER_CREATED",
            orderId: "60000000-0000-0000-0000-000000000001",
            recipient: "alex.chen@company.com",
          }),
        })
      );
      expect(workerRes.status).toBe(502);
      process.env.ENABLE_MOCK_SERVICES = "true";

      const adminToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000003",
        role: "ADMIN",
        dept: "10000000-0000-0000-0000-000000000005",
        email: "david.vance@company.com",
        name: "David Vance",
        ver: 1,
      });

      const badUploadRes = await postUploadRoute(
        new NextRequest("https://store.example.com/api/admin/upload", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: "not-multipart",
        })
      );
      expect(badUploadRes.status).toBe(400);

      const productId = "50000000-0000-0000-0000-000000000006";
      const pgOverflowErr = Object.assign(new Error("numeric value out of range"), {
        code: "22003",
      });

      vi.spyOn(productRepo, "updateStock").mockRejectedValueOnce(pgOverflowErr);
      const stockOverflowRes = await postStockAdjustRoute(
        new NextRequest(`https://store.example.com/api/admin/products/${productId}/stock`, {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({ delta: 5, reason: "Overflow check" }),
        }),
        { params: Promise.resolve({ productId }) }
      );
      expect(stockOverflowRes.status).toBe(400);

      vi.spyOn(orderRepo, "createOrderRecord").mockRejectedValueOnce(pgOverflowErr);
      const orderOverflowRes = await postOrdersRoute(
        new NextRequest("https://store.example.com/api/orders", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "idempotency-key": "overflow-order-key-1",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({
            items: [{ productId, quantity: 1 }],
          }),
        })
      );
      expect(orderOverflowRes.status).toBe(400);
    });
  });

  describe("10. Admin User Department Assignment, Product Guards & Billing Export Regressions", () => {
    it("allows ADMIN to list unassigned users and assign a department, unblocking checkout (while blocking MANAGER)", async () => {
      const regRes = await postRegisterRoute(
        new NextRequest("https://store.example.com/api/auth/register", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            name: "Unassigned New Hire",
            email: "newhire.dept@company.com",
            password: "StrongPassword!2026",
          }),
        })
      );
      expect(regRes.status).toBe(201);
      const regBody = await regRes.json();
      const newUserId = regBody.user.id as string;

      const empToken = await signSessionToken({
        sub: newUserId,
        role: "EMPLOYEE",
        dept: null,
        email: "newhire.dept@company.com",
        name: "Unassigned New Hire",
        ver: 1,
      });

      const blockedOrderRes = await postOrdersRoute(
        new NextRequest("https://store.example.com/api/orders", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "idempotency-key": "unassigned-order-1",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
          },
          body: JSON.stringify({
            items: [{ productId: "50000000-0000-0000-0000-000000000006", quantity: 1 }],
          }),
        })
      );
      expect(blockedOrderRes.status).toBe(400);
      const blockedOrderBody = await blockedOrderRes.json();
      expect(blockedOrderBody.error).toBe("DepartmentRequired");

      const mgrToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000002",
        role: "MANAGER",
        dept: "10000000-0000-0000-0000-000000000001",
        email: "sarah.miller@company.com",
        name: "Sarah Miller",
        ver: 1,
      });

      const mgrGetRes = await getAdminUsersRoute(
        new NextRequest("https://store.example.com/api/admin/users", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${mgrToken}` },
        })
      );
      expect(mgrGetRes.status).toBe(403);

      const adminToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000003",
        role: "ADMIN",
        dept: "10000000-0000-0000-0000-000000000005",
        email: "david.vance@company.com",
        name: "David Vance",
        ver: 1,
      });

      const listRes = await getAdminUsersRoute(
        new NextRequest("https://store.example.com/api/admin/users?unassignedOnly=true", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
        })
      );
      expect(listRes.status).toBe(200);
      const listBody = await listRes.json();
      const listedHire = (listBody.users as Array<Record<string, unknown>>).find(
        (u) => u.id === newUserId
      );
      expect(listedHire).toBeDefined();
      expect(listedHire?.departmentId).toBeNull();
      expect(listedHire?.passwordHash).toBeUndefined();
      expect(listedHire?.clerkId).toBeUndefined();
      expect(Array.isArray(listBody.departments)).toBe(true);

      const badDeptRes = await patchAdminUsersRoute(
        new NextRequest("https://store.example.com/api/admin/users", {
          method: "PATCH",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({
            userId: newUserId,
            departmentId: "99999999-0000-0000-0000-000000000099",
          }),
        })
      );
      expect(badDeptRes.status).toBe(400);

      const assignRes = await patchAdminUsersRoute(
        new NextRequest("https://store.example.com/api/admin/users", {
          method: "PATCH",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({
            userId: newUserId,
            departmentId: "10000000-0000-0000-0000-000000000001",
          }),
        })
      );
      expect(assignRes.status).toBe(200);
      const assignBody = await assignRes.json();
      expect(assignBody.user.departmentId).toBe("10000000-0000-0000-0000-000000000001");
      expect(assignBody.user.departmentName).toBe("Engineering");

      const allowedOrderRes = await postOrdersRoute(
        new NextRequest("https://store.example.com/api/orders", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "idempotency-key": "assigned-order-1",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${empToken}`,
          },
          body: JSON.stringify({
            items: [{ productId: "50000000-0000-0000-0000-000000000006", quantity: 1 }],
          }),
        })
      );
      expect(allowedOrderRes.status).toBe(201);
    });

    it("guards PATCH /api/admin/products stockDelta overflow, classifies product name 23505, and formats zero-item billing export as '0'", async () => {
      const adminToken = await signSessionToken({
        sub: "30000000-0000-0000-0000-000000000003",
        role: "ADMIN",
        dept: "10000000-0000-0000-0000-000000000005",
        email: "david.vance@company.com",
        name: "David Vance",
        ver: 1,
      });

      const patchOverflowRes = await patchAdminProductsRoute(
        new NextRequest("https://store.example.com/api/admin/products", {
          method: "PATCH",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({
            id: "50000000-0000-0000-0000-000000000006",
            stockDelta: 2147483647,
          }),
        })
      );
      expect(patchOverflowRes.status).toBe(400);
      const patchOverflowBody = await patchOverflowRes.json();
      expect(patchOverflowBody.error).toBe("IntegerOverflow");

      const dupNameErr = Object.assign(new Error("duplicate key value violates unique constraint"), {
        code: "23505",
        constraint: "products_name_idx",
        detail: "Key (name)=(Precision Mouse) already exists.",
      });
      vi.spyOn(productRepo, "create").mockRejectedValueOnce(dupNameErr);

      const dupNameRes = await postAdminProductsRoute(
        new NextRequest("https://store.example.com/api/admin/products", {
          method: "POST",
          headers: {
            origin: "https://store.example.com",
            "content-type": "application/json",
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          },
          body: JSON.stringify({
            name: "Precision Mouse",
            sku: "UNIQUE-SKU-999",
            priceCents: 7000,
            stockQuantity: 10,
            categoryId: "40000000-0000-0000-0000-000000000001",
            isActive: true,
          }),
        })
      );
      expect(dupNameRes.status).toBe(400);
      const dupNameBody = await dupNameRes.json();
      expect(dupNameBody.message).toMatch(/name already exists/i);

      mockDataStore.orders.set("60000000-0000-0000-0000-000000009999", {
        id: "60000000-0000-0000-0000-000000009999",
        orderNumber: "ORD-EMPTY-001",
        userId: "30000000-0000-0000-0000-000000000001",
        departmentId: "10000000-0000-0000-0000-000000000001",
        totalCents: 0,
        status: "CANCELLED",
        approvedByUserId: null,
        rejectionReason: null,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const exportRes = await getBillingExportRoute(
        new NextRequest("https://store.example.com/api/admin/billing/export", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
        })
      );
      expect(exportRes.status).toBe(200);
      const csvText = await exportRes.text();
      expect(csvText).toContain('"N/A","No Items",0,"0","0","0"');
      expect(csvText).not.toContain('"0.00"');
    });
  });
});
