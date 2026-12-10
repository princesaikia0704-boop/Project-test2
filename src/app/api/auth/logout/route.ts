import { NextRequest, NextResponse } from "next/server";
import { inArray, sql } from "drizzle-orm";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import {
  ACCOUNTS_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  clearSessionCookies,
  setSavedAccountsCookie,
  verifyAccountTokens,
} from "@/lib/auth/session";
import { recordMinimumSessionVersion } from "@/lib/auth/session-revocation";
import { db, schema, mockDataStore } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { isUuid } from "@/lib/utils";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

function applyLogoutCookieChanges(
  res: NextResponse,
  options: {
    clearAll: boolean;
    targetUserId: string | null;
    activeUserId: string | null;
    verifiedAccounts: { token: string; payload: { sub: string } }[];
  }
): void {
  if (options.clearAll) {
    clearSessionCookies(res, { clearAllAccounts: true });
    return;
  }

  const removeId = options.targetUserId || options.activeUserId || null;
  const remaining = options.verifiedAccounts
    .filter((entry) => !removeId || entry.payload.sub !== removeId)
    .map((entry) => entry.token);

  setSavedAccountsCookie(res, remaining);

  if (!options.targetUserId || (options.activeUserId && options.targetUserId === options.activeUserId)) {
    clearSessionCookies(res, { clearAllAccounts: false });
  }
}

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

  let revocationFailed = false;

  if (userIdsToRevoke.length > 0) {
    try {
      if (isDatabaseMocked()) {
        for (const uid of userIdsToRevoke) {
          const mockUser = mockDataStore.findUserById(uid);
          if (mockUser) {
            const nextVersion = (mockUser.sessionVersion ?? 1) + 1;
            mockDataStore.updateUserAuth(uid, {
              sessionVersion: nextVersion,
            });
            await recordMinimumSessionVersion(uid, nextVersion, SESSION_TTL_SECONDS);
          }
        }
      } else {
        const validUuids = userIdsToRevoke.filter((uid) => isUuid(uid));
        if (validUuids.length > 0) {
          const updatedRows = await db
            .update(schema.users)
            .set({
              sessionVersion: sql`${schema.users.sessionVersion} + 1`,
              updatedAt: new Date(),
            })
            .where(inArray(schema.users.id, validUuids))
            .returning({
              id: schema.users.id,
              sessionVersion: schema.users.sessionVersion,
            });

          await Promise.all(
            updatedRows.map((row) =>
              recordMinimumSessionVersion(row.id, row.sessionVersion, SESSION_TTL_SECONDS)
            )
          );
        }
      }
    } catch (err: unknown) {
      revocationFailed = true;
      logSecurityEvent({
        event: "AUTH_SESSION_REVOKE_FAILED",
        severity: "HIGH",
        userId: targetUserId ?? authUser?.id ?? null,
        ip: extractTrustedClientIp(req),
        path: "/api/auth/logout",
        method: "POST",
        reason: err instanceof Error ? err.message : "Failed to bump sessionVersion on logout",
      });
    }
  }

  if (revocationFailed) {
    const errRes = createErrorResponse(
      "SessionRevocationFailed",
      "Signed out locally, but failed to revoke server session. Please retry or contact an administrator.",
      503
    );
    applyLogoutCookieChanges(errRes, {
      clearAll,
      targetUserId,
      activeUserId: authUser?.id ?? null,
      verifiedAccounts,
    });
    return errRes;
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
  applyLogoutCookieChanges(res, {
    clearAll,
    targetUserId,
    activeUserId: authUser?.id ?? null,
    verifiedAccounts,
  });
  return res;
});
