import { NextRequest, NextResponse } from "next/server";
import { withApiReliability, createErrorResponse } from "@/lib/http/api-handler";
import { auditRepo, AuditLogWithAdmin } from "@/repositories/audit.repo";
import { auditLogQuerySchema } from "@/lib/validators/store-config.schema";

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const { searchParams } = new URL(req.url);
    const parsed = auditLogQuerySchema.safeParse({
      entityType: searchParams.get("entityType") || undefined,
      action: searchParams.get("action") || undefined,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      page: searchParams.get("page") || undefined,
      limit: searchParams.get("limit") || undefined,
    });

    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid audit log query parameters",
        400
      );
    }

    const { entityType, action, from, to, page, limit } = parsed.data;
    const offset = (page - 1) * limit;

    const { logs, total } = await auditRepo.listLogsWithCount({
      entityType: entityType && entityType !== "ALL" ? entityType : undefined,
      action: action && action !== "ALL" ? action : undefined,
      from,
      to,
      limit,
      offset,
    });

    const formattedLogs = logs.map((log: AuditLogWithAdmin) => {
      let parsedOld: unknown = log.oldValue;
      let parsedNew: unknown = log.newValue;

      if (typeof parsedOld === "string") {
        try {
          parsedOld = JSON.parse(parsedOld);
        } catch {}
      }
      if (typeof parsedNew === "string") {
        try {
          parsedNew = JSON.parse(parsedNew);
        } catch {}
      }

      return {
        ...log,
        adminUserName:
          log.adminUserName ||
          log.adminUserEmail ||
          log.adminUserId ||
          "System Automated",
        adminUserEmail: log.adminUserEmail ?? null,
        oldValue: parsedOld,
        newValue: parsedNew,
      };
    });

    return NextResponse.json(
      {
        success: true,
        count: formattedLogs.length,
        total,
        page,
        limit,
        logs: formattedLogs,
      },
      { status: 200 }
    );
  },
  { allowedRoles: ["ADMIN"] }
);

function methodNotAllowedResponse(): NextResponse {
  return new NextResponse(
    JSON.stringify({
      error: "MethodNotAllowed",
      message: "Audit logs are strictly immutable and append-only",
      statusCode: 405,
    }),
    {
      status: 405,
      headers: {
        "content-type": "application/json",
        allow: "GET",
      },
    }
  );
}

export async function PUT(): Promise<NextResponse> {
  return methodNotAllowedResponse();
}

export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowedResponse();
}

export async function POST(): Promise<NextResponse> {
  return methodNotAllowedResponse();
}

export async function PATCH(): Promise<NextResponse> {
  return methodNotAllowedResponse();
}
