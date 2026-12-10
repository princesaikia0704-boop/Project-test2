import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withApiReliability, createErrorResponse, getRequestAuth } from "@/lib/http/api-handler";
import { productRepo } from "@/repositories/product.repo";
import { categoryRepo } from "@/repositories/category.repo";
import type { Product } from "@/lib/db/schema";
import type { UserRole } from "@/lib/auth/session";

const productQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z
    .string()
    .trim()
    .max(120)
    .regex(/^[a-z0-9-]+$/i, "Invalid category filter")
    .optional(),
  sort: z.enum(["price-asc", "price-desc", "name-asc", "newest"]).optional(),
});

function serializeProductForRole(product: Product, role: UserRole) {
  if (role === "EMPLOYEE") {
    const {
      priceCents: _priceCents,
      lowStockThreshold: _lowStockThreshold,
      ...employeeSafe
    } = product;
    return employeeSafe;
  }
  return product;
}

export const GET = withApiReliability(
  async (req: NextRequest) => {
    const authUser = await getRequestAuth(req);
    if (!authUser) {
      return createErrorResponse("Unauthorized", "Authentication required", 401);
    }

    const { searchParams } = new URL(req.url);
    const parsed = productQuerySchema.safeParse({
      q: searchParams.get("q") || undefined,
      category: searchParams.get("category") || undefined,
      sort: searchParams.get("sort") || undefined,
    });

    if (!parsed.success) {
      return createErrorResponse(
        "ValidationError",
        parsed.error.issues[0]?.message || "Invalid catalog filter parameters",
        400
      );
    }

    const { q: query, category: categorySlug, sort } = parsed.data;
    const effectiveSort =
      authUser.role === "EMPLOYEE" && (sort === "price-asc" || sort === "price-desc")
        ? "name-asc"
        : sort;
    let targetCategoryId: string | undefined;

    if (categorySlug) {
      const categories = await categoryRepo.listCategories();
      const matchedCat = categories.find(
        (c) => c.slug.toLowerCase() === categorySlug.toLowerCase()
      );

      if (!matchedCat) {
        return NextResponse.json(
          {
            success: true,
            count: 0,
            products: [],
          },
          { status: 200 }
        );
      }

      const childCategories = categories.filter((c) => c.parentId === matchedCat.id);
      if (childCategories.length === 0) {
        targetCategoryId = matchedCat.id;
      } else {
        const allowedIds = [matchedCat.id, ...childCategories.map((c) => c.id)];
        const { products } = await productRepo.listActive({
          isActive: true,
          search: query || undefined,
          sort: effectiveSort || undefined,
        });

        const filtered = products
          .filter((p) => allowedIds.includes(p.categoryId))
          .map((p) => serializeProductForRole(p, authUser.role));

        return NextResponse.json(
          {
            success: true,
            count: filtered.length,
            products: filtered,
          },
          { status: 200 }
        );
      }
    }

    const { products } = await productRepo.listActive({
      isActive: true,
      categoryId: targetCategoryId,
      search: query || undefined,
      sort: effectiveSort || undefined,
    });

    const sanitizedProducts = products.map((p) =>
      serializeProductForRole(p, authUser.role)
    );

    return NextResponse.json(
      {
        success: true,
        count: sanitizedProducts.length,
        products: sanitizedProducts,
      },
      { status: 200 }
    );
  },
  { allowedRoles: ["EMPLOYEE", "MANAGER", "ADMIN"] }
);
