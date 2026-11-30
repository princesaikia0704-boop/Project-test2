import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withApiReliability, createErrorResponse } from "@/lib/http/api-handler";
import { checkSessionSigningReady } from "@/lib/auth/db-auth-utils";
import { verifyAndRefreshSavedAccount } from "@/lib/auth/server-auth";
import { attachAccountSessionCookies } from "@/lib/auth/session";
import { isDemoAuthEnabled } from "@/lib/mock/utils";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

const switchAccountSchema = z.object({
  userId: z.string({ required_error: "userId is required" }).trim().min(1).max(100),
});

export const POST = withApiReliability(async (req: NextRequest) => {
  const clientIp = extractTrustedClientIp(req);

  const signingReady = checkSessionSigningReady({
    path: "/api/auth/switch-account",
    method: "POST",
    ip: clientIp,
  });
  if (!signingReady.ok) {
    return createErrorResponse(signingReady.error, signingReady.message, signingReady.statusCode);
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return createErrorResponse("ValidationError", "Request body must be valid JSON", 400);
  }

  const parsed = switchAccountSchema.safeParse(rawBody);
  if (!parsed.success) {
    return createErrorResponse(
      "ValidationError",
      parsed.error.issues[0]?.message || "Valid account ID is required",
      400
    );
  }

  const refreshed = await verifyAndRefreshSavedAccount(req, parsed.data.userId);
  if (!refreshed) {
    logSecurityEvent({
      event: "AUTH_SESSION_INVALID",
      severity: "WARN",
      userId: parsed.data.userId,
      ip: clientIp,
      path: "/api/auth/switch-account",
      method: "POST",
      reason: "Attempted account switch to missing, expired, or revoked account slot",
    });
    return createErrorResponse(
      "Unauthorized",
      "Saved account session has expired or is invalid. Please sign in again.",
      401
    );
  }

  logSecurityEvent({
    event: "AUTH_LOGIN_SUCCESS",
    severity: "INFO",
    userId: refreshed.user.id,
    role: refreshed.user.role,
    ip: clientIp,
    path: "/api/auth/switch-account",
    method: "POST",
    reason: "Switched active account session",
  });

  const res = NextResponse.json(
    {
      success: true,
      user: {
        id: refreshed.user.id,
        name: refreshed.user.name,
        email: refreshed.user.email,
        role: refreshed.user.role,
        departmentId: refreshed.user.departmentId,
      },
    },
    { status: 200 }
  );

  await attachAccountSessionCookies(
    res,
    req,
    refreshed.token,
    refreshed.user.id,
    isDemoAuthEnabled()
  );

  return res;
});
