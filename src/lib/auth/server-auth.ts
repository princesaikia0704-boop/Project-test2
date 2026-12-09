/**
 * Server-Side Zero-Trust Authentication Resolver (Node.js Runtime).
 * Independently verifies signed HttpOnly session cookies
 * inside API routes and Server Components (Defense-in-Depth against middleware bypass).
 */

import type { NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db, schema, mockDataStore } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { isUuid } from "@/lib/utils";
import {
  ACCOUNTS_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SessionPayload,
  UserRole,
  signSessionToken,
  verifyAccountTokens,
  verifySessionToken,
} from "./session";
import { logSecurityEvent } from "@/lib/security/logger";

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  departmentId: string;
  email: string;
  name: string;
  authProvider: "session";
}

const DEFAULT_DEPARTMENT_UUID = "10000000-0000-0000-0000-000000000001";

/**
 * Resolves the authoritative authenticated user for an incoming API request.
 * Never trusts x-user-id, x-user-role, x-department-id, or client mock_* cookies.
 */
export async function resolveServerSession(
  req: NextRequest
): Promise<AuthenticatedUser | null> {
  // 1. Signed HttpOnly session cookie (issued by /api/auth/login or /register)
  const rawToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const payload = await verifySessionToken(rawToken);
  if (!payload) {
    return null;
  }

  // Reject legacy demo session tokens
  if (payload.demo) {
    logSecurityEvent({
      event: "PRIVILEGE_ESCALATION_ATTEMPT",
      severity: "HIGH",
      userId: payload.sub,
      role: payload.role,
      path: req.nextUrl?.pathname,
      method: req.method,
      reason: "Legacy demo session token rejected",
    });
    return null;
  }

  // 3. Verify live user status & sessionVersion against authoritative data store
  if (isDatabaseMocked()) {
    const mockUser = mockDataStore.findUserById(payload.sub);
    if (!mockUser) return null;
    if ((mockUser.sessionVersion ?? 1) !== payload.ver) return null;
    return {
      id: mockUser.id,
      role: mockUser.role,
      departmentId: mockUser.departmentId || DEFAULT_DEPARTMENT_UUID,
      email: mockUser.email,
      name: mockUser.name,
      authProvider: "session",
    };
  }

  if (!isUuid(payload.sub)) {
    return null;
  }

  try {
    const rows = await db
      .select({
        id: schema.users.id,
        role: schema.users.role,
        departmentId: schema.users.departmentId,
        email: schema.users.email,
        name: schema.users.name,
        sessionVersion: schema.users.sessionVersion,
      })
      .from(schema.users)
      .where(eq(schema.users.id, payload.sub))
      .limit(1);

    if (rows.length === 0) return null;
    const dbUser = rows[0];
    if (dbUser.sessionVersion !== payload.ver) {
      return null;
    }

    return {
      id: dbUser.id,
      role: dbUser.role,
      departmentId: dbUser.departmentId || DEFAULT_DEPARTMENT_UUID,
      email: dbUser.email,
      name: dbUser.name,
      authProvider: "session",
    };
  } catch (err: unknown) {
    logSecurityEvent({
      event: "AUTH_SESSION_INVALID",
      severity: "WARN",
      userId: payload.sub,
      path: req.nextUrl?.pathname,
      method: req.method,
      reason: err instanceof Error ? err.message : "Session user DB lookup failed",
    });
    return null;
  }
}

export interface SavedAccountSummary {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  departmentId: string;
  authProvider: "session";
  isActive: boolean;
}

async function getCandidateAccountPayloads(req: NextRequest): Promise<SessionPayload[]> {
  const entries = await verifyAccountTokens(
    req.cookies.get(ACCOUNTS_COOKIE_NAME)?.value
  );
  const payloads = entries.map((e) => e.payload);
  const seen = new Set(payloads.map((p) => p.sub));

  const activeToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (activeToken) {
    const activePayload = await verifySessionToken(activeToken);
    if (activePayload && !activePayload.demo && !seen.has(activePayload.sub)) {
      payloads.unshift(activePayload);
    }
  }
  return payloads;
}

/**
 * Resolves all cryptographically verified saved accounts in the current browser's
 * HttpOnly multi-account cookie, cross-checked against live DB sessionVersion.
 */
export async function resolveSavedAccounts(
  req: NextRequest,
  activeUserId?: string | null
): Promise<SavedAccountSummary[]> {
  const payloads = await getCandidateAccountPayloads(req);
  if (payloads.length === 0) return [];

  const summaries: SavedAccountSummary[] = [];
  const dbUuids = payloads
    .filter((p) => !p.demo && isUuid(p.sub))
    .map((p) => p.sub);

  const dbUsersById = new Map<
    string,
    {
      id: string;
      role: UserRole;
      departmentId: string | null;
      email: string;
      name: string;
      sessionVersion: number;
    }
  >();

  if (!isDatabaseMocked() && dbUuids.length > 0) {
    try {
      const rows = await db
        .select({
          id: schema.users.id,
          role: schema.users.role,
          departmentId: schema.users.departmentId,
          email: schema.users.email,
          name: schema.users.name,
          sessionVersion: schema.users.sessionVersion,
        })
        .from(schema.users)
        .where(inArray(schema.users.id, dbUuids));

      for (const row of rows) {
        dbUsersById.set(row.id, row);
      }
    } catch {
      return [];
    }
  }

  for (const payload of payloads) {
    if (payload.demo) continue;

    if (isDatabaseMocked()) {
      const mockUser = mockDataStore.findUserById(payload.sub);
      if (!mockUser || (mockUser.sessionVersion ?? 1) !== payload.ver) continue;
      summaries.push({
        id: mockUser.id,
        name: mockUser.name,
        email: mockUser.email,
        role: mockUser.role,
        departmentId: mockUser.departmentId || DEFAULT_DEPARTMENT_UUID,
        authProvider: "session",
        isActive: Boolean(activeUserId && activeUserId === mockUser.id),
      });
      continue;
    }

    const dbUser = dbUsersById.get(payload.sub);
    if (!dbUser || dbUser.sessionVersion !== payload.ver) continue;
    summaries.push({
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
      departmentId: dbUser.departmentId || DEFAULT_DEPARTMENT_UUID,
      authProvider: "session",
      isActive: Boolean(activeUserId && activeUserId === dbUser.id),
    });
  }

  return summaries;
}

/**
 * Verifies a target saved account slot and mints a fresh session token from authoritative store.
 */
export async function verifyAndRefreshSavedAccount(
  req: NextRequest,
  targetUserId: string
): Promise<{ token: string; user: AuthenticatedUser } | null> {
  const payloads = await getCandidateAccountPayloads(req);
  const matching = payloads.find((p) => p.sub === targetUserId);
  if (!matching) return null;

  if (matching.demo) return null;

  if (isDatabaseMocked()) {
    const mockUser = mockDataStore.findUserById(matching.sub);
    if (!mockUser || (mockUser.sessionVersion ?? 1) !== matching.ver) return null;
    const dept = mockUser.departmentId || DEFAULT_DEPARTMENT_UUID;
    const token = await signSessionToken({
      sub: mockUser.id,
      role: mockUser.role,
      dept,
      email: mockUser.email,
      name: mockUser.name,
      ver: mockUser.sessionVersion ?? 1,
    });
    return {
      token,
      user: {
        id: mockUser.id,
        role: mockUser.role,
        departmentId: dept,
        email: mockUser.email,
        name: mockUser.name,
        authProvider: "session",
      },
    };
  }

  if (!isUuid(matching.sub)) return null;

  const rows = await db
    .select({
      id: schema.users.id,
      role: schema.users.role,
      departmentId: schema.users.departmentId,
      email: schema.users.email,
      name: schema.users.name,
      sessionVersion: schema.users.sessionVersion,
    })
    .from(schema.users)
    .where(eq(schema.users.id, matching.sub))
    .limit(1);

  const dbUser = rows[0];
  if (!dbUser || dbUser.sessionVersion !== matching.ver) return null;

  const dept = dbUser.departmentId || DEFAULT_DEPARTMENT_UUID;
  const token = await signSessionToken({
    sub: dbUser.id,
    role: dbUser.role,
    dept,
    email: dbUser.email,
    name: dbUser.name,
    ver: dbUser.sessionVersion,
  });

  return {
    token,
    user: {
      id: dbUser.id,
      role: dbUser.role,
      departmentId: dept,
      email: dbUser.email,
      name: dbUser.name,
      authProvider: "session",
    },
  };
}
