/**
 * Corporate Office Store - Database Singleton & Pooling Layer
 * Dual driver setup:
 * 1. db: Neon HTTP client for fast stateless queries (fetchConnectionCache always true by default).
 * 2. txDb: Neon WebSocket Pooler for multi-statement ACID transactions.
 * Fast Refresh safety enabled via globalThis singleton caching.
 * Transparent fallback to in-memory MockDataStore when live database is unconfigured.
 */

import { neon, neonConfig, Pool } from "@neondatabase/serverless";
import { drizzle as drizzleHttp, NeonHttpDatabase } from "drizzle-orm/neon-http";
import { drizzle as drizzleServerless, NeonDatabase } from "drizzle-orm/neon-serverless";
import ws from "ws";
import * as schema from "./schema";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { getMockDrizzleClient, mockDataStore, MockDrizzleClient } from "@/lib/mock/mock-store";

// Always prefer ws in Node.js server environments to avoid Node 22 native WebSocket mismatches in Neon Pool
if (typeof process !== "undefined" && Boolean(process.versions?.node)) {
  neonConfig.webSocketConstructor = ws;
} else if (typeof WebSocket !== "undefined") {
  neonConfig.webSocketConstructor = WebSocket;
}

// Global type declarations for Next.js Fast Refresh singleton preservation
declare global {
  // eslint-disable-next-line no-var
  var _neonPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var _drizzleHttpDb: NeonHttpDatabase<typeof schema> | MockDrizzleClient | undefined;
  // eslint-disable-next-line no-var
  var _drizzleTxDb: NeonDatabase<typeof schema> | MockDrizzleClient | undefined;
}

function enforceTlsDatabaseUrl(rawUrl: string): { url: string; isLocalhost: boolean } {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  const isLocalhost = host === "localhost" || host === "127.0.0.1" || host === "::1";

  if (!isLocalhost) {
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    if (sslMode === "disable" || sslMode === "allow" || sslMode === "prefer") {
      throw new Error("Insecure PostgreSQL sslmode is prohibited for remote connections");
    }
    if (!sslMode) {
      parsed.searchParams.set("sslmode", "require");
    }
  }
  return { url: parsed.toString(), isLocalhost };
}

function initializeDatabase() {
  // 1. Zero-Crash Mock Fallback
  if (isDatabaseMocked()) {
    if (!globalThis._drizzleHttpDb || !globalThis._drizzleTxDb) {
      const mockClient = getMockDrizzleClient();
      globalThis._drizzleHttpDb = mockClient;
      globalThis._drizzleTxDb = mockClient;
    }
    return {
      db: globalThis._drizzleHttpDb as NeonHttpDatabase<typeof schema>,
      txDb: globalThis._drizzleTxDb as NeonDatabase<typeof schema>,
      pool: null,
    };
  }

  // 2. Production / Live Neon PostgreSQL Setup with SSL/TLS Enforcement
  const rawConnectionString = (
    process.env.DATABASE_URL_POOLED ||
    process.env.DATABASE_URL ||
    ""
  )
    .trim()
    .replace(/^["']|["']$/g, "");

  if (!rawConnectionString) {
    // Allow Next.js build-time module evaluation and Vitest spyOn() setup before test hooks run,
    // while throwing clear errors if queried without a valid connection string.
    const throwUnconfigured = (): never => {
      throw new Error("DATABASE_URL is not configured for live PostgreSQL mode");
    };
    const unconfiguredTarget = {
      transaction: <TResult>(cb: (tx: MockDrizzleClient) => Promise<TResult>) =>
        isDatabaseMocked()
          ? getMockDrizzleClient().transaction(cb)
          : throwUnconfigured(),
      select: () =>
        isDatabaseMocked()
          ? getMockDrizzleClient().select()
          : throwUnconfigured(),
      insert: (table: unknown) =>
        isDatabaseMocked()
          ? getMockDrizzleClient().insert(table)
          : throwUnconfigured(),
      update: (table: unknown) =>
        isDatabaseMocked()
          ? getMockDrizzleClient().update(table)
          : throwUnconfigured(),
      delete: (table: unknown) =>
        isDatabaseMocked()
          ? getMockDrizzleClient().delete(table)
          : throwUnconfigured(),
      execute: () =>
        isDatabaseMocked()
          ? getMockDrizzleClient().execute()
          : throwUnconfigured(),
    };
    const unconfiguredProxy = new Proxy(unconfiguredTarget, {
      get(target, prop, receiver) {
        if (prop === "then" || typeof prop === "symbol" || prop in target) {
          return Reflect.get(target, prop, receiver);
        }
        if (prop === "query" && isDatabaseMocked()) {
          return getMockDrizzleClient().query;
        }
        return throwUnconfigured;
      },
    });
    return {
      db: unconfiguredProxy as unknown as NeonHttpDatabase<typeof schema>,
      txDb: unconfiguredProxy as unknown as NeonDatabase<typeof schema>,
      pool: null,
    };
  }

  const { url: connectionString, isLocalhost } = enforceTlsDatabaseUrl(rawConnectionString);

  // HTTP Driver: Ultra-fast read queries & edge operations
  if (!globalThis._drizzleHttpDb) {
    const sql = neon(connectionString);
    globalThis._drizzleHttpDb = drizzleHttp(sql, { schema });
  }

  // WebSocket Pooler Driver: Multi-statement interactive ACID transactions
  if (!globalThis._drizzleTxDb) {
    let pool = globalThis._neonPool;
    if (!pool) {
      pool = new Pool({
        connectionString,
        max: process.env.NODE_ENV === "production" ? 10 : 5,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 30000,
        ...(isLocalhost ? {} : { ssl: { rejectUnauthorized: true } }),
      });
      pool.on("error", (err) => {
        console.error("Neon pool error:", err);
      });
      globalThis._neonPool = pool;
    }
    globalThis._drizzleTxDb = drizzleServerless(pool, { schema });
  }

  return {
    db: globalThis._drizzleHttpDb as NeonHttpDatabase<typeof schema>,
    txDb: globalThis._drizzleTxDb as NeonDatabase<typeof schema>,
    pool: globalThis._neonPool,
  };
}

const instances = initializeDatabase();

export type DbTransaction = Parameters<
  Parameters<NeonDatabase<typeof schema>["transaction"]>[0]
>[0];

export const db = instances.db;
export const txDb = instances.txDb;
export const pool = instances.pool;
export { schema, mockDataStore };
