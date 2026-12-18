/**
 * Corporate Office Store - Resilient Outbound Fetch with AbortController Timeout
 * Ensures external network calls respect the 8000ms SLA ceiling and SSRF allowlists.
 */

export interface FetchWithTimeoutOptions extends RequestInit {
  timeoutMs?: number;
}

export class TimeoutError extends Error {
  constructor(message = "Request execution exceeded SLA timeout") {
    super(message);
    this.name = "TimeoutError";
  }
}

function isDisallowedIpOrInternalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !lower ||
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".local")
  ) {
    return true;
  }

  // Block IPv4 literals (loopback, link-local/metadata, RFC1918, reserved) and IPv6 literals
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower) || /^\d+$/.test(lower) || /^0x[0-9a-f]+$/i.test(lower)) {
    return true;
  }
  if (lower.includes(":")) {
    return true;
  }

  return false;
}

function getTrustedOutboundOrigins(): string[] {
  const origins: string[] = [];

  const r2Public = process.env.R2_PUBLIC_URL?.trim();
  if (r2Public) {
    try {
      const parsedPublic = new URL(r2Public);
      if (parsedPublic.protocol === "https:" && !isDisallowedIpOrInternalHost(parsedPublic.hostname)) {
        origins.push(parsedPublic.origin);
      }
    } catch {
      // ignore malformed env URL
    }
  }

  const r2Account = process.env.R2_ACCOUNT_ID?.trim().toLowerCase();
  if (r2Account && !r2Account.includes("mock") && /^[a-z0-9-]+$/.test(r2Account)) {
    origins.push(`https://${r2Account}.r2.cloudflarestorage.com`);
  }

  return origins;
}

function resolveTrustedOutboundOrigin(hostname: string): string | null {
  const lower = hostname.toLowerCase();
  const trustedOrigins = getTrustedOutboundOrigins();
  for (const origin of trustedOrigins) {
    if (new URL(origin).hostname.toLowerCase() === lower) {
      return origin;
    }
  }
  return null;
}

function validateAndNormalizeFetchUrl(input: RequestInfo | URL): string {
  const rawUrl =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid outbound fetch URL format");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only HTTPS outbound fetch URLs are permitted");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Credentials in outbound fetch URLs are prohibited");
  }

  if (parsed.port && parsed.port !== "443") {
    throw new Error("Non-HTTPS ports are prohibited in outbound fetch URLs");
  }

  if (isDisallowedIpOrInternalHost(parsed.hostname)) {
    throw new Error("Internal or direct-IP hosts are prohibited in outbound fetch URLs");
  }

  // Resolve origin strictly from untainted environment allowlist (never reuse parsed.origin)
  const trustedOrigin = resolveTrustedOutboundOrigin(parsed.hostname);
  if (!trustedOrigin) {
    throw new Error("Outbound fetch hostname is not in the configured allowlist");
  }

  // Validate and re-encode path segments to reject traversal and sanitize partial-SSRF taint
  const rawSegments = parsed.pathname.split("/").filter((seg) => seg.length > 0);
  const encodedSegments: string[] = [];
  for (const seg of rawSegments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      throw new Error("Malformed path encoding in outbound fetch URL");
    }
    if (
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      /[\u0000-\u001F\u007F]/.test(decoded)
    ) {
      throw new Error("Invalid path segment in outbound fetch URL");
    }
    encodedSegments.push(encodeURIComponent(decoded));
  }
  const safePath = encodedSegments.length > 0 ? `/${encodedSegments.join("/")}` : "/";

  // Re-encode query parameters cleanly without preserving raw untrusted search string
  const encodedParams: string[] = [];
  for (const [k, v] of parsed.searchParams.entries()) {
    if (/[\u0000-\u001F\u007F]/.test(k) || /[\u0000-\u001F\u007F]/.test(v)) {
      throw new Error("Control characters prohibited in outbound query parameters");
    }
    encodedParams.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  }
  const safeSearch = encodedParams.length > 0 ? `?${encodedParams.join("&")}` : "";

  return `${trustedOrigin}${safePath}${safeSearch}`;
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  options: FetchWithTimeoutOptions = {}
): Promise<Response> {
  const safeUrl = validateAndNormalizeFetchUrl(input);
  const { timeoutMs = 8000, signal: callerSignal, ...init } = options;

  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new TimeoutError(`Request execution exceeded ${timeoutMs}ms SLA limit`));
  }, timeoutMs);

  // Link caller signal if provided
  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      throw callerSignal.reason;
    }
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  try {
    const response = await fetch(safeUrl, {
      ...init,
      redirect: init.redirect === "manual" ? "manual" : "error",
      signal: controller.signal,
    });
    return response;
  } catch (error: unknown) {
    const errName = error instanceof Error ? error.name : "";
    if (timedOut || errName === "TimeoutError" || errName === "AbortError") {
      if (timedOut) {
        throw new TimeoutError(`Request execution exceeded ${timeoutMs}ms SLA limit`);
      }
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}
