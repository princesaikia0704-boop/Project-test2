/**
 * Corporate Office Store - Product Repository
 * Supports dual-mode execution (Live Neon PostgreSQL with row-level locks vs in-memory MockDataStore).
 */

import { asc, desc, eq, and, ilike, or, inArray, sql, SQL } from "drizzle-orm";
import { db, schema, mockDataStore, DbTransaction } from "@/lib/db";
import { Product, NewProduct } from "@/lib/db/schema";
import { ProductSeed } from "@/lib/mock/seed-data";
import { isDatabaseMocked } from "@/lib/mock/utils";
import { escapeLikePattern } from "@/lib/security/url";

export interface ListProductsOptions {
  categoryId?: string;
  search?: string;
  isActive?: boolean;
  lowStockOnly?: boolean;
  limit?: number;
  offset?: number;
  sort?: "price-asc" | "price-desc" | "name-asc" | "newest";
}

export interface IProductRepository {
  findById(id: string, tx?: DbTransaction): Promise<Product | null>;
  listActive(options?: ListProductsOptions): Promise<{ products: Product[]; total: number }>;
  updateStock(productId: string, delta: number, tx?: DbTransaction): Promise<Product>;
  setAbsoluteStock(productId: string, newStock: number, tx?: DbTransaction): Promise<Product>;
  search(query: string, options?: { limit?: number; offset?: number }): Promise<Product[]>;
  filterByCategory(categoryId: string, options?: { limit?: number; offset?: number }): Promise<Product[]>;
  batchFindByIds(productIds: string[], sortAscending?: boolean, tx?: DbTransaction): Promise<Product[]>;
  findLowStockProducts(): Promise<Product[]>;
  create(product: Omit<NewProduct, "id" | "createdAt" | "updatedAt">, tx?: DbTransaction): Promise<Product>;
  update(id: string, data: Partial<NewProduct>, tx?: DbTransaction): Promise<Product>;
  delete(id: string, tx?: DbTransaction): Promise<boolean>;
}

export class ProductRepository implements IProductRepository {
  async findById(id: string, tx?: DbTransaction): Promise<Product | null> {
    if (isDatabaseMocked()) {
      return mockDataStore.getProductById(id);
    }

    const rows = tx
      ? await tx
          .select()
          .from(schema.products)
          .where(eq(schema.products.id, id))
          .limit(1)
      : await db
          .select()
          .from(schema.products)
          .where(eq(schema.products.id, id))
          .limit(1);

    return rows[0] ?? null;
  }

  async listActive(options?: ListProductsOptions): Promise<{ products: Product[]; total: number }> {
    if (isDatabaseMocked()) {
      const result = mockDataStore.getProducts(options);
      return {
        products: result.products,
        total: result.total,
      };
    }

    const conditions: SQL[] = [];
    if (options?.isActive !== undefined) {
      conditions.push(eq(schema.products.isActive, options.isActive));
    }
    if (options?.categoryId) {
      conditions.push(eq(schema.products.categoryId, options.categoryId));
    }
    if (options?.search) {
      const q = `%${escapeLikePattern(options.search)}%`;
      const searchCond = or(
        ilike(schema.products.name, q),
        ilike(schema.products.description, q),
        ilike(schema.products.sku, q)
      );
      if (searchCond) {
        conditions.push(searchCond);
      }
    }
    if (options?.lowStockOnly) {
      conditions.push(sql`${schema.products.stockQuantity} <= ${schema.products.lowStockThreshold}`);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    let orderByClause: SQL = asc(schema.products.name);
    if (options?.sort === "price-asc") orderByClause = asc(schema.products.priceCents);
    else if (options?.sort === "price-desc") orderByClause = desc(schema.products.priceCents);
    else if (options?.sort === "newest") orderByClause = desc(schema.products.createdAt);

    const query = db.select().from(schema.products);
    if (whereClause) query.where(whereClause);
    query.orderBy(orderByClause);

    query.limit(Math.min(Math.max(1, options?.limit ?? 100), 500));
    if (options?.offset) query.offset(Math.max(0, options.offset));

    const products = await query;

    const countQuery = db.select({ count: sql<number>`count(*)` }).from(schema.products);
    if (whereClause) countQuery.where(whereClause);
    const countResult = await countQuery;
    const total = Number(countResult[0]?.count || products.length);

    return { products, total };
  }

  async updateStock(productId: string, delta: number, tx?: DbTransaction): Promise<Product> {
    if (isDatabaseMocked()) {
      return mockDataStore.updateStock(productId, delta);
    }

    const stockUpdate = {
      stockQuantity: sql`${schema.products.stockQuantity} + ${delta}`,
      updatedAt: new Date(),
    };
    const stockCondition = and(
      eq(schema.products.id, productId),
      sql`${schema.products.stockQuantity} + ${delta} >= 0`
    );
    const rows = tx
      ? await tx.update(schema.products).set(stockUpdate).where(stockCondition).returning()
      : await db.update(schema.products).set(stockUpdate).where(stockCondition).returning();

    if (!rows || rows.length === 0) {
      throw new Error(`INSUFFICIENT_STOCK: Could not adjust product ${productId} by delta ${delta}`);
    }

    return rows[0];
  }

  async setAbsoluteStock(productId: string, newStock: number, tx?: DbTransaction): Promise<Product> {
    if (isDatabaseMocked()) {
      const p = mockDataStore.getProductById(productId);
      if (!p) throw new Error(`Product not found: ${productId}`);
      return mockDataStore.updateProduct(productId, { stockQuantity: newStock });
    }

    const setValues = {
      stockQuantity: newStock,
      updatedAt: new Date(),
    };
    const rows = tx
      ? await tx
          .update(schema.products)
          .set(setValues)
          .where(eq(schema.products.id, productId))
          .returning()
      : await db
          .update(schema.products)
          .set(setValues)
          .where(eq(schema.products.id, productId))
          .returning();

    if (!rows || rows.length === 0) {
      throw new Error(`Product not found: ${productId}`);
    }

    return rows[0];
  }

  async search(query: string, options?: { limit?: number; offset?: number }): Promise<Product[]> {
    if (isDatabaseMocked()) {
      const result = mockDataStore.getProducts({ search: query, limit: options?.limit, offset: options?.offset });
      return result.products;
    }

    if (!query || query.trim() === "") {
      const allActive = await this.listActive({ limit: options?.limit, offset: options?.offset });
      return allActive.products;
    }

    const q = `%${escapeLikePattern(query.trim())}%`;
    const rows = await db
      .select()
      .from(schema.products)
      .where(
        and(
          eq(schema.products.isActive, true),
          or(
            ilike(schema.products.name, q),
            ilike(schema.products.description, q),
            ilike(schema.products.sku, q)
          )
        )
      )
      .limit(options?.limit ?? 50)
      .offset(options?.offset ?? 0);

    return rows;
  }

  async filterByCategory(categoryId: string, options?: { limit?: number; offset?: number }): Promise<Product[]> {
    const result = await this.listActive({
      categoryId,
      isActive: true,
      limit: options?.limit,
      offset: options?.offset,
    });
    return result.products;
  }

  async batchFindByIds(productIds: string[], sortAscending = true, tx?: DbTransaction): Promise<Product[]> {
    if (productIds.length === 0) return [];

    // Deduplicate and sort IDs deterministically to prevent PostgreSQL deadlocks
    const uniqueIds = Array.from(new Set(productIds));
    if (sortAscending) {
      uniqueIds.sort((a, b) => a.localeCompare(b));
    }

    if (isDatabaseMocked()) {
      const products: Product[] = [];
      for (const id of uniqueIds) {
        const p = mockDataStore.getProductById(id);
        if (p) products.push(p);
      }
      return products;
    }

    if (tx) {
      // Enforce transaction timeouts before row lock acquisition
      await tx.execute(sql`SET LOCAL lock_timeout = '2s';`);
      await tx.execute(sql`SET LOCAL statement_timeout = '5s';`);
      return await tx
        .select()
        .from(schema.products)
        .where(inArray(schema.products.id, uniqueIds))
        .orderBy(asc(schema.products.id))
        .for("update");
    }

    return await db
      .select()
      .from(schema.products)
      .where(inArray(schema.products.id, uniqueIds))
      .orderBy(asc(schema.products.id));
  }

  async findLowStockProducts(): Promise<Product[]> {
    const result = await this.listActive({ lowStockOnly: true, isActive: true });
    return result.products;
  }

  async create(product: Omit<NewProduct, "id" | "createdAt" | "updatedAt">, tx?: DbTransaction): Promise<Product> {
    if (isDatabaseMocked()) {
      return mockDataStore.createProduct({
        name: product.name,
        description: product.description ?? "",
        sku: product.sku ?? "",
        priceCents: product.priceCents,
        stockQuantity: product.stockQuantity ?? 0,
        lowStockThreshold: product.lowStockThreshold ?? 5,
        categoryId: product.categoryId,
        imageUrl: product.imageUrl ?? null,
        isActive: product.isActive ?? true,
      });
    }

    const rows = tx
      ? await tx.insert(schema.products).values(product).returning()
      : await db.insert(schema.products).values(product).returning();
    return rows[0];
  }

  async update(id: string, data: Partial<NewProduct>, tx?: DbTransaction): Promise<Product> {
    if (isDatabaseMocked()) {
      const mockPatch: Partial<ProductSeed> = {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description ?? "" } : {}),
        ...(data.sku !== undefined ? { sku: data.sku ?? "" } : {}),
        ...(data.priceCents !== undefined ? { priceCents: data.priceCents } : {}),
        ...(data.stockQuantity !== undefined ? { stockQuantity: data.stockQuantity } : {}),
        ...(data.lowStockThreshold !== undefined ? { lowStockThreshold: data.lowStockThreshold } : {}),
        ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
        ...(data.imageUrl !== undefined ? { imageUrl: data.imageUrl } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      };
      return mockDataStore.updateProduct(id, mockPatch);
    }

    const setValues = { ...data, updatedAt: new Date() };
    const rows = tx
      ? await tx
          .update(schema.products)
          .set(setValues)
          .where(eq(schema.products.id, id))
          .returning()
      : await db
          .update(schema.products)
          .set(setValues)
          .where(eq(schema.products.id, id))
          .returning();

    if (!rows || rows.length === 0) {
      throw new Error(`Product not found: ${id}`);
    }

    return rows[0];
  }

  async delete(id: string, tx?: DbTransaction): Promise<boolean> {
    if (isDatabaseMocked()) {
      return mockDataStore.deleteProduct(id);
    }

    const rows = tx
      ? await tx
          .delete(schema.products)
          .where(eq(schema.products.id, id))
          .returning()
      : await db
          .delete(schema.products)
          .where(eq(schema.products.id, id))
          .returning();

    return rows.length > 0;
  }
}

export const productRepo = new ProductRepository();
