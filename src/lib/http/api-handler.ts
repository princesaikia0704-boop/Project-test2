/**
 * Corporate Office Store - Global API Reliability, Zero-Trust Auth & Error Wrapper
 * Provides 8000ms SLA timeout, Redis idempotency locks, replay caching,
 * verified session RBAC authorization, CSRF Origin verification,
 * structured security telemetry, and production-safe error envelopes.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  acquireIdempotencyLock,
  saveIdempotencyResponse,
  releaseIdempotencyLock,
  redis,
  getIdempotencyKey,
  IdempotencyEntry,
} from "@/lib/cache/redis";
import { resolveServerSession, AuthenticatedUser } from "@/lib/auth/server-auth";
import { verifyCsrfOrigin } from "@/lib/security/csrf";
import { applySecurityHeaders } from "@/lib/security/headers";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";

export type UserRole = "EMPLOYEE" | "MANAGER" | "ADMIN";

export interface ApiHandlerOptions {
  timeoutMs?: number; // default: 8000
  requireIdempotency?: boolean; // default: false
  allowedRoles?: UserRole[];
  skipCsrfCheck?: boolean; // only for QStash webhook endpoints verified by HMAC
}

export interface ApiErrorEnvelope {
  error: string;
  message: string;
  statusCode: number;
}

export type StaticApiRouteHandler = (
  req: NextRequest
) => Promise<NextResponse> | NextResponse;

export type DynamicApiRouteHandler<TContext> = (
  req: NextRequest,
  context: TContext
) => Promise<NextResponse> | NextResponse;

export type ApiRouteHandler<TContext = unknown> = DynamicApiRouteHandler<TContext>;

const verifiedAuthMap = new WeakMap<NextRequest, AuthenticatedUser>();
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Retrieves the cryptographically verified user attached by withApiReliability,
 * or resolves directly from the request session cookies. Never reads raw headers.
 */
export async function getRequestAuth(req: NextRequest): Promise<AuthenticatedUser | null> {
  const cached = verifiedAuthMap.get(req);
  if (cached) return cached;
  const resolved = await resolveServerSession(req);
  if (resolved) {
    verifiedAuthMap.set(req, resolved);
  }
  return resolved;
}

// Redacts database credentials, passwords, and API secrets from output envelopes (T2-F07-03)
export function sanitizeErrorMessage(msg: string): string {
  if (typeof msg !== "string") return String(msg);
  return msg
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DB_URL]")
    .replace(/SESSION_SECRET=[^\s"']+/gi, "SESSION_SECRET=[REDACTED]")
    .replace(/UPSTASH_REDIS_REST_TOKEN=[^\s"']+/gi, "UPSTASH_REDIS_REST_TOKEN=[REDACTED]")
    .replace(/QSTASH_TOKEN=[^\s"']+/gi, "QSTASH_TOKEN=[REDACTED]")
    .replace(/R2_SECRET_ACCESS_KEY=[^\s"']+/gi, "R2_SECRET_ACCESS_KEY=[REDACTED]")
    .replace(/RESEND_API_KEY=[^\s"']+/gi, "RESEND_API_KEY=[REDACTED]")
    .replace(/sk_(?:test|live)_[a-zA-Z0-9_-]+/gi, "[REDACTED_SECRET]")
    .replace(/sig(?:key)?_[a-zA-Z0-9_-]+/gi, "[REDACTED_SIGKEY]")
    .replace(/re_[a-zA-Z0-9_-]{12,}/gi, "[REDACTED_RESEND_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}

export function createErrorResponse(
  error: string,
  message: string,
  statusCode: number
): NextResponse<ApiErrorEnvelope> {
  const sanitizedMessage = sanitizeErrorMessage(message);
  const res = NextResponse.json(
    { error, message: sanitizedMessage, statusCode },
    {
      status: statusCode,
      headers: { "content-type": "application/json" },
    }
  );
  applySecurityHeaders(res.headers);
  return res;
}

async function bestEffortSaveIdempotency(
  userId: string,
  method: string,
  pathname: string,
  key: string,
  status: number,
  data: unknown
): Promise<void> {
  try {
    await saveIdempotencyResponse(userId, method, pathname, key, status, data);
  } catch (err) {
    console.warn(
      "[api-handler] Failed to persist idempotency response:",
      err instanceof Error ? err.message : String(err)
    );
  }
}

async function bestEffortReleaseIdempotency(
  userId: string,
  method: string,
  pathname: string,
  key: string
): Promise<void> {
  try {
    await releaseIdempotencyLock(userId, method, pathname, key);
  } catch (err) {
    console.warn(
      "[api-handler] Failed to release idempotency lock:",
      err instanceof Error ? err.message : String(err)
    );
  }
}

export function withApiReliability(
  handler: StaticApiRouteHandler,
  options?: ApiHandlerOptions
): (req: NextRequest) => Promise<NextResponse>;
export function withApiReliability<TContext>(
  handler: DynamicApiRouteHandler<TContext>,
  options?: ApiHandlerOptions
): (req: NextRequest, context: TContext) => Promise<NextResponse>;
export function withApiReliability<TContext = unknown>(
  handler: (req: NextRequest, context: TContext) => Promise<NextResponse> | NextResponse,
  options: ApiHandlerOptions = {}
): (req: NextRequest, context?: TContext) => Promise<NextResponse> {
  const {
    timeoutMs = 8000,
    requireIdempotency = false,
    allowedRoles,
    skipCsrfCheck = false,
  } = options;

  return async (req: NextRequest, context?: TContext): Promise<NextResponse> => {
    const clientIp = extractTrustedClientIp(req);
    const pathname = req.nextUrl?.pathname || new URL(req.url).pathname;

    // 1. CSRF Origin Verification on state-changing requests (Defense-in-Depth)
    if (!skipCsrfCheck) {
      const csrf = verifyCsrfOrigin(req);
      if (!csrf.ok) {
        logSecurityEvent({
          event: "CSRF_ORIGIN_BLOCKED",
          severity: "HIGH",
          ip: clientIp,
          path: pathname,
          method: req.method,
          reason: csrf.reason,
        });
        return createErrorResponse("Forbidden", "Origin verification failed", 403);
      }
    }

    // 2. Cryptographic Authentication & Role Verification (Zero-Trust)
    const authUser = await getRequestAuth(req);

    if (allowedRoles && allowedRoles.length > 0) {
      if (!authUser) {
        logSecurityEvent({
          event: "RBAC_ACCESS_DENIED",
          severity: "WARN",
          ip: clientIp,
          path: pathname,
          method: req.method,
          reason: "Unauthenticated request to protected endpoint",
        });
        return createErrorResponse(
          "Unauthorized",
          "Missing or invalid authentication session",
          401
        );
      }

      if (!allowedRoles.includes(authUser.role)) {
        logSecurityEvent({
          event: "RBAC_ACCESS_DENIED",
          severity: "HIGH",
          userId: authUser.id,
          role: authUser.role,
          ip: clientIp,
          path: pathname,
          method: req.method,
          reason: `Role ${authUser.role} attempted access requiring [${allowedRoles.join(", ")}]`,
        });
        return createErrorResponse(
          "Forbidden",
          "Insufficient role permissions for this resource",
          403
        );
      }
    }

    // 3. Idempotency Key Handling (F05): scoped to authenticated mutating requests with requireIdempotency
    const requestMethod = req.method.toUpperCase();
    const isMutatingMethod = MUTATING_METHODS.has(requestMethod);
    const rawIdempKey =
      req.headers.get("idempotency-key") ||
      req.headers.get("Idempotency-Key");
    const idempotencyKey = rawIdempKey ? rawIdempKey.trim().slice(0, 256) : null;

    if (requireIdempotency && isMutatingMethod) {
      if (!authUser?.id) {
        return createErrorResponse(
          "Unauthorized",
          "Authentication required for idempotent requests",
          401
        );
      }
      if (!idempotencyKey) {
        return createErrorResponse(
          "MissingIdempotencyKey",
          "Header Idempotency-Key is required for checkout",
          400
        );
      }
    }

    const useIdempotency = Boolean(
      requireIdempotency && isMutatingMethod && authUser?.id && idempotencyKey
    );
    const idempotentUserId = authUser?.id ?? null;
    let lockAcquired = false;

    if (useIdempotency && idempotentUserId && idempotencyKey) {
      try {
        const lock = await acquireIdempotencyLock(
          idempotentUserId,
          requestMethod,
          pathname,
          idempotencyKey
        );

        if (!lock.acquired) {
          const cacheKey = getIdempotencyKey(
            idempotentUserId,
            requestMethod,
            pathname,
            idempotencyKey
          );
          const existing = lock.existing ?? (await redis.get<IdempotencyEntry>(cacheKey));
          if (!existing || existing.state === "IN_PROGRESS") {
            return createErrorResponse(
              "IdempotencyConflict",
              "Order submission currently in-flight",
              409
            );
          }
          const replayRes = NextResponse.json(existing.data, {
            status: existing.status,
            headers: {
              "content-type": "application/json",
              "x-cache": "IDEMPOTENT_HIT",
            },
          });
          applySecurityHeaders(replayRes.headers);
          return replayRes;
        }

        lockAcquired = lock.acquired;
      } catch (redisErr) {
        console.warn(
          "[api-handler] Redis idempotency lock check failed; degrading gracefully:",
          redisErr instanceof Error ? redisErr.message : String(redisErr)
        );
        lockAcquired = false;
      }
    }

    // 4. Timeout Controller (8000ms SLA - T1-F07-03, T2-F07-01)
    const controller = new AbortController();
    let hasTimedOut = false;

    // Prevent clients in production from triggering artificial 504 DoS via x-timeout-ms
    const clientTimeoutHeader = req.headers.get("x-timeout-ms");
    const parsedClientTimeout = clientTimeoutHeader ? Number(clientTimeoutHeader) : NaN;
    const effectiveTimeoutMs =
      process.env.NODE_ENV !== "production" &&
      Number.isFinite(parsedClientTimeout) &&
      parsedClientTimeout >= 100
        ? Math.min(parsedClientTimeout, timeoutMs)
        : timeoutMs;

    let timeoutTimer: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<NextResponse>((_, reject) => {
      timeoutTimer = setTimeout(() => {
        hasTimedOut = true;
        controller.abort();
        reject(new Error("REQUEST_TIMEOUT"));
      }, effectiveTimeoutMs);
    });

    let executionPromise: Promise<NextResponse> | undefined;

    try {
      executionPromise = (async () => {
        return await handler(req, context as TContext);
      })();

      const response = await Promise.race([executionPromise, timeoutPromise]);
      if (timeoutTimer) clearTimeout(timeoutTimer);

      if (useIdempotency && idempotentUserId && idempotencyKey && lockAcquired) {
        if (response.status >= 200 && response.status < 300) {
          try {
            const clone = response.clone();
            const responseData = await clone.json();
            await bestEffortSaveIdempotency(
              idempotentUserId,
              requestMethod,
              pathname,
              idempotencyKey,
              response.status,
              responseData
            );
          } catch (cloneErr) {
            console.warn(
              "[api-handler] Failed to cache 2xx idempotency response:",
              cloneErr instanceof Error ? cloneErr.message : String(cloneErr)
            );
            await bestEffortReleaseIdempotency(
              idempotentUserId,
              requestMethod,
              pathname,
              idempotencyKey
            );
          }
        } else {
          await bestEffortReleaseIdempotency(
            idempotentUserId,
            requestMethod,
            pathname,
            idempotencyKey
          );
        }
      }

      applySecurityHeaders(response.headers);
      return response;
    } catch (thrown: unknown) {
      if (timeoutTimer) clearTimeout(timeoutTimer);

      const errObj =
        typeof thrown === "object" && thrown !== null
          ? (thrown as {
              message?: unknown;
              statusCode?: unknown;
              status?: unknown;
              name?: unknown;
            })
          : null;
      const thrownMsg = typeof errObj?.message === "string" ? errObj.message : undefined;
      const thrownName = typeof errObj?.name === "string" ? errObj.name : undefined;

      const isTimeout =
        hasTimedOut || thrownMsg === "REQUEST_TIMEOUT" || thrownName === "TimeoutError";

      if (isTimeout) {
        // Keep IN_PROGRESS lock while late DB transaction may still commit.
        // Settle Redis idempotency and prevent UnhandledPromiseRejection via .then/.catch.
        if (executionPromise) {
          executionPromise
            .then(async (lateResponse) => {
              if (!useIdempotency || !idempotentUserId || !idempotencyKey || !lockAcquired) return;
              if (lateResponse.status >= 200 && lateResponse.status < 300) {
                try {
                  const clone = lateResponse.clone();
                  const lateData = await clone.json();
                  await bestEffortSaveIdempotency(
                    idempotentUserId,
                    requestMethod,
                    pathname,
                    idempotencyKey,
                    lateResponse.status,
                    lateData
                  );
                } catch (cloneErr) {
                  console.warn(
                    "[api-handler] Failed to parse late 2xx response after timeout:",
                    cloneErr instanceof Error ? cloneErr.message : String(cloneErr)
                  );
                  await bestEffortReleaseIdempotency(
                    idempotentUserId,
                    requestMethod,
                    pathname,
                    idempotencyKey
                  );
                }
              } else {
                await bestEffortReleaseIdempotency(
                  idempotentUserId,
                  requestMethod,
                  pathname,
                  idempotencyKey
                );
              }
            })
            .catch(async (lateErr) => {
              console.warn(
                "[api-handler] Late handler rejection after timeout:",
                lateErr instanceof Error ? lateErr.message : String(lateErr)
              );
              if (useIdempotency && idempotentUserId && idempotencyKey && lockAcquired) {
                await bestEffortReleaseIdempotency(
                  idempotentUserId,
                  requestMethod,
                  pathname,
                  idempotencyKey
                );
              }
            });
        }

        return createErrorResponse(
          "TimeoutError",
          `Request execution exceeded ${effectiveTimeoutMs}ms SLA limit`,
          504
        );
      }

      if (useIdempotency && idempotentUserId && idempotencyKey && lockAcquired) {
        await bestEffortReleaseIdempotency(
          idempotentUserId,
          requestMethod,
          pathname,
          idempotencyKey
        );
      }

      const rawErrorMsg =
        typeof thrown === "string"
          ? thrown
          : thrownMsg || "Internal server error occurred";

      const statusCode =
        typeof errObj?.statusCode === "number"
          ? errObj.statusCode
          : typeof errObj?.status === "number"
          ? errObj.status
          : 500;

      const errorType =
        thrownName && thrownName !== "Error"
          ? thrownName
          : "InternalServerError";

      if (statusCode >= 500) {
        logSecurityEvent({
          event: "UNHANDLED_SERVER_ERROR",
          severity: "HIGH",
          userId: authUser?.id ?? null,
          role: authUser?.role ?? null,
          ip: clientIp,
          path: pathname,
          method: req.method,
          reason: rawErrorMsg,
        });
      }

      // Never expose raw DB/internal error strings to clients in production on 500s
      const clientErrorMsg =
        statusCode >= 500 && process.env.NODE_ENV === "production"
          ? "An unexpected internal server error occurred"
          : rawErrorMsg;

      return createErrorResponse(errorType, clientErrorMsg, statusCode);
    }
  };
}
