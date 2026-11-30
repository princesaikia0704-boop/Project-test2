import { NextRequest, NextResponse } from "next/server";
import { withApiReliability, getRequestAuth } from "@/lib/http/api-handler";
import {
  ACCOUNTS_COOKIE_NAME,
  clearSessionCookies,
  setSavedAccountsCookie,
  verifyAccountTokens,
} from "@/lib/auth/session";
import { isDemoAuthEnabled } from "@/lib/mock/utils";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

export const POST = withApiReliability(async (req: NextRequest) => {
  const authUser = await getRequestAuth(req);

  let clearAll = false;
  let targetUserId: string | null = null;
  try {
    const rawText = await req.text();
    if (rawText.trim()) {
      const body = JSON.parse(rawText);
      if (body && typeof body === "object") {
        if (body.all === true) clearAll = true;
        if (typeof body.userId === "string" && body.userId.trim()) {
          targetUserId = body.userId.trim();
        }
      }
    }
  } catch {
    // Ignore empty or malformed optional logout payload
  }

  logSecurityEvent({
    event: "AUTH_LOGOUT",
    severity: "INFO",
    userId: targetUserId ?? authUser?.id ?? null,
    role: authUser?.role ?? null,
    ip: extractTrustedClientIp(req),
    path: "/api/auth/logout",
    method: "POST",
    reason: clearAll ? "Signed out of all saved accounts" : undefined,
  });

  const res = NextResponse.json({ success: true }, { status: 200 });

  if (clearAll) {
    clearSessionCookies(res, { clearAllAccounts: true });
    return res;
  }

  const removeId = targetUserId || authUser?.id || null;
  const remaining = (
    await verifyAccountTokens(req.cookies.get(ACCOUNTS_COOKIE_NAME)?.value, isDemoAuthEnabled())
  )
    .filter((entry) => !removeId || entry.payload.sub !== removeId)
    .map((entry) => entry.token);

  setSavedAccountsCookie(res, remaining);

  // Clear active session cookie when signing out the active account (or when no targetUserId was given)
  if (!targetUserId || (authUser && targetUserId === authUser.id)) {
    clearSessionCookies(res, { clearAllAccounts: false });
  }

  return res;
});
