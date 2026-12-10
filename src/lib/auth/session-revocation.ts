/**
 * Distributed Minimum Valid Session Version Store (Edge + Node Compatible).
 * Stores per-user minimum sessionVersion in Redis with TTL = SESSION_TTL_SECONDS
 * so Edge middleware can immediately reject revoked session cookies post-logout or password reset.
 */

import { redis } from "@/lib/cache/redis";
import { SESSION_TTL_SECONDS } from "@/lib/auth/session";

const SESSION_MIN_VER_PREFIX = "session_min_ver:";

export function getMinimumSessionVersionKey(userId: string): string {
  return `${SESSION_MIN_VER_PREFIX}${userId}`;
}

export async function recordMinimumSessionVersion(
  userId: string,
  minVersion: number,
  ttlSeconds = SESSION_TTL_SECONDS
): Promise<void> {
  if (!userId || !Number.isInteger(minVersion) || minVersion < 1) {
    return;
  }

  const key = getMinimumSessionVersionKey(userId);
  try {
    const existingRaw = await redis.get<number | string>(key);
    const existing = existingRaw !== null && existingRaw !== undefined ? Number(existingRaw) : 0;
    const effectiveMin = Number.isFinite(existing) ? Math.max(existing, minVersion) : minVersion;
    await redis.set(key, effectiveMin, { ex: ttlSeconds });
  } catch (err) {
    console.warn(
      "[session-revocation] Failed to record minimum sessionVersion in Redis:",
      err instanceof Error ? err.message : String(err)
    );
  }
}

export async function isSessionVersionRevoked(
  userId: string,
  tokenVersion: number | undefined
): Promise<boolean> {
  if (!userId) return true;

  try {
    const stored = await redis.get<number | string>(getMinimumSessionVersionKey(userId));
    if (stored === null || stored === undefined) {
      return false;
    }

    const minVer = Number(stored);
    if (!Number.isFinite(minVer) || minVer <= 1) {
      return false;
    }

    return typeof tokenVersion !== "number" || !Number.isFinite(tokenVersion) || tokenVersion < minVer;
  } catch (err) {
    // Degrade gracefully on transient Redis outages; API routes still check live PostgreSQL sessionVersion
    console.warn(
      "[session-revocation] Failed to check minimum sessionVersion in Redis:",
      err instanceof Error ? err.message : String(err)
    );
    return false;
  }
}
