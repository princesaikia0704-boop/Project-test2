import { NextRequest, NextResponse } from "next/server";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { orderRepo } from "@/repositories/order.repo";
import { classifyOperationalDbError } from "@/lib/auth/db-auth-utils";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    if (authUser.role === "MANAGER" && !authUser.departmentId) {
      return createErrorResponse(
        "Forbidden",
        "Manager account is not assigned to a department",
        403
      );
    }

    // Managers are strictly scoped to their own department; only Admins see all
    const deptFilter =
      authUser.role === "ADMIN" ? undefined : authUser.departmentId ?? undefined;
    try {
      const approvals = await orderRepo.listPendingApprovals(deptFilter);

      return NextResponse.json(
        {
          success: true,
          count: approvals.length,
          approvals,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      const classified = classifyOperationalDbError(err, {
        path: "/api/admin/approvals",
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
