/**
 * URL, Open-Redirect, ILIKE Wildcard, and CSV Formula Sanitization Helpers.
 * Edge + Node + Browser compatible.
 */

export interface SafeUrlOptions {
  allowRelative?: boolean;
  allowDataImage?: boolean;
}

const SAFE_DATA_IMAGE_REGEX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i;

const SAFE_DATA_IMAGE_PREFIXES: Record<string, string> = {
  png: "data:image/png;base64,",
  jpeg: "data:image/jpeg;base64,",
  jpg: "data:image/jpg;base64,",
  webp: "data:image/webp;base64,",
  gif: "data:image/gif;base64,",
};

/**
 * Validates and normalizes a URL to prevent javascript:, vbscript:,
 * data:text/html, data:image/svg+xml, and protocol-relative //evil.com XSS/open redirects.
 * Reconstructs the returned URL via allowlisted prefixes / URL parsing instead of returning raw DOM input.
 * Returns null if invalid or unsafe.
 */
export function sanitizeSafeUrl(
  rawUrl: string | null | undefined,
  options: SafeUrlOptions = {}
): string | null {
  const { allowRelative = true, allowDataImage = false } = options;
  if (!rawUrl || typeof rawUrl !== "string") return null;

  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Reject control characters / whitespace injection in URL schemes
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;

  if (allowDataImage) {
    const dataMatch = SAFE_DATA_IMAGE_REGEX.exec(trimmed);
    if (dataMatch) {
      const prefix = SAFE_DATA_IMAGE_PREFIXES[dataMatch[1].toLowerCase()];
      const cleanBase64 = dataMatch[2].replace(/[^A-Za-z0-9+/=]/g, "");
      if (prefix && cleanBase64) {
        return `${prefix}${cleanBase64}`;
      }
      return null;
    }
  }

  // Allow safe same-origin relative paths (e.g. /uploads/foo.png, /logo.svg),
  // explicitly blocking protocol-relative //host and /\host.
  if (trimmed.startsWith("/")) {
    if (!allowRelative) return null;
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.includes("\\")) return null;
    try {
      const parsedRel = new URL(trimmed, "https://localhost.invalid");
      if (parsedRel.origin !== "https://localhost.invalid") return null;
      return `${parsedRel.pathname}${parsedRel.search}${parsedRel.hash}`;
    } catch {
      return null;
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Validates redirect targets so login redirects can NEVER redirect off-site
 * or execute javascript:/data: URIs.
 */
export function sanitizeRedirectPath(
  rawRedirect: string | null | undefined,
  fallback = "/"
): string {
  if (!rawRedirect || typeof rawRedirect !== "string") return fallback;
  const trimmed = rawRedirect.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return fallback;
  }
  try {
    const testUrl = new URL(trimmed, "http://localhost.internal");
    if (testUrl.origin !== "http://localhost.internal") return fallback;
    return `${testUrl.pathname}${testUrl.search}${testUrl.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Neutralizes CSV/Spreadsheet formula injection (=, +, -, @, tab, CR)
 * and safely quotes RFC 4180 cells.
 */
export function escapeCsvCell(value: unknown): string {
  let s = String(value ?? "");
  // Prefix dangerous leading characters that spreadsheets evaluate as formulas
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Escapes PostgreSQL LIKE/ILIKE pattern metacharacters (%, _, \).
 */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, "\\$&");
}
