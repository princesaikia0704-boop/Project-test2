import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema, mockDataStore } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { withApiReliability, createErrorResponse } from "@/lib/http/api-handler";
import { resetPasswordSchema } from "@/lib/validators/auth.schema";
import { hashPassword } from "@/lib/auth/password";
import { consumePasswordResetToken } from "@/lib/auth/password-reset";
import { clearSessionCookies, SESSION_TTL_SECONDS } from "@/lib/auth/session";
import { recordMinimumSessionVersion } from "@/lib/auth/session-revocation";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";
import { classifyAuthDbError } from "@/lib/auth/db-auth-utils";

export const POST = withApiReliability(async (req: NextRequest) => {
  const clientIp = extractTrustedClientIp(req);

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return createErrorResponse("ValidationError", "Request body must be valid JSON", 400);
  }

  const parsed = resetPasswordSchema.safeParse(rawBody);
  if (!parsed.success) {
    logSecurityEvent({
      event: "AUTH_PASSWORD_RESET_INVALID",
      severity: "WARN",
      ip: clientIp,
      path: "/api/auth/reset-password",
      method: "POST",
      reason: parsed.error.issues[0]?.message || "Malformed reset request",
    });
    return createErrorResponse(
      "ValidationError",
      parsed.error.issues[0]?.message || "Invalid reset token or weak password",
      400
    );
  }

  const newHash = await hashPassword(parsed.data.newPassword);
  let consumed: { ok: true; userId: string } | { ok: false };
  try {
    consumed = await consumePasswordResetToken(parsed.data.token, newHash);
  } catch (err) {
    const classified = classifyAuthDbError(err, {
      path: "/api/auth/reset-password",
      method: "POST",
      ip: clientIp,
    });
    if (classified) {
      return createErrorResponse(classified.error, classified.message, classified.statusCode);
    }
    throw err;
  }

  if (!consumed.ok) {
    logSecurityEvent({
      event: "AUTH_PASSWORD_RESET_INVALID",
      severity: "WARN",
      ip: clientIp,
      path: "/api/auth/reset-password",
      method: "POST",
      reason: "Expired, already used, or nonexistent reset token",
    });
    return createErrorResponse(
      "InvalidOrExpiredToken",
      "Password reset link is invalid, expired, or has already been used.",
      400
    );
  }

  logSecurityEvent({
    event: "AUTH_PASSWORD_RESET_SUCCESS",
    severity: "INFO",
    userId: consumed.userId,
    ip: clientIp,
    path: "/api/auth/reset-password",
    method: "POST",
  });

  try {
    if (isDatabaseMocked()) {
      const mockUser = mockDataStore.findUserById(consumed.userId);
      if (mockUser?.sessionVersion) {
        await recordMinimumSessionVersion(consumed.userId, mockUser.sessionVersion, SESSION_TTL_SECONDS);
      }
    } else {
      const rows = await db
        .select({ sessionVersion: schema.users.sessionVersion })
        .from(schema.users)
        .where(eq(schema.users.id, consumed.userId))
        .limit(1);
      if (rows[0]?.sessionVersion) {
        await recordMinimumSessionVersion(consumed.userId, rows[0].sessionVersion, SESSION_TTL_SECONDS);
      }
    }
  } catch (err) {
    console.warn(
      "[reset-password] Failed to cache new sessionVersion in Redis:",
      err instanceof Error ? err.message : String(err)
    );
  }

  const res = NextResponse.json(
    {
      success: true,
      message: "Password updated successfully. Please sign in with your new password.",
    },
    { status: 200 }
  );
  clearSessionCookies(res);
  return res;
});
