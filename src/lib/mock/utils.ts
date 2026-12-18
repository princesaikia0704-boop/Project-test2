/**
 * Utility functions for detecting mock service modes and placeholder credentials.
 */

function isMockHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return (
    host === "example.com" ||
    host.endsWith(".example.com") ||
    host === "example.org" ||
    host.endsWith(".example.org") ||
    host === "example.net" ||
    host.endsWith(".example.net") ||
    host === "example.upstash.io" ||
    host === "mock-redis.upstash.io" ||
    host === "mock" ||
    host.endsWith(".mock") ||
    host === "mock.neon.tech" ||
    host.endsWith(".mock.neon.tech") ||
    host.endsWith(".mock-storage.local") ||
    host.startsWith("mock-") ||
    host.startsWith("ep-mock") ||
    host.includes("placeholder") ||
    host.includes("dummy")
  );
}

function tryParseUrl(raw: string): URL | null {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    return null;
  }
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function isMockKey(key: string | undefined | null): boolean {
  if (!key) return true;
  const trimmed = key.trim();
  const k = trimmed.toLowerCase();
  if (
    k === "" ||
    k === "undefined" ||
    k === "null" ||
    k.startsWith("pk_test_placeholder") ||
    k.startsWith("sk_test_placeholder")
  ) {
    return true;
  }

  const parsedUrl = tryParseUrl(trimmed);
  if (parsedUrl) {
    return (
      isMockHost(parsedUrl.hostname) ||
      parsedUrl.username.toLowerCase().startsWith("mock") ||
      parsedUrl.password.toLowerCase().includes("mock") ||
      parsedUrl.password.toLowerCase().includes("placeholder")
    );
  }

  return (
    k === "example.com" ||
    k.includes("placeholder") ||
    k.includes("mock") ||
    k.includes("dummy")
  );
}

function isMockDatabaseUrl(url: string): boolean {
  const trimmed = url.trim();
  const parsed = tryParseUrl(trimmed);
  if (!parsed) {
    return false;
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "postgres:" && protocol !== "postgresql:") {
    return false;
  }
  return (
    isMockHost(parsed.hostname) ||
    parsed.username.toLowerCase().startsWith("mock") ||
    parsed.password.toLowerCase().includes("mock")
  );
}

export function isDatabaseMocked(): boolean {
  const envDbUrl = (
    process.env.DATABASE_URL_POOLED ||
    process.env.DATABASE_URL ||
    ""
  ).trim();

  if (process.env.NODE_ENV === "production") {
    if (process.env.MOCK_DATABASE === "true" || process.env.ENABLE_MOCK_SERVICES === "true") {
      throw new Error(
        "Mock database mode is strictly prohibited in production (set MOCK_DATABASE=false and provide live DATABASE_URL)."
      );
    }

    // Allow Next.js build-time static analysis when runtime DB env is injected at deploy runtime
    if (process.env.NEXT_PHASE === "phase-production-build" && (!envDbUrl || isMockKey(envDbUrl))) {
      return false;
    }

    if (!envDbUrl || isMockKey(envDbUrl) || isMockDatabaseUrl(envDbUrl)) {
      throw new Error(
        "DATABASE_URL or DATABASE_URL_POOLED must be configured with a live PostgreSQL URL in production."
      );
    }

    return false;
  }

  // Non-production: only allow mock DB when explicitly enabled
  if (process.env.MOCK_DATABASE === "false") return false;
  if (process.env.MOCK_DATABASE === "true") return true;
  if (process.env.ENABLE_MOCK_SERVICES === "true") return true;

  return false;
}

export function isServiceMocked(
  service: "neon" | "redis" | "qstash" | "r2" | "resend"
): boolean {
  if (process.env.NODE_ENV === "production") {
    // Allow Next.js static build analysis when deploy-time service env vars are not present
    if (process.env.NEXT_PHASE === "phase-production-build") {
      return true;
    }

    if (service === "neon") {
      return isDatabaseMocked();
    }

    if (process.env.ENABLE_MOCK_SERVICES === "true") {
      throw new Error(
        "Mock service mode (ENABLE_MOCK_SERVICES=true) is strictly prohibited in production."
      );
    }

    return false;
  }

  if (process.env.ENABLE_MOCK_SERVICES === "true") return true;

  switch (service) {
    case "neon":
      return isDatabaseMocked();
    case "redis":
      return (
        isMockKey(process.env.UPSTASH_REDIS_REST_URL) ||
        isMockKey(process.env.UPSTASH_REDIS_REST_TOKEN)
      );
    case "qstash":
      return isMockKey(process.env.QSTASH_TOKEN);
    case "r2":
      return (
        isMockKey(process.env.R2_ACCESS_KEY_ID) ||
        isMockKey(process.env.R2_SECRET_ACCESS_KEY) ||
        isMockKey(process.env.R2_ACCOUNT_ID) ||
        isMockKey(process.env.R2_BUCKET_NAME)
      );
    case "resend":
      return isMockKey(process.env.RESEND_API_KEY);
    default:
      return false;
  }
}
