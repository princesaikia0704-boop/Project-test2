import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { txDb, schema } from "@/lib/db";
import { NewProduct, Product } from "@/lib/db/schema";
import { productRepo } from "@/repositories/product.repo";
import { auditRepo } from "@/repositories/audit.repo";
import { createProductSchema, updateProductSchema } from "@/lib/validators/product.schema";
import { safeIdentifierSchema } from "@/lib/validators/order.schema";
import { DomainError } from "@/services/order.service";
import { extractPgUniqueError } from "@/lib/auth/db-auth-utils";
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

function mapProductPgError(err: unknown): NextResponse | null {
  const code = getPgErrorCode(err);
  if (code === "22P02") {
    return createErrorResponse("ValidationError", "Invalid product or category identifier format", 400);
  }
  if (code === "22003") {
    return createErrorResponse("IntegerOverflow", "Numeric value exceeds 32-bit integer bounds", 400);
  }
  if (code === "23503") {
    return createErrorResponse("InvalidReference", "Referenced category does not exist", 400);
  }
  if (code === "23505") {
    const uniqueErr = extractPgUniqueError(err);
    const isNameCollision =
      uniqueErr.constraint === "products_name_idx" ||
      uniqueErr.detail.includes("(name)");
    return createErrorResponse(
      "DuplicateError",
      isNameCollision
        ? "A product with this name already exists"
        : "A product with this SKU already exists",
      400
    );
  }
  return null;
}

const adminProductsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  categoryId: safeIdentifierSchema.optional(),
  lowStockOnly: z.boolean().optional(),
});

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const { searchParams } = new URL(req.url);
    const parsed = adminProductsQuerySchema.safeParse({
      q: searchParams.get("q") || undefined,
      categoryId: searchParams.get("categoryId") || undefined,
      lowStockOnly: searchParams.get("lowStockOnly") === "true",
    });

    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid query parameters",
        400
      );
    }

    if (parsed.data.categoryId && !isDatabaseMocked() && !isUuid(parsed.data.categoryId)) {
      return createErrorResponse("ValidationError", "Valid category UUID is required", 400);
    }

    try {
      const { products } = await productRepo.listActive({
        search: parsed.data.q,
        categoryId: parsed.data.categoryId,
        lowStockOnly: parsed.data.lowStockOnly,
      });

      return NextResponse.json(
        {
          success: true,
          count: products.length,
          products,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      const pgErrRes = mapProductPgError(err);
      if (pgErrRes) return pgErrRes;
      throw err;
    }
  },
  { allowedRoles: ["ADMIN", "MANAGER"] }
);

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
      return createErrorResponse(
        "ValidationError",
        "Request body must be valid JSON",
        400
      );
    }

    const parsed = createProductSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid product payload",
        400
      );
    }

    const data = parsed.data;
    if (!isDatabaseMocked() && !isUuid(data.categoryId)) {
      return createErrorResponse("ValidationError", "Valid category UUID is required", 400);
    }

    let createdProduct: Product;
    try {
      createdProduct = await productRepo.create({
        name: data.name,
        description: data.description,
        sku: data.sku ? data.sku.trim() || null : null,
        priceCents: data.priceCents,
        stockQuantity: data.stockQuantity,
        lowStockThreshold: data.lowStockThreshold,
        categoryId: data.categoryId,
        imageUrl: data.imageUrl || null,
        isActive: data.isActive,
      });
    } catch (err: unknown) {
      const pgErrRes = mapProductPgError(err);
      if (pgErrRes) return pgErrRes;
      throw err;
    }

    try {
      await auditRepo.record({
        adminUserId: authUser.id,
        action: "CREATE",
        entityType: "PRODUCT",
        entityId: createdProduct.id,
        oldValue: null,
        newValue: JSON.stringify({
          name: createdProduct.name,
          priceCents: createdProduct.priceCents,
          stockQuantity: createdProduct.stockQuantity,
          categoryId: createdProduct.categoryId,
          sku: createdProduct.sku,
        }),
      });
    } catch {
      console.error("Failed to write audit log for product creation");
    }

    return NextResponse.json(
      {
        success: true,
        product: createdProduct,
      },
      { status: 201 }
    );
  },
  { allowedRoles: ["ADMIN"] }
);

export const PATCH = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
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

    const parsed = updateProductSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid product update payload",
        400
      );
    }

    const { id, stockDelta, stockQuantity, ...fields } = parsed.data;
    if (!isDatabaseMocked()) {
      if (!isUuid(id)) {
        return createErrorResponse("ValidationError", "Valid product UUID is required", 400);
      }
      if (fields.categoryId !== undefined && !isUuid(fields.categoryId)) {
        return createErrorResponse("ValidationError", "Valid category UUID is required", 400);
      }
    }

    const updateData: Partial<NewProduct> = {};
    if (fields.name !== undefined) updateData.name = fields.name;
    if (fields.description !== undefined) updateData.description = fields.description;
    if (fields.sku !== undefined) updateData.sku = fields.sku ? fields.sku.trim() || null : null;
    if (fields.priceCents !== undefined) updateData.priceCents = fields.priceCents;
    if (fields.categoryId !== undefined) updateData.categoryId = fields.categoryId;
    if (fields.lowStockThreshold !== undefined) updateData.lowStockThreshold = fields.lowStockThreshold;
    if (fields.imageUrl !== undefined) updateData.imageUrl = fields.imageUrl || null;
    if (fields.isActive !== undefined) updateData.isActive = fields.isActive;

    try {
      let existingProduct: Product | null = null;
      let updatedProduct: Product;
      let auditOldStock: number;

      if (stockDelta !== undefined) {
        if (!Number.isInteger(stockDelta) || stockDelta < -PG_MAX_INT || stockDelta > PG_MAX_INT) {
          return createErrorResponse(
            "IntegerOverflow",
            "Stock delta exceeds 32-bit integer bounds",
            400
          );
        }
        const txResult = await txDb.transaction(async (tx) => {
          let found: Product | null;
          if (isDatabaseMocked()) {
            found = await productRepo.findById(id, tx);
          } else {
            await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);
            const lockedRows = await tx
              .select()
              .from(schema.products)
              .where(eq(schema.products.id, id))
              .for("update");
            found = lockedRows[0] ?? null;
          }
          if (!found) {
            throw new DomainError("ProductNotFound", "Product not found", 404);
          }
          const nextStock = found.stockQuantity + stockDelta;
          if (nextStock > PG_MAX_INT) {
            throw new DomainError(
              "IntegerOverflow",
              "Resulting stock quantity exceeds 32-bit integer maximum",
              400
            );
          }
          if (nextStock < 0) {
            throw new DomainError(
              "NegativeStockError",
              "Stock quantity cannot be less than 0",
              400
            );
          }
          const stockUpdated = await productRepo.updateStock(id, stockDelta, tx);
          const preDeltaStock = stockUpdated.stockQuantity - stockDelta;
          const finalProduct =
            Object.keys(updateData).length > 0
              ? await productRepo.update(id, updateData, tx)
              : stockUpdated;
          return { found, finalProduct, preDeltaStock };
        });
        existingProduct = txResult.found;
        updatedProduct = txResult.finalProduct;
        auditOldStock = txResult.preDeltaStock;
      } else if (stockQuantity !== undefined) {
        const txResult = await txDb.transaction(async (tx) => {
          let found: Product | null;
          if (isDatabaseMocked()) {
            found = await productRepo.findById(id, tx);
          } else {
            await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);
            const lockedRows = await tx
              .select()
              .from(schema.products)
              .where(eq(schema.products.id, id))
              .for("update");
            found = lockedRows[0] ?? null;
          }
          if (!found) {
            throw new DomainError("ProductNotFound", "Product not found", 404);
          }
          const finalProduct = await productRepo.update(
            id,
            { ...updateData, stockQuantity },
            tx
          );
          return { found, finalProduct };
        });
        existingProduct = txResult.found;
        updatedProduct = txResult.finalProduct;
        auditOldStock = existingProduct.stockQuantity;
      } else {
        existingProduct = await productRepo.findById(id);
        if (!existingProduct) {
          return createErrorResponse("ProductNotFound", "Product not found", 404);
        }
        auditOldStock = existingProduct.stockQuantity;
        updatedProduct = await productRepo.update(id, updateData);
      }

      try {
        await auditRepo.record({
          adminUserId: authUser.id,
          action: "UPDATE",
          entityType: "PRODUCT",
          entityId: updatedProduct.id,
          oldValue: JSON.stringify({
            name: existingProduct.name,
            priceCents: existingProduct.priceCents,
            stockQuantity: auditOldStock,
            isActive: existingProduct.isActive,
          }),
          newValue: JSON.stringify({
            name: updatedProduct.name,
            priceCents: updatedProduct.priceCents,
            stockQuantity: updatedProduct.stockQuantity,
            isActive: updatedProduct.isActive,
          }),
        });
      } catch {
        console.error("Failed to write audit log for product update");
      }

      return NextResponse.json(
        {
          success: true,
          product: updatedProduct,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        return createErrorResponse(err.name, err.message, err.statusCode);
      }
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("INSUFFICIENT_STOCK")) {
        return createErrorResponse(
          "NegativeStockError",
          "Stock quantity cannot be less than 0",
          400
        );
      }
      if (message.toLowerCase().includes("not found")) {
        return createErrorResponse("ProductNotFound", "Product not found", 404);
      }
      const pgErrRes = mapProductPgError(err);
      if (pgErrRes) return pgErrRes;
      throw err;
    }
  },
  { allowedRoles: ["ADMIN"] }
);

export const DELETE = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    const { searchParams } = new URL(req.url);
    let rawId = searchParams.get("id");
    if (!rawId) {
      try {
        const body = await req.json();
        rawId = body?.id;
      } catch {
        // ignore parse error
      }
    }

    const idCheck = safeIdentifierSchema.safeParse(rawId);
    if (!idCheck.success) {
      return createErrorResponse(
        "ValidationError",
        "Valid product ID is required for deletion",
        400
      );
    }
    const id = idCheck.data;

    if (!isDatabaseMocked() && !isUuid(id)) {
      return createErrorResponse(
        "ValidationError",
        "Valid product UUID is required for deletion",
        400
      );
    }

    let existingProduct: Product | null;
    try {
      existingProduct = await productRepo.findById(id);
    } catch (err: unknown) {
      const pgErrRes = mapProductPgError(err);
      if (pgErrRes) return pgErrRes;
      throw err;
    }

    if (!existingProduct) {
      return createErrorResponse("ProductNotFound", "Product not found", 404);
    }

    try {
      await productRepo.delete(id);
    } catch (err: unknown) {
      // Handle foreign-key references cleanly instead of leaking DB error details
      const pgCode = getPgErrorCode(err);
      const message = err instanceof Error ? err.message : String(err);
      if (pgCode === "23503" || /foreign key|constraint/i.test(message)) {
        return createErrorResponse(
          "ProductInUse",
          "Cannot delete product referenced by existing orders; deactivate it instead.",
          409
        );
      }
      if (pgCode === "22P02") {
        return createErrorResponse("ValidationError", "Valid product UUID is required", 400);
      }
      throw err;
    }

    try {
      await auditRepo.record({
        adminUserId: authUser.id,
        action: "DELETE",
        entityType: "PRODUCT",
        entityId: id,
        oldValue: JSON.stringify({
          name: existingProduct.name,
          sku: existingProduct.sku,
          priceCents: existingProduct.priceCents,
          stockQuantity: existingProduct.stockQuantity,
        }),
        newValue: null,
      });
    } catch {
      console.error("Failed to write audit log for product deletion");
    }

    return NextResponse.json(
      {
        success: true,
        message: "Product deleted successfully",
      },
      { status: 200 }
    );
  },
  { allowedRoles: ["ADMIN"] }
);
