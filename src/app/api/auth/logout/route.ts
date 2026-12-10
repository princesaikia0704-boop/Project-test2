import { NextRequest, NextResponse } from "next/server";
import { inArray, sql } from "drizzle-orm";
import { withApiReliability, getRequestAuth } from "@/lib/http/api-handler";
import {
  ACCOUNTS_COOKIE_NAME,
  clearSessionCookies,
  setSavedAccountsCookie,
  verifyAccountTokens,
} from "@/lib/auth/session";
import { db, schema, mockDataStore } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { isUuid } from "@/lib/utils";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

export const POST = withApiReliability(async (req: NextRequest) => {
  const authUser = await getRequestAuth(req);
  const verifiedAccounts = await verifyAccountTokens(
    req.cookies.get(ACCOUNTS_COOKIE_NAME)?.value
  );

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

  // Only revoke sessionVersions for user IDs cryptographically verified on this request
  const ownedUserIds = new Set<string>();
  if (authUser) {
    ownedUserIds.add(authUser.id);
  }
  for (const entry of verifiedAccounts) {
    ownedUserIds.add(entry.payload.sub);
  }

  const userIdsToRevoke = clearAll
    ? Array.from(ownedUserIds)
    : targetUserId
    ? ownedUserIds.has(targetUserId)
      ? [targetUserId]
      : []
    : authUser
    ? [authUser.id]
    : [];

  if (userIdsToRevoke.length > 0) {
    try {
      if (isDatabaseMocked()) {
        for (const uid of userIdsToRevoke) {
          const mockUser = mockDataStore.findUserById(uid);
          if (mockUser) {
            mockDataStore.updateUserAuth(uid, {
              sessionVersion: (mockUser.sessionVersion ?? 1) + 1,
            });
          }
        }
      } else {
        const validUuids = userIdsToRevoke.filter((uid) => isUuid(uid));
        if (validUuids.length > 0) {
          await db
            .update(schema.users)
            .set({
              sessionVersion: sql`${schema.users.sessionVersion} + 1`,
              updatedAt: new Date(),
            })
            .where(inArray(schema.users.id, validUuids));
        }
      }
    } catch (err: unknown) {
      logSecurityEvent({
        event: "AUTH_SESSION_REVOKE_FAILED",
        severity: "WARN",
        userId: targetUserId ?? authUser?.id ?? null,
        ip: extractTrustedClientIp(req),
        path: "/api/auth/logout",
        method: "POST",
        reason: err instanceof Error ? err.message : "Failed to bump sessionVersion on logout",
      });
    }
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
  const remaining = verifiedAccounts
    .filter((entry) => !removeId || entry.payload.sub !== removeId)
    .map((entry) => entry.token);

  setSavedAccountsCookie(res, remaining);

  // Clear active session cookie when signing out the active account (or when no targetUserId was given)
  if (!targetUserId || (authUser && targetUserId === authUser.id)) {
    clearSessionCookies(res, { clearAllAccounts: false });
  }

  return res;
});
