/**
 * Corporate Office Store - Audit Trail Repository
 * Enforces chronological append-only audit logging for system actions and mutations.
 */

import { desc, eq, and, gte, lte, sql, SQL } from "drizzle-orm";
import { db, schema, mockDataStore, DbTransaction } from "@/lib/db";
import { AuditLog, NewAuditLog } from "@/lib/db/schema";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { normalizeUserUuid } from "@/lib/utils";

export interface ListAuditLogsFilter {
  entityType?: string;
  entityId?: string;
  adminUserId?: string;
  action?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface AuditLogWithAdmin extends AuditLog {
  adminUserName?: string | null;
  adminUserEmail?: string | null;
}

export interface IAuditRepository {
  record(entry: Omit<NewAuditLog, "id" | "createdAt">, tx?: DbTransaction): Promise<AuditLog>;
  listLogs(filter?: ListAuditLogsFilter): Promise<AuditLogWithAdmin[]>;
  listLogsWithCount(filter?: ListAuditLogsFilter): Promise<{ logs: AuditLogWithAdmin[]; total: number }>;
}

export class AuditRepository implements IAuditRepository {
  async record(entry: Omit<NewAuditLog, "id" | "createdAt">, tx?: DbTransaction): Promise<AuditLog> {
    if (isDatabaseMocked()) {
      const created = mockDataStore.addAuditLog({
        adminUserId: entry.adminUserId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        oldValue: entry.oldValue ?? null,
        newValue: entry.newValue ?? null,
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent ?? null,
      });
      return {
        ...created,
        ipAddress: created.ipAddress ?? null,
        userAgent: created.userAgent ?? null,
      };
    }

    let safeAdminUserId: string | null = null;
    if (entry.adminUserId && entry.adminUserId !== "system") {
      try {
        safeAdminUserId = normalizeUserUuid(entry.adminUserId);
      } catch {
        safeAdminUserId = null;
      }
    }
    const normalizedEntry = {
      ...entry,
      adminUserId: safeAdminUserId,
    };
    const [created] = tx
      ? await tx.insert(schema.auditLogs).values(normalizedEntry).returning()
      : await db.insert(schema.auditLogs).values(normalizedEntry).returning();
    return created;
  }

  async listLogs(filter?: ListAuditLogsFilter): Promise<AuditLogWithAdmin[]> {
    const res = await this.listLogsWithCount(filter);
    return res.logs;
  }

  async listLogsWithCount(
    filter?: ListAuditLogsFilter
  ): Promise<{ logs: AuditLogWithAdmin[]; total: number }> {
    if (isDatabaseMocked()) {
      const rawLogs = mockDataStore.getAuditLogs(filter);
      const logs: AuditLogWithAdmin[] = rawLogs.map((log) => {
        const user = log.adminUserId ? mockDataStore.findUserById(log.adminUserId) : null;
        return {
          ...log,
          ipAddress: log.ipAddress ?? null,
          userAgent: log.userAgent ?? null,
          adminUserName: user ? user.name || user.email || null : null,
          adminUserEmail: user?.email || null,
        };
      });
      const total = mockDataStore.countAuditLogs(filter);
      return { logs, total };
    }

    const conditions: SQL[] = [];
    if (filter?.entityType) {
      conditions.push(eq(schema.auditLogs.entityType, filter.entityType as AuditLog["entityType"]));
    }
    if (filter?.action) {
      conditions.push(eq(schema.auditLogs.action, filter.action as AuditLog["action"]));
    }
    if (filter?.entityId) {
      conditions.push(eq(schema.auditLogs.entityId, filter.entityId));
    }
    if (filter?.adminUserId) {
      conditions.push(eq(schema.auditLogs.adminUserId, normalizeUserUuid(filter.adminUserId)));
    }
    if (filter?.from) {
      const fromDate = new Date(filter.from);
      if (!Number.isNaN(fromDate.getTime())) {
        conditions.push(gte(schema.auditLogs.createdAt, fromDate));
      }
    }
    if (filter?.to) {
      const toDate = new Date(filter.to);
      if (!Number.isNaN(toDate.getTime())) {
        toDate.setHours(23, 59, 59, 999);
        conditions.push(lte(schema.auditLogs.createdAt, toDate));
      }
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const countRes = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.auditLogs)
      .where(whereClause);
    const total = Number(countRes[0]?.count ?? 0);

    const rows = await db
      .select({
        auditLog: schema.auditLogs,
        adminUserName: schema.users.name,
        adminUserEmail: schema.users.email,
      })
      .from(schema.auditLogs)
      .leftJoin(schema.users, eq(schema.auditLogs.adminUserId, schema.users.id))
      .where(whereClause)
      .orderBy(desc(schema.auditLogs.createdAt))
      .limit(filter?.limit ?? 50)
      .offset(filter?.offset ?? 0);

    const logs: AuditLogWithAdmin[] = rows.map((row) => ({
      ...row.auditLog,
      adminUserName: row.adminUserName || row.adminUserEmail || null,
      adminUserEmail: row.adminUserEmail || null,
    }));
    return { logs, total };
  }
}

export const auditRepo = new AuditRepository();
