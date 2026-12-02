"use client";

import React, { useState, useEffect } from "react";
import { ProductCard } from "@/components/storefront/ProductCard";
import { BudgetMeter } from "@/components/storefront/BudgetMeter";
import { useCart } from "@/lib/cart-context";
import { useStoreConfig } from "@/hooks/useStoreConfig";
import { Product, Category } from "@/lib/db/schema";
import { formatCurrency } from "@/lib/utils";
import { Search, ArrowUpDown, PackageX, ShieldCheck, Layers } from "lucide-react";

export default function CatalogPage() {
  const { addToCart, cartTotalCents } = useCart();
  const { autoApproveLimitCents, budgets } = useStoreConfig();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [sortOrder, setSortOrder] = useState<string>("price-asc");
  const [isSeeding, setIsSeeding] = useState(false);

  const handleSeed = async () => {
    setIsSeeding(true);
    try {
      const res = await fetch("/api/admin/seed", { method: "POST" });
      if (res.ok) {
        window.location.reload();
      }
    } catch {
      // Ignored
    } finally {
      setIsSeeding(false);
    }
  };

  // 300ms Debounce Implementation (Feature F15)
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 300);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  // Fetch Categories & Products
  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      try {
        const params = new URLSearchParams();
        if (debouncedQuery) params.set("q", debouncedQuery);
        if (selectedCategory !== "all") params.set("category", selectedCategory);
        if (sortOrder) params.set("sort", sortOrder);

        const [prodRes, catRes] = await Promise.all([
          fetch(`/api/products?${params.toString()}`),
          fetch("/api/admin/categories"),
        ]);

        if (prodRes.ok) {
          const data = await prodRes.json();
          setProducts(data.products || []);
        }
        if (catRes.ok) {
          const data = await catRes.json();
          setCategories(data.categories || []);
        }
      } catch (err) {
        console.error("Failed to load catalog data", err);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [debouncedQuery, selectedCategory, sortOrder]);

  const activeBudget = budgets[0];

  return (
    <div className="space-y-6">
      {/* Live Corporate Procurement Header Strip */}
      <div className="bg-ui-card rounded-xl border border-ui-border px-4 py-3 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-ui-accent-soft text-ui-accent-soft-ink border border-ui-accent-soft-border font-semibold">
            <Layers className="w-3.5 h-3.5" />
            <span>{products.length} Active Supplies</span>
          </span>
          {typeof autoApproveLimitCents === "number" && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg ui-badge-success font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                Auto-approved under <strong>{formatCurrency(autoApproveLimitCents)}</strong>
              </span>
            </span>
          )}
        </div>
        {activeBudget && (
          <div className="text-xs text-ui-muted flex items-center gap-2">
            <span>{activeBudget.departmentName} Remaining:</span>
            <span className="font-bold text-ui-ink tabular-nums">
              {formatCurrency(activeBudget.remainingCents)}
            </span>
          </div>
        )}
      </div>

      {activeBudget && (
        <BudgetMeter
          totalCents={activeBudget.totalCents}
          remainingCents={activeBudget.remainingCents}
          cartTotalCents={cartTotalCents}
          showDetails={false}
        />
      )}

      {/* Search, Filter & Sort Controls Bar */}
      <div className="bg-ui-card p-4 rounded-xl border border-ui-border shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          {/* Debounced Search Input */}
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ui-muted" />
            <input
              type="text"
              data-testid="catalog-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search office supplies (e.g. pens, toner, desk)..."
              className="w-full pl-10 pr-4 py-2 rounded-lg border border-ui-border bg-ui-subtle text-ui-ink placeholder:text-ui-muted text-sm focus:outline-none focus:ring-2 focus:ring-ui-accent focus:bg-ui-card transition"
            />
          </div>

          {/* Sort Dropdown */}
          <div className="flex items-center gap-2 min-w-[200px]">
            <ArrowUpDown className="w-4 h-4 text-ui-muted shrink-0" />
            <select
              data-testid="catalog-sort-select"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="w-full py-2 px-3 rounded-lg border border-ui-border text-sm bg-ui-subtle text-ui-ink focus:outline-none focus:ring-2 focus:ring-ui-accent"
            >
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="name-asc">Name: A to Z</option>
              <option value="newest">Newest First</option>
            </select>
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
          <button
            type="button"
            onClick={() => setSelectedCategory("all")}
            className={`px-3 py-1.5 rounded-full font-semibold transition-colors whitespace-nowrap ${
              selectedCategory === "all"
                ? "bg-ui-accent text-ui-accent-ink shadow-sm"
                : "bg-ui-subtle border border-ui-divider text-ui-body hover:border-ui-border hover:text-ui-ink"
            }`}
          >
            All Products
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.slug)}
              className={`px-3 py-1.5 rounded-full font-semibold whitespace-nowrap transition-colors ${
                selectedCategory === cat.slug
                  ? "bg-ui-accent text-ui-accent-ink shadow-sm"
                  : "bg-ui-subtle border border-ui-divider text-ui-body hover:border-ui-border hover:text-ui-ink"
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {/* Catalog Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-80 rounded-xl bg-ui-subtle border border-ui-border animate-pulse" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="bg-ui-card rounded-xl border border-ui-border p-12 text-center text-ui-muted">
          <PackageX className="w-16 h-16 mx-auto mb-3 opacity-50" />
          <h3 className="text-base font-semibold text-ui-ink mb-1">No products found</h3>
          <p className="text-xs text-ui-muted mb-4">
            No matching supplies were found in the catalog. Adjust your filters or seed initial items.
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setSelectedCategory("all");
              }}
              className="px-4 py-2 rounded-lg bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink text-xs font-semibold transition shadow-sm"
            >
              Reset Filters
            </button>
            <button
              type="button"
              onClick={handleSeed}
              disabled={isSeeding}
              className="px-4 py-2 rounded-lg border border-ui-accent-soft-border bg-ui-accent-soft text-ui-accent-soft-ink text-xs font-semibold hover:opacity-90 transition disabled:opacity-50"
            >
              {isSeeding ? "Seeding Database..." : "Seed Sample Products"}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
          {products.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              onAddToCart={addToCart}
              autoApproveLimitCents={autoApproveLimitCents}
            />
          ))}
        </div>
      )}
    </div>
  );
}
