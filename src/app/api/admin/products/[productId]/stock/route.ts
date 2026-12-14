import { NextRequest, NextResponse } from "next/server";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { adjustProductStock } from "@/services/inventory.service";
import { DomainError } from "@/services/order.service";
import { stockAdjustSchema } from "@/lib/validators/product.schema";
import { safeIdentifierSchema } from "@/lib/validators/order.schema";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { isUuid } from "@/lib/utils";

const PG_MAX_INT = 2_147_483_647;

function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  if (typeof e.code === "string") return e.code;
  if (e.cause && typeof e.cause.code === "string") return e.cause.code;
  return undefined;
}

export const POST = withApiReliability(
  async (
    req: NextRequest,
    context: { params: Promise<{ productId: string }> }
  ) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    const params = context?.params ? await context.params : null;
    const productIdCheck = safeIdentifierSchema.safeParse(params?.productId);
    if (!productIdCheck.success) {
      return createErrorResponse("InvalidProductId", "Valid product ID is required", 400);
    }
    const productId = productIdCheck.data;

    if (!isDatabaseMocked() && !isUuid(productId)) {
      return createErrorResponse("InvalidProductId", "Valid product UUID is required", 400);
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return createErrorResponse(
        "ValidationError",
        "Request body must be valid JSON",
        400
      );
    }

    const parsed = stockAdjustSchema.safeParse(rawBody);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || "Invalid stock adjustment payload";
      const code = msg.toLowerCase().includes("reason")
        ? "MissingReason"
        : msg.toLowerCase().includes("less than 0")
        ? "NegativeStockError"
        : "ValidationError";
      return createErrorResponse(code, msg, 400);
    }

    if (
      (typeof parsed.data.newQuantity === "number" &&
        (!Number.isInteger(parsed.data.newQuantity) ||
          parsed.data.newQuantity < 0 ||
          parsed.data.newQuantity > PG_MAX_INT)) ||
      (typeof parsed.data.delta === "number" &&
        (!Number.isInteger(parsed.data.delta) ||
          parsed.data.delta < -PG_MAX_INT ||
          parsed.data.delta > PG_MAX_INT))
    ) {
      return createErrorResponse(
        "IntegerOverflow",
        "Stock quantity or delta exceeds 32-bit integer bounds",
        400
      );
    }

    try {
      const result = await adjustProductStock({
        productId,
        newQuantity: parsed.data.newQuantity,
        delta: parsed.data.delta,
        reason: parsed.data.reason,
        adminUserId: authUser.id,
      });

      return NextResponse.json(
        {
          success: true,
          productId: result.productId,
          oldStock: result.oldStock,
          newStock: result.newStock,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        return createErrorResponse(err.name, err.message, err.statusCode);
      }
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("INSUFFICIENT_STOCK")) {
        return createErrorResponse("NegativeStockError", "Stock quantity cannot be less than 0", 400);
      }
      const pgCode = getPgErrorCode(err);
      if (pgCode === "22P02") {
        return createErrorResponse("InvalidProductId", "Valid product UUID is required", 400);
      }
      if (pgCode === "22003") {
        return createErrorResponse(
          "IntegerOverflow",
          "Stock adjustment value exceeds 32-bit integer range",
          400
        );
      }
      if (pgCode === "23503") {
        return createErrorResponse("InvalidReference", "Referenced entity does not exist", 400);
      }
      if (pgCode === "23505") {
        return createErrorResponse("DuplicateError", "Duplicate constraint violation", 400);
      }
      throw err;
    }
  },
  { allowedRoles: ["ADMIN"] }
);
