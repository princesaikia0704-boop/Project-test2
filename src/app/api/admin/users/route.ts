import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { asc, eq, sql } from "drizzle-orm";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { db, txDb, schema, mockDataStore } from "@/lib/db";
import { auditRepo } from "@/repositories/audit.repo";
import { safeIdentifierSchema } from "@/lib/validators/order.schema";
import { DomainError } from "@/services/order.service";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { withSchemaRecovery } from "@/lib/db/ensure-schema";
import { classifyOperationalDbError, extractPgErrorCode } from "@/lib/auth/db-auth-utils";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";
import { isUuid } from "@/lib/utils";
import type { UserRole } from "@/lib/db/schema";

export interface AdminUserSummary {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  departmentId: string | null;
  departmentName: string | null;
  createdAt: Date | string;
}

export interface DepartmentOption {
  id: string;
  name: string;
  code: string;
}

const listUsersQuerySchema = z.object({
  unassignedOnly: z.boolean().optional(),
  q: z.string().trim().max(120).optional(),
});

const updateUserDepartmentSchema = z
  .object({
    userId: safeIdentifierSchema,
    departmentId: safeIdentifierSchema.nullable(),
  })
  .strict();

function sortUsersForDirectory(users: AdminUserSummary[]): AdminUserSummary[] {
  return [...users].sort((a, b) => {
    const aUnassigned = a.departmentId ? 1 : 0;
    const bUnassigned = b.departmentId ? 1 : 0;
    if (aUnassigned !== bUnassigned) {
      return aUnassigned - bUnassigned;
    }
    return a.name.localeCompare(b.name);
  });
}

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }
    if (authUser.role !== "ADMIN") {
      return createErrorResponse("Forbidden", "Administrator permissions required", 403);
    }

    const { searchParams } = new URL(req.url);
    const parsed = listUsersQuerySchema.safeParse({
      unassignedOnly: searchParams.get("unassignedOnly") === "true",
      q: searchParams.get("q") || undefined,
    });

    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid query parameters",
        400
      );
    }

    const { unassignedOnly, q } = parsed.data;
    const searchLower = q?.toLowerCase();

    if (isDatabaseMocked()) {
      const deptMap = new Map<string, string>();
      const departments: DepartmentOption[] = Array.from(mockDataStore.departments.values())
        .map((d) => {
          deptMap.set(d.id, d.name);
          return { id: d.id, name: d.name, code: d.code };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

      let usersList: AdminUserSummary[] = Array.from(mockDataStore.users.values()).map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        departmentId: u.departmentId ?? null,
        departmentName: u.departmentId ? (deptMap.get(u.departmentId) ?? null) : null,
        createdAt: u.createdAt,
      }));

      if (unassignedOnly) {
        usersList = usersList.filter((u) => !u.departmentId);
      }
      if (searchLower) {
        usersList = usersList.filter(
          (u) =>
            u.name.toLowerCase().includes(searchLower) ||
            u.email.toLowerCase().includes(searchLower)
        );
      }

      const sortedUsers = sortUsersForDirectory(usersList);

      return NextResponse.json(
        {
          success: true,
          count: sortedUsers.length,
          users: sortedUsers,
          departments,
        },
        { status: 200 }
      );
    }

    try {
      const { usersList, departments } = await withSchemaRecovery(async () => {
        const deptRows = await db
          .select({
            id: schema.departments.id,
            name: schema.departments.name,
            code: schema.departments.code,
          })
          .from(schema.departments)
          .orderBy(asc(schema.departments.name));

        const userRows = await db
          .select({
            id: schema.users.id,
            name: schema.users.name,
            email: schema.users.email,
            role: schema.users.role,
            departmentId: schema.users.departmentId,
            departmentName: schema.departments.name,
            createdAt: schema.users.createdAt,
          })
          .from(schema.users)
          .leftJoin(schema.departments, eq(schema.users.departmentId, schema.departments.id))
          .orderBy(
            sql`CASE WHEN ${schema.users.departmentId} IS NULL THEN 0 ELSE 1 END`,
            asc(schema.users.name)
          );

        return { usersList: userRows, departments: deptRows };
      });

      let filteredUsers: AdminUserSummary[] = usersList.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        departmentId: u.departmentId ?? null,
        departmentName: u.departmentName ?? null,
        createdAt: u.createdAt,
      }));

      if (unassignedOnly) {
        filteredUsers = filteredUsers.filter((u) => !u.departmentId);
      }
      if (searchLower) {
        filteredUsers = filteredUsers.filter(
          (u) =>
            u.name.toLowerCase().includes(searchLower) ||
            u.email.toLowerCase().includes(searchLower)
        );
      }

      return NextResponse.json(
        {
          success: true,
          count: filteredUsers.length,
          users: filteredUsers,
          departments,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      const dbErr = classifyOperationalDbError(err, {
        path: "/api/admin/users",
        method: "GET",
        ip: extractTrustedClientIp(req),
        userId: authUser.id,
      });
      if (dbErr) {
        return createErrorResponse(dbErr.error, dbErr.message, dbErr.statusCode);
      }
      throw err;
    }
  },
  { allowedRoles: ["ADMIN"] }
);

export const PATCH = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }
    if (authUser.role !== "ADMIN") {
      return createErrorResponse("Forbidden", "Administrator permissions required", 403);
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return createErrorResponse(
        "ValidationError",
        "Request body must be valid JSON",
        400
      );
    }

    const parsed = updateUserDepartmentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid user department update payload",
        400
      );
    }

    const { userId, departmentId } = parsed.data;

    if (!isDatabaseMocked()) {
      if (!isUuid(userId)) {
        return createErrorResponse("ValidationError", "Valid user UUID is required", 400);
      }
      if (departmentId !== null && !isUuid(departmentId)) {
        return createErrorResponse("ValidationError", "Valid department UUID is required", 400);
      }
    }

    try {
      if (isDatabaseMocked()) {
        const updatedUser = await mockDataStore.transaction(async () => {
          const existing = mockDataStore.findUserById(userId);
          if (!existing) {
            throw new DomainError("UserNotFound", "User not found", 404);
          }

          let nextDeptName: string | null = null;
          if (departmentId !== null) {
            const dept = mockDataStore.departments.get(departmentId);
            if (!dept) {
              throw new DomainError(
                "InvalidReference",
                "Selected department does not exist",
                400
              );
            }
            nextDeptName = dept.name;
          }

          const oldDeptId = existing.departmentId ?? null;
          existing.departmentId = departmentId;
          existing.updatedAt = new Date();
          mockDataStore.users.set(existing.id, existing);

          await auditRepo.record({
            adminUserId: authUser.id,
            action: "UPDATE",
            entityType: "USER",
            entityId: existing.id,
            oldValue: JSON.stringify({ departmentId: oldDeptId }),
            newValue: JSON.stringify({ departmentId }),
          });

          const summary: AdminUserSummary = {
            id: existing.id,
            name: existing.name,
            email: existing.email,
            role: existing.role,
            departmentId,
            departmentName: nextDeptName,
            createdAt: existing.createdAt,
          };
          return summary;
        });

        return NextResponse.json(
          {
            success: true,
            user: updatedUser,
          },
          { status: 200 }
        );
      }

      const updatedUser = await withSchemaRecovery(async () => {
        return await txDb.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);

          const lockedUsers = await tx
            .select({
              id: schema.users.id,
              name: schema.users.name,
              email: schema.users.email,
              role: schema.users.role,
              departmentId: schema.users.departmentId,
              createdAt: schema.users.createdAt,
            })
            .from(schema.users)
            .where(eq(schema.users.id, userId))
            .for("update");

          const existing = lockedUsers[0];
          if (!existing) {
            throw new DomainError("UserNotFound", "User not found", 404);
          }

          let nextDeptName: string | null = null;
          if (departmentId !== null) {
            const deptRows = await tx
              .select({
                id: schema.departments.id,
                name: schema.departments.name,
              })
              .from(schema.departments)
              .where(eq(schema.departments.id, departmentId))
              .limit(1);

            if (deptRows.length === 0) {
              throw new DomainError(
                "InvalidReference",
                "Selected department does not exist",
                400
              );
            }
            nextDeptName = deptRows[0].name;
          }

          const updatedRows = await tx
            .update(schema.users)
            .set({
              departmentId,
              updatedAt: new Date(),
            })
            .where(eq(schema.users.id, userId))
            .returning({
              id: schema.users.id,
              name: schema.users.name,
              email: schema.users.email,
              role: schema.users.role,
              departmentId: schema.users.departmentId,
              createdAt: schema.users.createdAt,
            });

          const updated = updatedRows[0];

          await auditRepo.record(
            {
              adminUserId: authUser.id,
              action: "UPDATE",
              entityType: "USER",
              entityId: updated.id,
              oldValue: JSON.stringify({ departmentId: existing.departmentId }),
              newValue: JSON.stringify({ departmentId: updated.departmentId }),
            },
            tx
          );

          const summary: AdminUserSummary = {
            id: updated.id,
            name: updated.name,
            email: updated.email,
            role: updated.role,
            departmentId: updated.departmentId ?? null,
            departmentName: nextDeptName,
            createdAt: updated.createdAt,
          };
          return summary;
        });
      });

      return NextResponse.json(
        {
          success: true,
          user: updatedUser,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        return createErrorResponse(err.name, err.message, err.statusCode);
      }

      const code = extractPgErrorCode(err);
      if (code === "22P02") {
        return createErrorResponse(
          "ValidationError",
          "Invalid user or department identifier format",
          400
        );
      }
      if (code === "23503") {
        return createErrorResponse(
          "InvalidReference",
          "Selected department does not exist",
          400
        );
      }

      const dbErr = classifyOperationalDbError(err, {
        path: "/api/admin/users",
        method: "PATCH",
        ip: extractTrustedClientIp(req),
        userId: authUser.id,
      });
      if (dbErr) {
        return createErrorResponse(dbErr.error, dbErr.message, dbErr.statusCode);
      }

      throw err;
    }
  },
  { allowedRoles: ["ADMIN"] }
);
