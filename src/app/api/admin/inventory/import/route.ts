import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { qstash } from "@/lib/queue/qstash";
import { isServiceMocked } from "@/lib/mock/utils";
import { generatePresignedDownloadUrl } from "@/services/storage.service";
import { validateExternalStorageUrl } from "@/lib/security/ssrf";
import { DomainError } from "@/services/order.service";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";
import { POST as runCsvImportWorker } from "@/app/api/workers/csv-import/route";

const importRequestSchema = z.object({
  fileUrl: z
    .string({ required_error: "fileUrl is required" })
    .trim()
    .min(1, "fileUrl is required")
    .max(2048, "fileUrl is too long"),
});

function resolvePublicAppOrigin(): string | null {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const vercelUrl = process.env.VERCEL_URL?.trim();
  const raw =
    configured ||
    (vercelProd ? `https://${vercelProd.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}` : "") ||
    (vercelUrl ? `https://${vercelUrl.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}` : "");

  if (!raw) return null;

  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
      return null;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export const POST = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return createErrorResponse("ValidationError", "Request body must be valid JSON", 400);
    }

    const parsed = importRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid CSV import request payload",
        400
      );
    }

    const rawFileRef = parsed.data.fileUrl;
    let resolvedWorkerFileUrl: string;

    if (rawFileRef.startsWith("uploads/")) {
      if (
        rawFileRef.includes("..") ||
        rawFileRef.includes("\\") ||
        rawFileRef.includes("\0") ||
        rawFileRef.includes("?") ||
        rawFileRef.includes("#") ||
        !rawFileRef.toLowerCase().endsWith(".csv")
      ) {
        return createErrorResponse(
          "ValidationError",
          "Invalid uploaded CSV storage key",
          400
        );
      }

      try {
        resolvedWorkerFileUrl = await generatePresignedDownloadUrl(rawFileRef);
      } catch (err: unknown) {
        if (err instanceof DomainError) {
          return createErrorResponse(err.name, err.message, err.statusCode);
        }
        throw err;
      }
    } else {
      try {
        const validatedUrl = await validateExternalStorageUrl(rawFileRef);
        resolvedWorkerFileUrl = validatedUrl.toString();
      } catch (err: unknown) {
        logSecurityEvent({
          event: "SSRF_BLOCKED",
          severity: "CRITICAL",
          userId: authUser.id,
          role: authUser.role,
          ip: extractTrustedClientIp(req),
          path: "/api/admin/inventory/import",
          method: "POST",
          reason: err instanceof Error ? err.message : "Blocked CSV storage URL",
        });
        return createErrorResponse(
          "InvalidStorageUrl",
          "Provided fileUrl must be a permitted R2 storage key or URL",
          400
        );
      }
    }

    const workerPayload = {
      fileUrl: resolvedWorkerFileUrl,
      uploadedBy: authUser.id,
    };

    if (isServiceMocked("qstash")) {
      if (process.env.NODE_ENV === "production") {
        return createErrorResponse(
          "QueueUnavailable",
          "QStash background queue must be configured in production",
          503
        );
      }

      const fallbackOrigin = new URL(req.url).origin;
      const workerReq = new NextRequest(`${fallbackOrigin}/api/workers/csv-import`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "upstash-signature": "mock_valid_signature",
        },
        body: JSON.stringify(workerPayload),
      });

      return await runCsvImportWorker(workerReq);
    }

    const publicOrigin = resolvePublicAppOrigin();
    if (!publicOrigin) {
      return createErrorResponse(
        "ConfigurationError",
        "Public HTTPS application URL must be configured to dispatch QStash CSV import jobs",
        500
      );
    }

    const queued = await qstash.publishJSON({
      url: `${publicOrigin}/api/workers/csv-import`,
      body: workerPayload,
    });

    return NextResponse.json(
      {
        success: true,
        status: "queued",
        messageId: queued.messageId,
      },
      { status: 202 }
    );
  },
  { allowedRoles: ["ADMIN"] }
);
