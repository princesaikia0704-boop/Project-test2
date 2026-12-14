import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { withApiReliability, createErrorResponse } from "@/lib/http/api-handler";
import { forgotPasswordSchema } from "@/lib/validators/auth.schema";
import { issuePasswordResetToken, PASSWORD_RESET_TTL_MINUTES } from "@/lib/auth/password-reset";
import { db, schema, mockDataStore } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";
import { classifyAuthDbError } from "@/lib/auth/db-auth-utils";
import { sendNotificationEmail } from "@/lib/notifications/email";
import { redis } from "@/lib/cache/redis";

const GENERIC_SUCCESS_MESSAGE =
  "If an account with that email exists, a password reset link has been sent.";
const EMAIL_RESET_LIMIT = 3;
const EMAIL_RESET_WINDOW_SECONDS = 15 * 60;
const memoryEmailThrottle = new Map<string, number[]>();

async function checkPerEmailResetLimit(normalizedEmail: string): Promise<boolean> {
  const redisKey = `rl:forgot-password:email:${normalizedEmail}`;
  try {
    const count = await redis.incr(redisKey);
    if (count === 1) {
      await redis.expire(redisKey, EMAIL_RESET_WINDOW_SECONDS);
    }
    return count <= EMAIL_RESET_LIMIT;
  } catch {
    const now = Date.now();
    const windowMs = EMAIL_RESET_WINDOW_SECONDS * 1000;
    const recent = (memoryEmailThrottle.get(normalizedEmail) || []).filter(
      (ts) => now - ts < windowMs
    );
    recent.push(now);
    memoryEmailThrottle.set(normalizedEmail, recent);
    return recent.length <= EMAIL_RESET_LIMIT;
  }
}

function resolvePasswordResetBaseUrl(): string | null {
  const configuredAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const vercelProdHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const rawCandidate =
    configuredAppUrl ||
    (vercelProdHost
      ? `https://${vercelProdHost.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}`
      : "");

  const isProd = process.env.NODE_ENV === "production";

  if (!rawCandidate) {
    return isProd ? null : "http://localhost:3000";
  }

  try {
    const parsed = new URL(rawCandidate);
    const hostname = parsed.hostname.toLowerCase();
    const isLocalHost =
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]";

    if (isProd) {
      if (parsed.protocol !== "https:" || isLocalHost) {
        return null;
      }
      return parsed.origin;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "http://localhost:3000";
    }
    return parsed.origin;
  } catch {
    return isProd ? null : "http://localhost:3000";
  }
}

export const POST = withApiReliability(async (req: NextRequest) => {
  const clientIp = extractTrustedClientIp(req);
  const resetBaseUrl = resolvePasswordResetBaseUrl();
  if (!resetBaseUrl) {
    logSecurityEvent({
      event: "UNHANDLED_SERVER_ERROR",
      severity: "CRITICAL",
      ip: clientIp,
      path: "/api/auth/forgot-password",
      method: "POST",
      reason: "NEXT_PUBLIC_APP_URL or VERCEL_PROJECT_PRODUCTION_URL must resolve to an HTTPS origin in production",
    });
    return createErrorResponse(
      "ConfigurationError",
      "Application HTTPS URL is not configured for password reset links",
      500
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return createErrorResponse("ValidationError", "Request body must be valid JSON", 400);
  }

  const parsed = forgotPasswordSchema.safeParse(rawBody);
  if (!parsed.success) {
    return createErrorResponse(
      "ValidationError",
      parsed.error.issues[0]?.message || "Valid email address is required",
      400
    );
  }

  const { email } = parsed.data;
  const normalizedEmail = email.trim().toLowerCase();
  const allowedForEmail = await checkPerEmailResetLimit(normalizedEmail);
  if (!allowedForEmail) {
    logSecurityEvent({
      event: "RATE_LIMIT_TRIGGERED",
      severity: "WARN",
      ip: clientIp,
      path: "/api/auth/forgot-password",
      method: "POST",
      reason: "Exceeded per-email password reset request throttle",
    });
    return createErrorResponse(
      "RateLimitExceeded",
      "Too many password reset requests for this email. Please try again later.",
      429
    );
  }

  let userRecord: { id: string; email: string; name: string } | null = null;

  try {
    if (isDatabaseMocked()) {
      const found = mockDataStore.findUserByEmail(email);
      if (found) userRecord = { id: found.id, email: found.email, name: found.name };
    } else {
      const rows = await db
        .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name })
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);
      userRecord = rows[0] ?? null;
    }

    logSecurityEvent({
      event: "AUTH_PASSWORD_RESET_REQUEST",
      severity: "INFO",
      userId: userRecord?.id ?? null,
      ip: clientIp,
      path: "/api/auth/forgot-password",
      method: "POST",
    });

    if (userRecord) {
      const { rawToken } = await issuePasswordResetToken(userRecord.id);
      const resetLink = `${resetBaseUrl}/login?reset_token=${rawToken}`;

      const emailResult = await sendNotificationEmail({
        to: userRecord.email,
        subject: "Password Reset Request — Corporate Office Store",
        text: `Hello ${userRecord.name},\n\nUse the single-use link below to reset your password. This link expires in ${PASSWORD_RESET_TTL_MINUTES} minutes:\n\n${resetLink}\n\nIf you did not request a password reset, ignore this email.`,
      });
      if (!emailResult.ok) {
        logSecurityEvent({
          event: "UNHANDLED_SERVER_ERROR",
          severity: "HIGH",
          userId: userRecord.id,
          ip: clientIp,
          path: "/api/auth/forgot-password",
          reason: emailResult.error || "Failed to dispatch reset email",
        });
      }
      // Never return rawToken in HTTP responses or log it in production
    }
  } catch (err) {
    const classified = classifyAuthDbError(err, {
      path: "/api/auth/forgot-password",
      method: "POST",
      ip: clientIp,
      userId: userRecord?.id ?? null,
    });
    if (classified) {
      return createErrorResponse(classified.error, classified.message, classified.statusCode);
    }
    throw err;
  }

  return NextResponse.json(
    {
      success: true,
      message: GENERIC_SUCCESS_MESSAGE,
    },
    { status: 200 }
  );
});
