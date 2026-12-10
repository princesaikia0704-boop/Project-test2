import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { getRequestAuth } from "@/lib/http/api-handler";
import { ALLOWED_IMAGE_MIME_TYPES, AllowedImageMime } from "@/lib/security/upload";

const CANONICAL_FILENAME_REGEX =
  /^[0-9]+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|jpeg|webp|gif)$/i;

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ filename: string }> }
): Promise<NextResponse> {
  const authUser = await getRequestAuth(req);
  if (!authUser) {
    return NextResponse.json(
      { error: "Unauthorized", message: "Authentication required" },
      { status: 401 }
    );
  }

  const params = await context.params;
  const filename = params?.filename?.trim() || "";

  if (!CANONICAL_FILENAME_REGEX.test(filename)) {
    return NextResponse.json({ error: "NotFound", message: "Image not found" }, { status: 404 });
  }

  if (isDatabaseMocked()) {
    return NextResponse.json({ error: "NotFound", message: "Image not found" }, { status: 404 });
  }

  try {
    const rows = await db
      .select({
        mimeType: schema.uploadedImages.mimeType,
        dataBase64: schema.uploadedImages.dataBase64,
      })
      .from(schema.uploadedImages)
      .where(eq(schema.uploadedImages.filename, filename))
      .limit(1);

    const record = rows[0];
    if (!record) {
      return NextResponse.json({ error: "NotFound", message: "Image not found" }, { status: 404 });
    }

    if (!ALLOWED_IMAGE_MIME_TYPES.includes(record.mimeType as AllowedImageMime)) {
      return NextResponse.json(
        { error: "Forbidden", message: "Unsupported media type" },
        { status: 403 }
      );
    }

    const bytes = Buffer.from(record.dataBase64, "base64");
    const safeDispositionName = filename.replace(/[^a-zA-Z0-9._-]/g, "");
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": record.mimeType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `inline; filename="${safeDispositionName}"`,
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "ServiceUnavailable", message: "Unable to load image" },
      { status: 503 }
    );
  }
}
