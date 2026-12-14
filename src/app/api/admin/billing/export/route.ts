import { NextRequest, NextResponse } from "next/server";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { db, schema, mockDataStore } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { desc, eq, inArray } from "drizzle-orm";
import { escapeCsvCell } from "@/lib/security/url";
import { normalizeDepartmentUuid } from "@/lib/utils";
import { withSchemaRecovery } from "@/lib/db/ensure-schema";
import { classifyOperationalDbError } from "@/lib/auth/db-auth-utils";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

type NormalizedExportItem = {
  sku: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  itemTotalCents: number;
};

type NormalizedExportOrder = {
  orderNumber: string;
  orderId: string;
  createdAt: Date | string;
  userDisplay: string;
  departmentDisplay: string;
  status: string;
  totalCents: number;
  items: NormalizedExportItem[];
};

type BillingRow = {
  orderNumber: string;
  orderId: string;
  date: string;
  userId: string;
  department: string;
  status: string;
  sku: string;
  productName: string;
  quantity: number;
  unitPrice: string;
  itemTotal: string;
  orderTotal: string;
};

type StatusTotals = {
  orders: number;
  lineItems: number;
  units: number;
  amountCents: number;
};

const MAX_EXPORT_ORDERS = 2000;
const ITEM_QUERY_CHUNK_SIZE = 500;

function formatCents(cents: number): string {
  return String(Math.round(cents / 100));
}

function quoteCsvCell(value: unknown): string {
  const escaped = escapeCsvCell(value);
  return escaped.startsWith('"') && escaped.endsWith('"')
    ? escaped
    : `"${escaped}"`;
}

function emptyStatusTotals(): StatusTotals {
  return { orders: 0, lineItems: 0, units: 0, amountCents: 0 };
}

function addOrderToTotals(target: StatusTotals, order: NormalizedExportOrder, orderUnits: number): void {
  target.orders += 1;
  target.lineItems += Math.max(1, order.items.length);
  target.units += orderUnits;
  target.amountCents += order.totalCents;
}

/**
 * Fetches normalized orders with user, department, and item details for CSV export.
 */
async function loadExportOrders(deptScope?: string): Promise<NormalizedExportOrder[]> {
  if (isDatabaseMocked()) {
    const orders = mockDataStore.getOrders({ departmentId: deptScope, limit: MAX_EXPORT_ORDERS });
    return orders.map((order) => {
      const detailed = mockDataStore.getOrderById(order.id);
      const items = detailed?.items || [];
      return {
        orderNumber: order.orderNumber,
        orderId: order.id,
        createdAt: order.createdAt,
        userDisplay: detailed?.user?.name || detailed?.user?.email || order.userId,
        departmentDisplay: detailed?.department?.name || order.departmentId,
        status: order.status,
        totalCents: order.totalCents,
        items: items.map((item) => ({
          sku: item.product?.sku || "N/A",
          productName: item.product?.name || "Unknown Product",
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          itemTotalCents: item.totalPriceCents ?? item.unitPriceCents * item.quantity,
        })),
      };
    });
  }

  let scopedDeptId = deptScope;
  if (scopedDeptId) {
    try {
      scopedDeptId = normalizeDepartmentUuid(scopedDeptId);
    } catch {
      // Fall back to raw identifier if a non-slug custom identifier is supplied
    }
  }

  return await withSchemaRecovery(async () => {
    const baseQuery = db
      .select({
        order: schema.orders,
        userName: schema.users.name,
        userEmail: schema.users.email,
        deptName: schema.departments.name,
      })
      .from(schema.orders)
      .leftJoin(schema.users, eq(schema.orders.userId, schema.users.id))
      .leftJoin(schema.departments, eq(schema.orders.departmentId, schema.departments.id));

    const orderRecords = scopedDeptId
      ? await baseQuery
          .where(eq(schema.orders.departmentId, scopedDeptId))
          .orderBy(desc(schema.orders.createdAt))
          .limit(MAX_EXPORT_ORDERS)
      : await baseQuery
          .orderBy(desc(schema.orders.createdAt))
          .limit(MAX_EXPORT_ORDERS);

    if (orderRecords.length === 0) {
      return [];
    }

    const orderIds = orderRecords.map((r) => r.order.id);
    const itemsByOrderId = new Map<
      string,
      Array<{
        order_items: typeof schema.orderItems.$inferSelect;
        products: typeof schema.products.$inferSelect | null;
      }>
    >();

    for (let i = 0; i < orderIds.length; i += ITEM_QUERY_CHUNK_SIZE) {
      const chunk = orderIds.slice(i, i + ITEM_QUERY_CHUNK_SIZE);
      const chunkItems = await db
        .select()
        .from(schema.orderItems)
        .leftJoin(schema.products, eq(schema.orderItems.productId, schema.products.id))
        .where(inArray(schema.orderItems.orderId, chunk));

      for (const row of chunkItems) {
        const orderId = row.order_items.orderId;
        const list = itemsByOrderId.get(orderId);
        if (list) {
          list.push(row);
        } else {
          itemsByOrderId.set(orderId, [row]);
        }
      }
    }

    return orderRecords.map(({ order, userName, userEmail, deptName }) => {
      const joinedItems = itemsByOrderId.get(order.id) || [];
      return {
        orderNumber: order.orderNumber,
        orderId: order.id,
        createdAt: order.createdAt,
        userDisplay: userName || userEmail || order.userId,
        departmentDisplay: deptName || order.departmentId,
        status: order.status,
        totalCents: order.totalCents,
        items: joinedItems.map((row) => ({
          sku: row.products?.sku || "N/A",
          productName: row.products?.name || "Unknown Product",
          quantity: row.order_items.quantity,
          unitPriceCents: row.order_items.unitPriceCents,
          itemTotalCents: row.order_items.totalPriceCents,
        })),
      };
    });
  });
}

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    if (authUser.role !== "ADMIN" && !authUser.departmentId) {
      return createErrorResponse(
        "Forbidden",
        "Manager account is not assigned to a department",
        403
      );
    }

    const deptScope = authUser.role === "ADMIN" ? undefined : authUser.departmentId ?? undefined;
    let exportOrders: NormalizedExportOrder[];
    try {
      exportOrders = await loadExportOrders(deptScope);
    } catch (err: unknown) {
      const dbErr = classifyOperationalDbError(err, {
        path: "/api/admin/billing/export",
        method: "GET",
        ip: extractTrustedClientIp(req),
        userId: authUser.id,
      });
      if (dbErr) {
        return createErrorResponse(dbErr.error, dbErr.message, dbErr.statusCode);
      }
      throw err;
    }

    const rows: BillingRow[] = [];
    let totalUnits = 0;
    let grandItemTotalCents = 0;
    let grandOrderTotalCents = 0;

    const statusSummary: Record<"APPROVED" | "PENDING_APPROVAL" | "REJECTED" | "CANCELLED", StatusTotals> = {
      APPROVED: emptyStatusTotals(),
      PENDING_APPROVAL: emptyStatusTotals(),
      REJECTED: emptyStatusTotals(),
      CANCELLED: emptyStatusTotals(),
    };

    for (const order of exportOrders) {
      const orderDate = new Date(order.createdAt).toISOString().replace("T", " ").slice(0, 19);
      const orderTotal = formatCents(order.totalCents);
      let orderUnits = 0;

      if (order.items.length === 0) {
        rows.push({
          orderNumber: order.orderNumber,
          orderId: order.orderId,
          date: orderDate,
          userId: order.userDisplay,
          department: order.departmentDisplay,
          status: order.status,
          sku: "N/A",
          productName: "No Items",
          quantity: 0,
          unitPrice: "0",
          itemTotal: "0",
          orderTotal,
        });
      } else {
        order.items.forEach((item, index) => {
          orderUnits += item.quantity;
          grandItemTotalCents += item.itemTotalCents;
          rows.push({
            orderNumber: order.orderNumber,
            orderId: order.orderId,
            date: orderDate,
            userId: order.userDisplay,
            department: order.departmentDisplay,
            status: order.status,
            sku: item.sku,
            productName: item.productName,
            quantity: item.quantity,
            unitPrice: formatCents(item.unitPriceCents),
            itemTotal: formatCents(item.itemTotalCents),
            // Emit Order Total once per order so summing the column in Excel never double-counts multi-item orders
            orderTotal: index === 0 ? orderTotal : "",
          });
        });
      }

      totalUnits += orderUnits;
      grandOrderTotalCents += order.totalCents;

      if (order.status in statusSummary) {
        addOrderToTotals(
          statusSummary[order.status as keyof typeof statusSummary],
          order,
          orderUnits
        );
      }
    }

    const activeTotals: StatusTotals = {
      orders: statusSummary.APPROVED.orders + statusSummary.PENDING_APPROVAL.orders,
      lineItems: statusSummary.APPROVED.lineItems + statusSummary.PENDING_APPROVAL.lineItems,
      units: statusSummary.APPROVED.units + statusSummary.PENDING_APPROVAL.units,
      amountCents: statusSummary.APPROVED.amountCents + statusSummary.PENDING_APPROVAL.amountCents,
    };

    const headers = [
      "Order Number",
      "Order ID",
      "Date & Time",
      "User / Employee",
      "Department",
      "Order Status",
      "Product SKU",
      "Product Name",
      "Quantity",
      "Unit Price (₹)",
      "Item Total (₹)",
      "Order Total (₹)",
    ];

    const summaryEntries: Array<[string, StatusTotals]> = [
      ["Approved (Billable)", statusSummary.APPROVED],
      ["Pending Approval", statusSummary.PENDING_APPROVAL],
      ["Rejected", statusSummary.REJECTED],
      ["Cancelled", statusSummary.CANCELLED],
      ["Active Total (Approved + Pending)", activeTotals],
    ];

    const summaryBreakdownRows = [
      ["BATCH SUMMARY BY STATUS", "Orders", "Line Items", "Total Units", "Total Amount (₹)"]
        .map(escapeCsvCell)
        .join(","),
      ...summaryEntries.map(([label, totals]) =>
        [
          escapeCsvCell(label),
          totals.orders,
          totals.lineItems,
          totals.units,
          formatCents(totals.amountCents),
        ].join(",")
      ),
    ];

    const grandTotalRow = [
      escapeCsvCell("GRAND TOTAL (ALL EXPORTED ORDERS)"),
      escapeCsvCell(`${exportOrders.length} orders`),
      "",
      "",
      "",
      "",
      "",
      escapeCsvCell(`${rows.length} line items`),
      totalUnits,
      "",
      formatCents(grandItemTotalCents),
      formatCents(grandOrderTotalCents),
    ].join(",");

    const csvRows = [
      headers.join(","),
      ...rows.map((r) =>
        [
          escapeCsvCell(r.orderNumber),
          escapeCsvCell(r.orderId),
          escapeCsvCell(r.date),
          escapeCsvCell(r.userId),
          escapeCsvCell(r.department),
          escapeCsvCell(r.status),
          quoteCsvCell(r.sku),
          quoteCsvCell(r.productName),
          r.quantity,
          quoteCsvCell(r.unitPrice),
          quoteCsvCell(r.itemTotal),
          quoteCsvCell(r.orderTotal),
        ].join(",")
      ),
      "",
      grandTotalRow,
      "",
      ...summaryBreakdownRows,
    ];

    const csvContent = "\uFEFF" + csvRows.join("\r\n");
    const today = new Date().toISOString().slice(0, 10);

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="billing-cost-sheet-${today}.csv"`,
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { allowedRoles: ["ADMIN", "MANAGER"] }
);
