import { NextRequest, NextResponse } from "next/server";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { getStoreSettings, updateStoreSettings } from "@/services/store-config.service";
import { DomainError } from "@/services/order.service";
import { updateStoreSettingsSchema } from "@/lib/validators/store-config.schema";

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }
    const settings = await getStoreSettings();

    const isPrivileged =
      authUser.role === "ADMIN" || authUser.role === "MANAGER";

    const config = {
      company_name: settings.companyName ?? "Corporate Office Store",
      primary_color: settings.primaryColor ?? "#4F46E5",
      logo_url: settings.logoUrl ?? "",
      ...(isPrivileged
        ? {
            auto_approve_limit_cents: settings.autoApproveLimitCents ?? 10000,
            notification_email: settings.notificationEmail ?? "",
            approval_alert_mode: (settings.approvalAlertMode || "instant") as
              | "instant"
              | "daily"
              | "none",
            low_stock_alerts_enabled: settings.lowStockAlertsEnabled ?? true,
            weekly_digest_enabled: settings.weeklyDigestEnabled ?? true,
          }
        : {}),
    };

    const publicSettings = isPrivileged
      ? settings
      : {
          id: settings.id,
          companyName: settings.companyName,
          primaryColor: settings.primaryColor,
          logoUrl: settings.logoUrl,
          currency: settings.currency,
          updatedAt: settings.updatedAt,
        };

    return NextResponse.json(
      {
        success: true,
        settings: publicSettings,
        config,
      },
      { status: 200 }
    );
  },
  { allowedRoles: ["ADMIN", "MANAGER", "EMPLOYEE"] }
);

async function handleUpdateConfig(req: NextRequest) {
  const authUser = await getRequestAuth(req);
  if (!authUser) {
    return createErrorResponse("Unauthorized", "Authentication required", 401);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return createErrorResponse(
      "ValidationError",
      "Request body must be valid JSON",
      400
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return createErrorResponse(
      "ValidationError",
      "Configuration payload is required",
      400
    );
  }

  const normalizedInput = {
    autoApproveLimitCents:
      body.auto_approve_limit_cents !== undefined
        ? body.auto_approve_limit_cents
        : body.autoApproveLimitCents,
    companyName:
      body.company_name !== undefined ? body.company_name : body.companyName,
    primaryColor:
      body.primary_color !== undefined ? body.primary_color : body.primaryColor,
    logoUrl: body.logo_url !== undefined ? body.logo_url : body.logoUrl,
    currency: body.currency,
    notificationEmail:
      body.notification_email !== undefined
        ? body.notification_email
        : body.notificationEmail,
    approvalAlertMode:
      body.approval_alert_mode !== undefined
        ? body.approval_alert_mode
        : body.approvalAlertMode,
    lowStockAlertsEnabled:
      body.low_stock_alerts_enabled !== undefined
        ? body.low_stock_alerts_enabled
        : body.lowStockAlertsEnabled,
    weeklyDigestEnabled:
      body.weekly_digest_enabled !== undefined
        ? body.weekly_digest_enabled
        : body.weeklyDigestEnabled,
  };

  const parsed = updateStoreSettingsSchema.safeParse(normalizedInput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const msg = issue?.message || "Invalid store configuration";
    const code = issue?.path.includes("autoApproveLimitCents")
      ? "InvalidThreshold"
      : issue?.path.includes("primaryColor")
      ? "InvalidColor"
      : "ValidationError";
    return createErrorResponse(code, msg, 400);
  }

  try {
    const updated = await updateStoreSettings({
      ...parsed.data,
      adminUserId: authUser.id,
    });

    const config = {
      auto_approve_limit_cents: updated.autoApproveLimitCents ?? 10000,
      company_name: updated.companyName ?? "Corporate Office Store",
      primary_color: updated.primaryColor ?? "#4F46E5",
      logo_url: updated.logoUrl ?? "",
      notification_email: updated.notificationEmail ?? "",
      approval_alert_mode: (updated.approvalAlertMode || "instant") as
        | "instant"
        | "daily"
        | "none",
      low_stock_alerts_enabled: updated.lowStockAlertsEnabled ?? true,
      weekly_digest_enabled: updated.weeklyDigestEnabled ?? true,
    };

    return NextResponse.json(
      {
        success: true,
        settings: updated,
        config,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    if (err instanceof DomainError) {
      return createErrorResponse(err.name, err.message, err.statusCode);
    }
    throw err;
  }
}

export const PUT = withApiReliability(handleUpdateConfig, {
  allowedRoles: ["ADMIN"],
});

export const PATCH = withApiReliability(handleUpdateConfig, {
  allowedRoles: ["ADMIN"],
});
