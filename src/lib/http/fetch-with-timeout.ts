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

function isAllowlistedOutboundHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();

  const r2Public = process.env.R2_PUBLIC_URL?.trim();
  if (r2Public) {
    try {
      if (new URL(r2Public).hostname.toLowerCase() === lower) {
        return true;
      }
    } catch {
      // ignore malformed env URL
    }
  }

  const r2Account = process.env.R2_ACCOUNT_ID?.trim().toLowerCase();
  if (r2Account && !r2Account.includes("mock") && lower === `${r2Account}.r2.cloudflarestorage.com`) {
    return true;
  }

  if (/^[a-z0-9-]+\.r2\.cloudflarestorage\.com$/i.test(lower)) {
    return true;
  }
  if (/^pub-[a-z0-9]+\.r2\.dev$/i.test(lower)) {
    return true;
  }

  return false;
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

  if (!isAllowlistedOutboundHost(parsed.hostname)) {
    throw new Error("Outbound fetch hostname is not in the allowlist");
  }

  // Reconstruct URL from validated origin/pathname/search to break taint propagation
  const safeUrl = new URL(`${parsed.pathname}${parsed.search}`, parsed.origin);
  return safeUrl.toString();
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
