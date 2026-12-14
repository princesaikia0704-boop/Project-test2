import { NextRequest, NextResponse } from "next/server";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { createOrderWithACID, DomainError } from "@/services/order.service";
import { orderRepo } from "@/repositories/order.repo";
import { createOrderSchema } from "@/lib/validators/order.schema";
import { classifyOperationalDbError, extractPgErrorCode } from "@/lib/auth/db-auth-utils";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

const PG_MAX_INT = 2_147_483_647;

export const POST = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    const idempHeader =
      req.headers.get("idempotency-key") || req.headers.get("Idempotency-Key");

    if (!idempHeader || idempHeader.trim().length === 0) {
      return createErrorResponse(
        "MissingIdempotencyKey",
        "Header Idempotency-Key is required for checkout",
        400
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return createErrorResponse(
        "InvalidOrderPayload",
        "Request body must be valid JSON",
        400
      );
    }

    const parsed = createOrderSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const isQuantityErr = firstIssue?.path.includes("quantity");
      return createErrorResponse(
        isQuantityErr ? "InvalidQuantity" : "InvalidOrderPayload",
        firstIssue?.message || "Invalid order payload",
        400
      );
    }

    const totalRequestedUnits = parsed.data.items.reduce((sum, item) => sum + item.quantity, 0);
    if (!Number.isInteger(totalRequestedUnits) || totalRequestedUnits <= 0 || totalRequestedUnits > PG_MAX_INT) {
      return createErrorResponse(
        "InvalidQuantity",
        "Total ordered quantity is outside valid integer bounds",
        400
      );
    }

    if (!authUser.departmentId) {
      return createErrorResponse(
        "DepartmentRequired",
        "Your account must be assigned to a department before placing orders",
        400
      );
    }

    try {
      // Strictly bind order ownership and department to server-verified session
      const result = await createOrderWithACID({
        userId: authUser.id,
        userEmail: authUser.email,
        departmentId: authUser.departmentId,
        items: parsed.data.items,
        notes: parsed.data.notes || null,
        idempotencyKey: idempHeader.trim(),
      });

      return NextResponse.json(
        {
          success: true,
          orderId: result.orderId,
          status: result.status,
          itemsCount: result.itemsCount,
          ...(authUser.role !== "EMPLOYEE" ? { totalCents: result.totalCents } : {}),
        },
        { status: 201 }
      );
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        return createErrorResponse(err.name, err.message, err.statusCode);
      }
      const pgCode = extractPgErrorCode(err);
      if (pgCode === "22003") {
        return createErrorResponse(
          "IntegerOverflow",
          "Order quantity or total amount exceeds valid 32-bit integer range",
          400
        );
      }
      if (pgCode === "22P02" || pgCode === "23503") {
        return createErrorResponse(
          "ValidationError",
          "Invalid order reference or product selection",
          400
        );
      }
      const classified = classifyOperationalDbError(err, {
        path: "/api/orders",
        method: "POST",
        ip: extractTrustedClientIp(req),
        userId: authUser.id,
      });
      if (classified) {
        return createErrorResponse(classified.error, classified.message, classified.statusCode);
      }
      throw err;
    }
  },
  { requireIdempotency: true, allowedRoles: ["EMPLOYEE", "MANAGER", "ADMIN"] }
);

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    try {
      const orders = await orderRepo.listByUserId(authUser.id);
      const sanitizedOrders =
        authUser.role === "EMPLOYEE"
          ? orders.map(({ totalCents: _totalCents, idempotencyKey: _idempotencyKey, ...rest }) => rest)
          : orders;

      return NextResponse.json(
        {
          success: true,
          count: sanitizedOrders.length,
          orders: sanitizedOrders,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      const classified = classifyOperationalDbError(err, {
        path: "/api/orders",
        method: "GET",
        ip: extractTrustedClientIp(req),
        userId: authUser.id,
      });
      if (classified) {
        return createErrorResponse(classified.error, classified.message, classified.statusCode);
      }
      throw err;
    }
  },
  { allowedRoles: ["EMPLOYEE", "MANAGER", "ADMIN"] }
);
