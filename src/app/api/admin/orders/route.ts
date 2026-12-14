import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { orderRepo } from "@/repositories/order.repo";
import { orderStatusSchema, safeIdentifierSchema } from "@/lib/validators/order.schema";
import { isUuid } from "@/lib/utils";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { classifyOperationalDbError, extractPgErrorCode } from "@/lib/auth/db-auth-utils";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

const adminOrdersQuerySchema = z.object({
  status: orderStatusSchema.optional(),
  departmentId: safeIdentifierSchema.optional(),
});

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    const { searchParams } = new URL(req.url);
    const parsed = adminOrdersQuerySchema.safeParse({
      status: searchParams.get("status") || undefined,
      departmentId: searchParams.get("departmentId") || undefined,
    });

    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid query parameters",
        400
      );
    }

    if (
      !isDatabaseMocked() &&
      parsed.data.departmentId &&
      !isUuid(parsed.data.departmentId)
    ) {
      return createErrorResponse(
        "ValidationError",
        "Valid department UUID is required",
        400
      );
    }

    if (authUser.role === "MANAGER" && !authUser.departmentId) {
      return createErrorResponse(
        "Forbidden",
        "Manager account is not assigned to a department",
        403
      );
    }

    // Managers are strictly locked to their authenticated departmentId.
    const deptFilter =
      authUser.role === "ADMIN"
        ? parsed.data.departmentId
        : authUser.departmentId ?? undefined;

    if (!isDatabaseMocked() && deptFilter && !isUuid(deptFilter)) {
      return createErrorResponse(
        "ValidationError",
        "Valid department UUID is required",
        400
      );
    }

    try {
      const orders = await orderRepo.listDepartmentOrders(deptFilter, {
        status: parsed.data.status,
      });

      return NextResponse.json(
        {
          success: true,
          count: orders.length,
          departmentId: deptFilter || "ALL",
          orders,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      const pgCode = extractPgErrorCode(err);
      if (pgCode === "22P02" || pgCode === "23503" || pgCode === "23505") {
        return createErrorResponse(
          "ValidationError",
          "Invalid order query identifier or constraint reference",
          400
        );
      }
      if (err instanceof Error && err.message.includes("Invalid department identifier")) {
        return createErrorResponse("ValidationError", err.message, 400);
      }
      const classified = classifyOperationalDbError(err, {
        path: "/api/admin/orders",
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
  { allowedRoles: ["MANAGER", "ADMIN"] }
);
