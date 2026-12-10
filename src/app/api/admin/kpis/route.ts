import { NextRequest, NextResponse } from "next/server";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { db, schema, mockDataStore } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { and, eq, gte, lt, sql } from "drizzle-orm";

/**
 * Computes half-open [monthStart, nextMonthStart) UTC bounds for the active calendar month.
 * Uses the caller's timezone offset (minutes = UTC - local) when valid, defaulting to server time.
 */
function getCurrentMonthRange(tzOffsetParam: string | null): {
  monthStart: Date;
  nextMonthStart: Date;
} {
  const now = new Date();
  let offsetMinutes = now.getTimezoneOffset();

  if (tzOffsetParam !== null && tzOffsetParam.trim() !== "") {
    const parsed = Number(tzOffsetParam);
    if (Number.isInteger(parsed) && parsed >= -840 && parsed <= 840) {
      offsetMinutes = parsed;
    }
  }

  const shifted = new Date(now.getTime() - offsetMinutes * 60_000);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();

  return {
    monthStart: new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) + offsetMinutes * 60_000),
    nextMonthStart: new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0) + offsetMinutes * 60_000),
  };
}

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    const isAdmin = authUser.role === "ADMIN";
    if (!isAdmin && !authUser.departmentId) {
      return createErrorResponse(
        "Forbidden",
        "Manager account is not assigned to a department",
        403
      );
    }
    const deptScope = isAdmin ? undefined : authUser.departmentId ?? undefined;
    const { monthStart, nextMonthStart } = getCurrentMonthRange(
      req.nextUrl.searchParams.get("tzOffset")
    );

    if (isDatabaseMocked()) {
      const allOrders = mockDataStore.getOrders({ departmentId: deptScope });
      const allProds = mockDataStore.getProducts({}).products;
      const monthStartMs = monthStart.getTime();
      const nextMonthStartMs = nextMonthStart.getTime();
      const isInCurrentMonth = (createdAt: Date | string) => {
        const ts = new Date(createdAt).getTime();
        return Number.isFinite(ts) && ts >= monthStartMs && ts < nextMonthStartMs;
      };

      const spendMtdCents = allOrders
        .filter((o) => o.status === "APPROVED" && isInCurrentMonth(o.createdAt))
        .reduce((sum, o) => sum + o.totalCents, 0);

      const totalSpendCents = allOrders
        .filter((o) => o.status === "APPROVED")
        .reduce((sum, o) => sum + o.totalCents, 0);

      const pendingApprovalsCount = allOrders.filter(
        (o) => o.status === "PENDING_APPROVAL"
      ).length;

      const monthlyOrderVolume = allOrders.filter((o) =>
        isInCurrentMonth(o.createdAt)
      ).length;

      const totalOrderVolume = allOrders.length;

      const lowStockAlertCount = allProds.filter(
        (p) => p.stockQuantity <= (p.lowStockThreshold ?? 5)
      ).length;

      return NextResponse.json(
        {
          success: true,
          spendMtdCents,
          totalSpendCents,
          pendingApprovalsCount,
          monthlyOrderVolume,
          totalOrderVolume,
          lowStockAlertCount,
        },
        { status: 200 }
      );
    }

    // Live PostgreSQL (department-scoped for Managers, global for Admins)
    const monthlyCreatedWhere = and(
      gte(schema.orders.createdAt, monthStart),
      lt(schema.orders.createdAt, nextMonthStart)
    );

    const approvedWhere = deptScope
      ? and(eq(schema.orders.status, "APPROVED"), eq(schema.orders.departmentId, deptScope))
      : eq(schema.orders.status, "APPROVED");

    const monthlyApprovedWhere = and(approvedWhere, monthlyCreatedWhere);

    const pendingWhere = deptScope
      ? and(eq(schema.orders.status, "PENDING_APPROVAL"), eq(schema.orders.departmentId, deptScope))
      : eq(schema.orders.status, "PENDING_APPROVAL");

    const monthlyOrdersWhere = deptScope
      ? and(eq(schema.orders.departmentId, deptScope), monthlyCreatedWhere)
      : monthlyCreatedWhere;

    const totalOrdersQuery = deptScope
      ? db
          .select({ count: sql<number>`count(*)` })
          .from(schema.orders)
          .where(eq(schema.orders.departmentId, deptScope))
      : db.select({ count: sql<number>`count(*)` }).from(schema.orders);

    const [
      monthlyApprovedResult,
      totalApprovedResult,
      monthlyOrdersResult,
      totalOrdersResult,
      pendingResult,
      lowStockResult,
    ] = await Promise.all([
      db
        .select({ total: sql<number>`coalesce(sum(${schema.orders.totalCents}), 0)` })
        .from(schema.orders)
        .where(monthlyApprovedWhere),
      db
        .select({ total: sql<number>`coalesce(sum(${schema.orders.totalCents}), 0)` })
        .from(schema.orders)
        .where(approvedWhere),
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.orders)
        .where(monthlyOrdersWhere),
      totalOrdersQuery,
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.orders)
        .where(pendingWhere),
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.products)
        .where(sql`${schema.products.stockQuantity} <= ${schema.products.lowStockThreshold}`),
    ]);

    const spendMtdCents = Number(monthlyApprovedResult[0]?.total || 0);
    const totalSpendCents = Number(totalApprovedResult[0]?.total || 0);
    const monthlyOrderVolume = Number(monthlyOrdersResult[0]?.count || 0);
    const totalOrderVolume = Number(totalOrdersResult[0]?.count || 0);
    const pendingApprovalsCount = Number(pendingResult[0]?.count || 0);
    const lowStockAlertCount = Number(lowStockResult[0]?.count || 0);

    return NextResponse.json(
      {
        success: true,
        spendMtdCents,
        totalSpendCents,
        pendingApprovalsCount,
        monthlyOrderVolume,
        totalOrderVolume,
        lowStockAlertCount,
      },
      { status: 200 }
    );
  },
  { allowedRoles: ["ADMIN", "MANAGER"] }
);
