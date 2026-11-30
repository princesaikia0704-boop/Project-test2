/**
 * Server-Side Zero-Trust Authentication Resolver (Node.js Runtime).
 * Independently verifies either Clerk JWT sessions or signed HttpOnly session cookies
 * inside API routes and Server Components (Defense-in-Depth against middleware bypass).
 */

import type { NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db, schema, mockDataStore } from "@/lib/db";
import { isClerkConfigured, isDatabaseMocked, isDemoAuthEnabled } from "@/lib/mock/utils";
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
import { resolveSafeDepartmentId } from "./db-auth-utils";
import { logSecurityEvent } from "@/lib/security/logger";

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  departmentId: string;
  email: string;
  name: string;
  authProvider: "clerk" | "session" | "demo";
}

const DEFAULT_DEPARTMENT_UUID = "10000000-0000-0000-0000-000000000001";

export const DEMO_PERSONAS: Record<
  string,
  { id: string; role: UserRole; departmentId: string; name: string; email: string }
> = {
  "user-alice-emp": {
    id: "30000000-0000-0000-0000-000000000001",
    role: "EMPLOYEE",
    departmentId: "10000000-0000-0000-0000-000000000001",
    name: "Alice Engineer",
    email: "alice@company.com",
  },
  "user-bob-emp": {
    id: "30000000-0000-0000-0000-000000000004",
    role: "EMPLOYEE",
    departmentId: "10000000-0000-0000-0000-000000000001",
    name: "Bob Staff Engineer",
    email: "bob@company.com",
  },
  "user-carol-mgr": {
    id: "30000000-0000-0000-0000-000000000002",
    role: "MANAGER",
    departmentId: "10000000-0000-0000-0000-000000000001",
    name: "Carol Manager",
    email: "carol@company.com",
  },
  "user-dave-adm": {
    id: "30000000-0000-0000-0000-000000000003",
    role: "ADMIN",
    departmentId: "10000000-0000-0000-0000-000000000005",
    name: "Dave Administrator",
    email: "dave@company.com",
  },
};

async function resolveClerkAuthenticatedUser(): Promise<AuthenticatedUser | null> {
  try {
    const { auth, currentUser } = await import("@clerk/nextjs/server");
    const { userId: clerkUserId } = await auth();
    if (!clerkUserId) return null;

    if (isDatabaseMocked()) {
      const clerkUser = await currentUser();
      const email =
        clerkUser?.emailAddresses?.[0]?.emailAddress?.toLowerCase() ||
        `${clerkUserId}@clerk.local`;
      const existing = mockDataStore.findUserByEmail(email);
      if (existing) {
        return {
          id: existing.id,
          role: existing.role,
          departmentId: existing.departmentId || DEFAULT_DEPARTMENT_UUID,
          email: existing.email,
          name: existing.name,
          authProvider: "clerk",
        };
      }
      return {
        id: clerkUserId,
        role: "EMPLOYEE",
        departmentId: DEFAULT_DEPARTMENT_UUID,
        email,
        name: clerkUser?.fullName || clerkUser?.firstName || "Employee",
        authProvider: "clerk",
      };
    }

    // Look up user in live PostgreSQL by clerkId (never select passwordHash)
    const rows = await db
      .select({
        id: schema.users.id,
        role: schema.users.role,
        departmentId: schema.users.departmentId,
        email: schema.users.email,
        name: schema.users.name,
      })
      .from(schema.users)
      .where(eq(schema.users.clerkId, clerkUserId))
      .limit(1);

    if (rows.length > 0) {
      const u = rows[0];
      return {
        id: u.id,
        role: u.role,
        departmentId: u.departmentId || DEFAULT_DEPARTMENT_UUID,
        email: u.email,
        name: u.name,
        authProvider: "clerk",
      };
    }

    // Auto-provision verified Clerk user with least-privilege EMPLOYEE role
    const clerkUser = await currentUser();
    const email =
      clerkUser?.emailAddresses?.[0]?.emailAddress?.toLowerCase() ||
      `${clerkUserId}@clerk.local`;
    const name = clerkUser?.fullName || clerkUser?.firstName || email.split("@")[0];

    const byEmail = await db
      .select({
        id: schema.users.id,
        role: schema.users.role,
        departmentId: schema.users.departmentId,
        email: schema.users.email,
        name: schema.users.name,
      })
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);

    if (byEmail.length > 0) {
      await db
        .update(schema.users)
        .set({ clerkId: clerkUserId, updatedAt: new Date() })
        .where(eq(schema.users.id, byEmail[0].id));
      return {
        id: byEmail[0].id,
        role: byEmail[0].role,
        departmentId: byEmail[0].departmentId || DEFAULT_DEPARTMENT_UUID,
        email: byEmail[0].email,
        name: byEmail[0].name,
        authProvider: "clerk",
      };
    }

    const deptRes = await resolveSafeDepartmentId(DEFAULT_DEPARTMENT_UUID, false);
    const [created] = await db
      .insert(schema.users)
      .values({
        clerkId: clerkUserId,
        email,
        name,
        role: "EMPLOYEE",
        departmentId: deptRes.ok ? deptRes.departmentId : null,
      })
      .returning({
        id: schema.users.id,
        role: schema.users.role,
        departmentId: schema.users.departmentId,
        email: schema.users.email,
        name: schema.users.name,
      });

    return {
      id: created.id,
      role: created.role,
      departmentId: created.departmentId || DEFAULT_DEPARTMENT_UUID,
      email: created.email,
      name: created.name,
      authProvider: "clerk",
    };
  } catch (err: any) {
    logSecurityEvent({
      event: "AUTH_SESSION_INVALID",
      severity: "WARN",
      reason: err?.message || "Clerk session lookup failed",
    });
    return null;
  }
}

/**
 * Resolves the authoritative authenticated user for an incoming API request.
 * Never trusts x-user-id, x-user-role, x-department-id, or client mock_* cookies.
 */
export async function resolveServerSession(
  req: NextRequest
): Promise<AuthenticatedUser | null> {
  // 1. Clerk JWT verification when Clerk is configured
  if (isClerkConfigured()) {
    const clerkSession = await resolveClerkAuthenticatedUser();
    if (clerkSession) return clerkSession;
  }

  // 2. Signed HttpOnly session cookie (issued by /api/auth/login, /register, or /demo-session)
  const rawToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const payload = await verifySessionToken(rawToken);
  if (!payload) {
    return null;
  }

  // Strictly disallow demo session tokens when demo auth is disabled (e.g. production)
  if (payload.demo) {
    if (!isDemoAuthEnabled()) {
      logSecurityEvent({
        event: "PRIVILEGE_ESCALATION_ATTEMPT",
        severity: "HIGH",
        userId: payload.sub,
        role: payload.role,
        path: req.nextUrl?.pathname,
        method: req.method,
        reason: "Demo session token presented while demo auth is disabled",
      });
      return null;
    }
    return {
      id: payload.sub,
      role: payload.role,
      departmentId: payload.dept || DEFAULT_DEPARTMENT_UUID,
      email: payload.email,
      name: payload.name,
      authProvider: "demo",
    };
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
  } catch (err: any) {
    logSecurityEvent({
      event: "AUTH_SESSION_INVALID",
      severity: "WARN",
      userId: payload.sub,
      path: req.nextUrl?.pathname,
      method: req.method,
      reason: err?.message || "Session user DB lookup failed",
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
  authProvider: "session" | "demo";
  isActive: boolean;
}

async function getCandidateAccountPayloads(req: NextRequest): Promise<SessionPayload[]> {
  const allowDemo = isDemoAuthEnabled();
  const entries = await verifyAccountTokens(
    req.cookies.get(ACCOUNTS_COOKIE_NAME)?.value,
    allowDemo
  );
  const payloads = entries.map((e) => e.payload);
  const seen = new Set(payloads.map((p) => p.sub));

  const activeToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (activeToken) {
    const activePayload = await verifySessionToken(activeToken);
    if (activePayload && (!activePayload.demo || allowDemo) && !seen.has(activePayload.sub)) {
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

  const allowDemo = isDemoAuthEnabled();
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
    if (payload.demo) {
      if (!allowDemo) continue;
      summaries.push({
        id: payload.sub,
        name: payload.name,
        email: payload.email,
        role: payload.role,
        departmentId: payload.dept || DEFAULT_DEPARTMENT_UUID,
        authProvider: "demo",
        isActive: Boolean(activeUserId && activeUserId === payload.sub),
      });
      continue;
    }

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

  if (matching.demo) {
    if (!isDemoAuthEnabled()) return null;
    const token = await signSessionToken({
      sub: matching.sub,
      role: matching.role,
      dept: matching.dept || DEFAULT_DEPARTMENT_UUID,
      email: matching.email,
      name: matching.name,
      ver: matching.ver,
      demo: true,
    });
    return {
      token,
      user: {
        id: matching.sub,
        role: matching.role,
        departmentId: matching.dept || DEFAULT_DEPARTMENT_UUID,
        email: matching.email,
        name: matching.name,
        authProvider: "demo",
      },
    };
  }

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
