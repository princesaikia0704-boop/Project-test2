/**
 * POST /api/admin/upload
 * Hardened image upload endpoint:
 * - Strict ADMIN RBAC via withApiReliability
 * - Rejects SVG / HTML / JS / executables (prevents same-origin Stored XSS)
 * - Enforces extension allowlist, MIME allowlist, AND magic-byte signature verification
 * - Caps file size (4 MB to stay safely under Vercel's 4.5 MB serverless limit)
 * - Uses Cloudflare R2 when configured, local disk in dev/mock mode, or PostgreSQL on read-only serverless hosts
 */

import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { validateImageUpload, resolveContainedPath } from "@/lib/security/upload";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";
import { isDatabaseMocked, isServiceMocked } from "@/lib/mock/utils";
import { uploadObjectToR2 } from "@/services/storage.service";
import { db, schema } from "@/lib/db";
import { isUuid } from "@/lib/utils";
import { classifyAuthDbError } from "@/lib/auth/db-auth-utils";

const MAX_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB (fits under Vercel 4.5 MB request body limit)
const MAX_MULTIPART_CONTENT_LENGTH = Math.floor(4.5 * 1024 * 1024);

export const POST = withApiReliability(
  async (req: NextRequest): Promise<NextResponse> => {
    const authUser = await getRequestAuth(req);
    const clientIp = extractTrustedClientIp(req);

    const contentLengthHeader = req.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_CONTENT_LENGTH) {
        return createErrorResponse("PayloadTooLarge", "Upload exceeds maximum allowed size (4 MB)", 413);
      }
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return createErrorResponse(
        "ValidationError",
        "Request body must be valid multipart/form-data",
        400
      );
    }
    const fileEntry = formData.get("file");

    if (!fileEntry || !(fileEntry instanceof File)) {
      return createErrorResponse("ValidationError", "No valid file provided", 400);
    }

    if (fileEntry.size <= 0) {
      return createErrorResponse("ValidationError", "Uploaded file cannot be empty", 400);
    }

    if (fileEntry.size > MAX_SIZE_BYTES) {
      return createErrorResponse(
        "PayloadTooLarge",
        `File too large (${(fileEntry.size / 1024 / 1024).toFixed(1)} MB). Max: 4 MB`,
        413
      );
    }

    const buffer = Buffer.from(await fileEntry.arrayBuffer());
    if (buffer.length > MAX_SIZE_BYTES) {
      return createErrorResponse("PayloadTooLarge", "File exceeds maximum 4 MB limit", 413);
    }

    const validated = validateImageUpload(fileEntry.name, fileEntry.type, buffer);
    if (!validated.ok) {
      logSecurityEvent({
        event: "UPLOAD_REJECTED",
        severity: "WARN",
        userId: authUser?.id ?? null,
        role: authUser?.role ?? null,
        ip: clientIp,
        path: "/api/admin/upload",
        method: "POST",
        reason: validated.reason,
        metadata: { declaredMime: fileEntry.type, size: fileEntry.size },
      });
      return createErrorResponse("DisallowedFileType", validated.reason, 400);
    }

    const { canonicalFilename, mimeType } = validated.data;

    // 1. Prefer Cloudflare R2 object storage when fully configured with a public URL
    if (!isServiceMocked("r2") && process.env.R2_PUBLIC_URL?.trim()) {
      const { url } = await uploadObjectToR2({
        key: `uploads/${canonicalFilename}`,
        body: buffer,
        contentType: mimeType,
      });
      return NextResponse.json({ url }, { status: 200 });
    }

    // 2. Local development or mock DB mode: attempt local public/uploads disk storage first
    if (isDatabaseMocked() || process.env.NODE_ENV !== "production") {
      try {
        const uploadDir = path.join(process.cwd(), "public", "uploads");
        await mkdir(uploadDir, { recursive: true });
        const targetPath = resolveContainedPath(uploadDir, canonicalFilename);
        await writeFile(targetPath, buffer);
        return NextResponse.json({ url: `/uploads/${canonicalFilename}` }, { status: 200 });
      } catch (fsErr: unknown) {
        if (isDatabaseMocked()) {
          const fsCode =
            typeof fsErr === "object" && fsErr !== null && "code" in fsErr
              ? (fsErr as { code?: unknown }).code
              : undefined;
          return createErrorResponse(
            "StorageUnavailable",
            fsCode === "EROFS"
              ? "Local upload directory is read-only in mock mode."
              : "Failed to save image locally.",
            500
          );
        }
        // In live DB mode, fall through to PostgreSQL storage if local disk is read-only
      }
    }

    // 3. Serverless production fallback: persist validated image in PostgreSQL and serve via /api/uploads/
    try {
      await db.insert(schema.uploadedImages).values({
        filename: canonicalFilename,
        mimeType,
        sizeBytes: buffer.length,
        dataBase64: buffer.toString("base64"),
        uploadedByUserId: authUser?.id && isUuid(authUser.id) ? authUser.id : null,
      });

      return NextResponse.json(
        { url: `/api/uploads/${canonicalFilename}` },
        { status: 200 }
      );
    } catch (err) {
      const classified = classifyAuthDbError(err, {
        path: "/api/admin/upload",
        method: "POST",
        ip: clientIp,
        userId: authUser?.id ?? null,
      });
      if (classified) {
        return createErrorResponse(classified.error, classified.message, classified.statusCode);
      }
      throw err;
    }
  },
  { allowedRoles: ["ADMIN"] }
);
