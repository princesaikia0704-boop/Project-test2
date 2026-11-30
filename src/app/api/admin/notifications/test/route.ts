import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { getStoreSettings } from "@/services/store-config.service";
import { isServiceMocked } from "@/lib/mock/utils";
import { getEmailFromAddress, sendNotificationEmail } from "@/lib/notifications/email";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

const testPingSchema = z.object({
  email: z.string().trim().email("Valid recipient email address is required").max(255).optional(),
});

export const POST = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    const clientIp = extractTrustedClientIp(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    let rawBody: unknown = {};
    try {
      const text = await req.text();
      if (text.trim()) {
        rawBody = JSON.parse(text);
      }
    } catch {
      return createErrorResponse("ValidationError", "Request body must be valid JSON", 400);
    }

    const parsed = testPingSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Valid email address is required",
        400
      );
    }

    const settings = await getStoreSettings();
    const targetEmail = parsed.data.email || settings.notificationEmail?.trim();
    if (!targetEmail) {
      return createErrorResponse(
        "ValidationError",
        "Enter and save an Approver & Alert Recipient Email first.",
        400
      );
    }

    if (isServiceMocked("resend")) {
      return createErrorResponse(
        "ServiceUnavailable",
        "Email service is not configured. Add RESEND_API_KEY in Vercel Environment Variables and redeploy.",
        503
      );
    }

    const companyName = settings.companyName || "Corporate Office Store";
    const result = await sendNotificationEmail({
      to: targetEmail,
      subject: `[${companyName}] Notification Test Ping`,
      text: `Hello,\n\nThis is a test notification from ${companyName} triggered by ${authUser.name} (${authUser.email}).\n\nIf you received this message, your Resend email notifications are properly configured.`,
    });

    if (!result.ok) {
      logSecurityEvent({
        event: "UNHANDLED_SERVER_ERROR",
        severity: "WARN",
        userId: authUser.id,
        role: authUser.role,
        ip: clientIp,
        path: "/api/admin/notifications/test",
        method: "POST",
        reason: `Test ping delivery failed: ${result.error || "Unknown Resend error"}`,
      });
      return createErrorResponse(
        "EmailDeliveryError",
        `Email delivery failed (${getEmailFromAddress()}): ${
          result.error || "Check RESEND_API_KEY and verified sender/recipient in Resend."
        }`,
        502
      );
    }

    return NextResponse.json(
      {
        success: true,
        recipient: targetEmail,
        messageId: result.messageId ?? null,
        message: `Test email sent to ${targetEmail}`,
      },
      { status: 200 }
    );
  },
  { allowedRoles: ["ADMIN"] }
);
