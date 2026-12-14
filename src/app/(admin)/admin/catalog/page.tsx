"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { formatCurrency } from "@/lib/utils";
import { sanitizeSafeUrl } from "@/lib/security/url";
import { useImageUpload } from "@/hooks/useImageUpload";
import { SafeImage } from "@/components/ui/SafeImage";
import { CsvUploader } from "@/components/admin/CsvUploader";
import { Product, Category } from "@/lib/db/schema";
import {
  Search,
  Plus,
  Pencil,
  ToggleLeft,
  ToggleRight,
  Package as PackageIcon,
  Layers,
  X,
  Loader2,
  PackageX,
  ArrowUpDown,
  Save,
  Trash2,
  AlertTriangle,
  UploadCloud,
} from "lucide-react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
type Tab = "products" | "categories";

interface ProductFormData {
  name: string;
  description: string;
  sku: string;
  priceCents: number;
  categoryId: string;
  stockQuantity: number;
  lowStockThreshold: number;
  imageUrl: string;
  isActive: boolean;
}

interface CategoryFormData {
  name: string;
  slug: string;
  isActive: boolean;
}

interface StockAdjustment {
  mode: "absolute" | "delta";
  reason: string;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function CatalogPage() {
  const [activeTab, setActiveTab] = useState<Tab>("products");

  // Products state
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(true);
  const [isLoadingCategories, setIsLoadingCategories] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filterCategory, setFilterCategory] = useState("all");

  // Modals
  const [showProductModal, setShowProductModal] = useState(false);
  const [showStockModal, setShowStockModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [stockProduct, setStockProduct] = useState<Product | null>(null);
  const [productToDelete, setProductToDelete] = useState<Product | null>(null);

  // Forms
  const defaultProductForm: ProductFormData = {
    name: "",
    description: "",
    sku: "",
    priceCents: 0,
    categoryId: "",
    stockQuantity: 0,
    lowStockThreshold: 5,
    imageUrl: "",
    isActive: true,
  };
  const [productForm, setProductForm] = useState<ProductFormData>(defaultProductForm);
  const [priceRupeesInput, setPriceRupeesInput] = useState<string>("");
  const [stockQuantityInput, setStockQuantityInput] = useState<string>("0");
  const [lowStockThresholdInput, setLowStockThresholdInput] = useState<string>("5");

  const defaultCategoryForm: CategoryFormData = { name: "", slug: "", isActive: true };
  const [categoryForm, setCategoryForm] = useState<CategoryFormData>(defaultCategoryForm);

  const defaultStockAdj: StockAdjustment = { mode: "absolute", reason: "" };
  const [stockAdj, setStockAdj] = useState<StockAdjustment>(defaultStockAdj);
  const [stockInputText, setStockInputText] = useState<string>("0");

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Image upload state
  const {
    isUploading,
    uploadError,
    uploadImage,
    clearError: clearUploadError,
  } = useImageUpload();
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ---------------------------------------------------------------------------
  // 300ms debounce
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // ---------------------------------------------------------------------------
  // Data fetching
  // ---------------------------------------------------------------------------
  const fetchProducts = useCallback(async () => {
    setIsLoadingProducts(true);
    try {
      const params = new URLSearchParams();
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (filterCategory !== "all") params.set("categoryId", filterCategory);
      const res = await fetch(`/api/admin/products?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setProducts(data.products || []);
      }
    } catch (err) {
      console.error("Failed to load products", err);
    } finally {
      setIsLoadingProducts(false);
    }
  }, [debouncedQuery, filterCategory]);

  const fetchCategories = useCallback(async () => {
    setIsLoadingCategories(true);
    try {
      const res = await fetch("/api/admin/categories");
      if (res.ok) {
        const data = await res.json();
        setCategories(data.categories || []);
      }
    } catch (err) {
      console.error("Failed to load categories", err);
    } finally {
      setIsLoadingCategories(false);
    }
  }, []);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  useEffect(() => {
    fetchCategories();
  }, [fetchCategories]);

  // Clear feedback after 4s
  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(t);
  }, [feedback]);

  // ---------------------------------------------------------------------------
  // Product handlers
  // ---------------------------------------------------------------------------
  const closeProductModal = () => {
    setShowProductModal(false);
    setModalError(null);
  };

  const openAddProduct = () => {
    setEditingProduct(null);
    setProductForm({
      ...defaultProductForm,
      categoryId: categories[0]?.id || "",
    });
    setPriceRupeesInput("");
    setStockQuantityInput("0");
    setLowStockThresholdInput("5");
    setModalError(null);
    clearUploadError();
    setShowProductModal(true);
  };

  const openEditProduct = (product: Product) => {
    const wholeRupees = Math.max(0, Math.round(product.priceCents / 100));
    const threshold = product.lowStockThreshold ?? 5;
    setEditingProduct(product);
    setProductForm({
      name: product.name,
      description: product.description || "",
      sku: product.sku || "",
      priceCents: wholeRupees * 100,
      categoryId: product.categoryId,
      stockQuantity: product.stockQuantity,
      lowStockThreshold: threshold,
      imageUrl: product.imageUrl || "",
      isActive: product.isActive,
    });
    setPriceRupeesInput(String(wholeRupees));
    setStockQuantityInput(String(product.stockQuantity));
    setLowStockThresholdInput(String(threshold));
    setModalError(null);
    clearUploadError();
    setShowProductModal(true);
  };

  const handleProductSubmit = async () => {
    setModalError(null);
    if (!productForm.name.trim()) {
      setModalError("Product name is required.");
      return;
    }
    if (!productForm.categoryId.trim()) {
      setModalError("Please select a category.");
      return;
    }

    const trimmedPrice = priceRupeesInput.trim();
    if (!/^\d+$/.test(trimmedPrice)) {
      setModalError("Price must be a valid non-negative whole rupee amount (no decimals).");
      return;
    }
    const priceRupees = parseInt(trimmedPrice, 10);
    if (!Number.isSafeInteger(priceRupees) || priceRupees < 0) {
      setModalError("Price must be a valid non-negative whole number.");
      return;
    }

    const trimmedStock = stockQuantityInput.trim();
    if (!/^\d+$/.test(trimmedStock)) {
      setModalError("Stock quantity must be a valid non-negative whole number.");
      return;
    }
    const parsedStock = parseInt(trimmedStock, 10);

    const trimmedThreshold = lowStockThresholdInput.trim();
    if (!/^\d+$/.test(trimmedThreshold)) {
      setModalError("Low stock threshold must be a valid non-negative whole number.");
      return;
    }
    const parsedThreshold = parseInt(trimmedThreshold, 10);

    setIsSubmitting(true);
    try {
      const normalizedSku = productForm.sku.trim() || null;
      const baseFields = {
        name: productForm.name.trim(),
        description: productForm.description.trim(),
        sku: normalizedSku,
        priceCents: Math.round(priceRupees) * 100,
        categoryId: productForm.categoryId,
        lowStockThreshold: parsedThreshold,
        imageUrl: productForm.imageUrl.trim() || null,
        isActive: productForm.isActive,
      };

      let res: Response;
      if (editingProduct) {
        const patchBody: Record<string, unknown> = {
          id: editingProduct.id,
          ...baseFields,
        };
        if (parsedStock !== editingProduct.stockQuantity) {
          patchBody.stockDelta = parsedStock - editingProduct.stockQuantity;
        }
        res = await fetch("/api/admin/products", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patchBody),
        });
      } else {
        res = await fetch("/api/admin/products", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...baseFields,
            stockQuantity: parsedStock,
          }),
        });
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || err.error || "Failed to save product");
      }

      setFeedback({ type: "success", message: editingProduct ? "Product updated!" : "Product created!" });
      setModalError(null);
      setShowProductModal(false);
      fetchProducts();
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : "Failed to save product");
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleProductActive = async (product: Product) => {
    try {
      const res = await fetch("/api/admin/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: product.id, isActive: !product.isActive }),
      });
      if (!res.ok) throw new Error("Failed to toggle product");
      // Optimistic update
      setProducts((prev) =>
        prev.map((p) => (p.id === product.id ? { ...p, isActive: !p.isActive } : p))
      );
      setFeedback({
        type: "success",
        message: `${product.name} ${product.isActive ? "deactivated" : "activated"}`,
      });
    } catch (err: unknown) {
      setFeedback({ type: "error", message: err instanceof Error ? err.message : "Failed to toggle product" });
    }
  };

  const handleDeleteProduct = async () => {
    if (!productToDelete) return;
    setModalError(null);
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/admin/products?id=${productToDelete.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || err.error || "Failed to delete product");
      }
      setFeedback({
        type: "success",
        message: `Product "${productToDelete.name}" was permanently deleted.`,
      });
      setProducts((prev) => prev.filter((p) => p.id !== productToDelete.id));
      setModalError(null);
      setProductToDelete(null);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : "Failed to delete product");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Stock adjustment
  const closeStockModal = () => {
    setShowStockModal(false);
    setModalError(null);
  };

  const openStockModal = (product: Product) => {
    setStockProduct(product);
    setStockAdj({ mode: "absolute", reason: "" });
    setStockInputText(String(product.stockQuantity));
    setModalError(null);
    setShowStockModal(true);
  };

  const handleStockSubmit = async () => {
    if (!stockProduct) return;
    setModalError(null);

    if (!stockAdj.reason.trim()) {
      setModalError("Adjustment reason is required.");
      return;
    }

    const trimmedVal = stockInputText.trim();
    if (!/^[+-]?\d+$/.test(trimmedVal)) {
      setModalError(
        stockAdj.mode === "delta"
          ? "Please enter a valid non-zero integer delta (e.g. 5 or -5)."
          : "Please enter a valid non-negative whole number."
      );
      return;
    }

    const parsedValue = parseInt(trimmedVal, 10);
    if (!Number.isSafeInteger(parsedValue)) {
      setModalError("Stock value is out of valid integer range.");
      return;
    }

    if (stockAdj.mode === "delta" && parsedValue === 0) {
      setModalError("Delta must be a non-zero integer (e.g. 5 or -5).");
      return;
    }

    if (stockAdj.mode === "absolute" && parsedValue < 0) {
      setModalError("New quantity must be a non-negative integer.");
      return;
    }

    setIsSubmitting(true);
    try {
      const body: Record<string, unknown> = { reason: stockAdj.reason.trim() };
      if (stockAdj.mode === "absolute") {
        body.newQuantity = parsedValue;
      } else {
        body.delta = parsedValue;
      }

      const res = await fetch(`/api/admin/products/${stockProduct.id}/stock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || err.error || "Failed to adjust stock");
      }

      const result = await res.json();
      setFeedback({
        type: "success",
        message: `Stock updated: ${result.oldStock} → ${result.newStock}`,
      });
      setModalError(null);
      setShowStockModal(false);
      fetchProducts();
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : "Failed to adjust stock");
    } finally {
      setIsSubmitting(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Category handlers
  // ---------------------------------------------------------------------------
  const closeCategoryModal = () => {
    setShowCategoryModal(false);
    setModalError(null);
  };

  const openAddCategory = () => {
    setEditingCategory(null);
    setCategoryForm(defaultCategoryForm);
    setModalError(null);
    setShowCategoryModal(true);
  };

  const openEditCategory = (category: Category) => {
    setEditingCategory(category);
    setCategoryForm({ name: category.name, slug: category.slug, isActive: category.isActive });
    setModalError(null);
    setShowCategoryModal(true);
  };

  const handleCategorySubmit = async () => {
    setModalError(null);
    if (!categoryForm.name.trim() || !categoryForm.slug.trim()) {
      setModalError("Category name and slug are required.");
      return;
    }
    setIsSubmitting(true);
    try {
      const body = {
        name: categoryForm.name.trim(),
        slug: categoryForm.slug.trim(),
        isActive: categoryForm.isActive,
      };

      let res: Response;
      if (editingCategory) {
        res = await fetch("/api/admin/categories", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: editingCategory.id, ...body }),
        });
      } else {
        res = await fetch("/api/admin/categories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || err.error || "Failed to save category");
      }

      setFeedback({ type: "success", message: editingCategory ? "Category updated!" : "Category created!" });
      setModalError(null);
      setShowCategoryModal(false);
      fetchCategories();
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : "Failed to save category");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Auto-slug generator
  const autoSlug = (name: string) => {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  };

  // Image upload handler (shared validation & upload hook)
  const handleImageUpload = async (file: File) => {
    const safeUrl = await uploadImage(file);
    if (safeUrl) {
      setProductForm((prev) => ({ ...prev, imageUrl: safeUrl }));
    }
  };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const getCategoryName = (categoryId: string) => {
    return categories.find((c) => c.id === categoryId)?.name || "—";
  };

  const getProductCountForCategory = (categoryId: string) => {
    return products.filter((p) => p.categoryId === categoryId).length;
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border-b border-ui-border pb-4">
        <h1 className="text-xl sm:text-2xl font-black text-ui-ink">Catalog Management</h1>
        <p className="text-xs text-ui-muted mt-0.5">
          Manage products, categories, pricing and stock levels.
        </p>
      </div>

      {/* Feedback Toast */}
      {feedback && (
        <div
          data-testid="catalog-feedback"
          className={`p-3 rounded-lg text-xs font-medium border break-words ${
            feedback.type === "success"
              ? "ui-badge-success"
              : "ui-badge-danger"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Tab Switcher */}
      <div className="flex items-center gap-1 bg-ui-subtle rounded-lg p-1 w-full sm:w-fit border border-ui-border">
        <button
          type="button"
          data-testid="tab-products"
          onClick={() => setActiveTab("products")}
          className={`flex flex-1 sm:flex-initial items-center justify-center gap-2 px-4 py-2 rounded-md text-xs font-semibold transition ${
            activeTab === "products"
              ? "bg-ui-card text-ui-ink shadow-sm border border-ui-border"
              : "text-ui-muted hover:text-ui-ink"
          }`}
        >
          <PackageIcon className="w-4 h-4 shrink-0" />
          Products
        </button>
        <button
          type="button"
          data-testid="tab-categories"
          onClick={() => setActiveTab("categories")}
          className={`flex flex-1 sm:flex-initial items-center justify-center gap-2 px-4 py-2 rounded-md text-xs font-semibold transition ${
            activeTab === "categories"
              ? "bg-ui-card text-ui-ink shadow-sm border border-ui-border"
              : "text-ui-muted hover:text-ui-ink"
          }`}
        >
          <Layers className="w-4 h-4 shrink-0" />
          Categories
        </button>
      </div>

      {/* ======== PRODUCTS TAB ======== */}
      {activeTab === "products" && (
        <div className="space-y-4">
          {/* Toolbar: Search + Filter + Add */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ui-muted" />
              <input
                type="text"
                data-testid="product-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search products..."
                className="w-full pl-10 pr-4 py-2 rounded-lg border border-ui-border bg-ui-card text-ui-ink text-sm focus:outline-none focus:ring-2 focus:ring-ui-accent/35 focus:border-ui-accent transition"
              />
            </div>
            <select
              data-testid="product-category-filter"
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="w-full sm:w-auto sm:min-w-[180px] py-2 px-3 rounded-lg border border-ui-border text-sm bg-ui-card text-ui-ink focus:outline-none focus:ring-2 focus:ring-ui-accent/35 focus:border-ui-accent"
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="add-product-btn"
              onClick={openAddProduct}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-4 py-2 rounded-lg bg-ui-accent text-ui-accent-ink text-xs font-semibold hover:bg-ui-accent-hover transition shrink-0 shadow-sm"
            >
              <Plus className="w-4 h-4" />
              Add Product
            </button>
          </div>

          {/* Products Table */}
          {isLoadingProducts ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-16 rounded-lg bg-ui-subtle animate-pulse" />
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="bg-ui-card rounded-xl border border-ui-border p-8 sm:p-12 text-center text-ui-muted">
              <PackageX className="w-16 h-16 mx-auto mb-3 text-ui-muted/60" />
              <h3 className="text-base font-semibold text-ui-ink mb-1">No products found</h3>
              <p className="text-xs text-ui-muted">
                {debouncedQuery || filterCategory !== "all"
                  ? "Try adjusting your search or filters."
                  : "Add your first product to get started."}
              </p>
            </div>
          ) : (
            <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm overflow-hidden">
              <div className="md:overflow-x-auto">
                <table className="w-full text-sm block md:table" data-testid="products-table">
                  <thead className="hidden md:table-header-group">
                    <tr className="bg-ui-subtle border-b border-ui-border text-left">
                      <th className="px-4 py-3 text-xs font-semibold text-ui-body">Product</th>
                      <th className="px-4 py-3 text-xs font-semibold text-ui-body">Category</th>
                      <th className="px-4 py-3 text-xs font-semibold text-ui-body">Price</th>
                      <th className="px-4 py-3 text-xs font-semibold text-ui-body">Stock</th>
                      <th className="px-4 py-3 text-xs font-semibold text-ui-body">Status</th>
                      <th className="px-4 py-3 text-xs font-semibold text-ui-body text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="block md:table-row-group divide-y divide-ui-divider">
                    {products.map((product) => (
                      <tr
                        key={product.id}
                        data-testid={`product-row-${product.id}`}
                        className="block md:table-row p-3.5 md:p-0 space-y-2 md:space-y-0 hover:bg-ui-subtle/70 transition"
                      >
                        <td className="block md:table-cell py-1 md:py-3 px-0 md:px-4">
                          <div className="flex items-center gap-3 min-w-0">
                            {(() => {
                              const thumbUrl = sanitizeSafeUrl(product.imageUrl, { allowDataImage: true });
                              return thumbUrl ? (
                                <SafeImage
                                  src={thumbUrl}
                                  alt={product.name}
                                  width={40}
                                  height={40}
                                  className="w-10 h-10 rounded-lg object-cover bg-ui-image border border-ui-divider shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-lg bg-ui-image border border-ui-divider flex items-center justify-center text-ui-muted shrink-0">
                                  <PackageIcon className="w-4 h-4" />
                                </div>
                              );
                            })()}
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold text-ui-ink block truncate max-w-full md:max-w-[200px]">
                                {product.name}
                              </span>
                              {product.sku && (
                                <span className="text-[10px] text-ui-muted font-mono block truncate">
                                  SKU: {product.sku}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="flex items-center justify-between gap-3 py-1 md:py-3 px-0 md:px-4 md:table-cell text-xs text-ui-body">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Category</span>
                          <span className="min-w-0 text-right md:text-left break-words">
                            {getCategoryName(product.categoryId)}
                          </span>
                        </td>
                        <td className="flex items-center justify-between gap-3 py-1 md:py-3 px-0 md:px-4 md:table-cell font-semibold text-ui-ink tabular-nums">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Price</span>
                          <span>{formatCurrency(product.priceCents)}</span>
                        </td>
                        <td className="flex items-center justify-between gap-3 py-1 md:py-3 px-0 md:px-4 md:table-cell">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Stock</span>
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${
                              product.stockQuantity <= (product.lowStockThreshold ?? 5)
                                ? "text-red-600 dark:text-red-400"
                                : "text-ui-body"
                            }`}
                          >
                            {product.stockQuantity <= (product.lowStockThreshold ?? 5) && (
                              <AlertTriangle className="w-3 h-3" />
                            )}
                            {product.stockQuantity}
                          </span>
                        </td>
                        <td className="flex items-center justify-between gap-3 py-1 md:py-3 px-0 md:px-4 md:table-cell">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Status</span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              product.isActive
                                ? "ui-badge-success"
                                : "ui-badge-neutral"
                            }`}
                          >
                            {product.isActive ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="flex items-center justify-between gap-3 pt-2 pb-1 md:py-3 px-0 md:px-4 border-t border-ui-divider/60 md:border-t-0 md:table-cell md:text-right">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Actions</span>
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              data-testid={`edit-product-${product.id}`}
                              onClick={() => openEditProduct(product)}
                              title="Edit Product"
                              className="p-1.5 rounded-lg hover:bg-ui-subtle text-ui-muted hover:text-ui-ink transition"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid={`toggle-product-${product.id}`}
                              onClick={() => toggleProductActive(product)}
                              title={product.isActive ? "Deactivate" : "Activate"}
                              className="p-1.5 rounded-lg hover:bg-ui-subtle text-ui-muted hover:text-ui-ink transition"
                            >
                              {product.isActive ? (
                                <ToggleRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <ToggleLeft className="w-4 h-4 text-ui-muted" />
                              )}
                            </button>
                            <button
                              type="button"
                              data-testid={`stock-adjust-${product.id}`}
                              onClick={() => openStockModal(product)}
                              title="Adjust Stock"
                              className="p-1.5 rounded-lg hover:bg-ui-subtle text-ui-muted hover:text-ui-ink transition"
                            >
                              <ArrowUpDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid={`delete-product-${product.id}`}
                              onClick={() => {
                                setModalError(null);
                                setProductToDelete(product);
                              }}
                              title="Delete Product"
                              className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-ui-muted hover:text-rose-600 dark:hover:text-rose-400 transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Bulk CSV Inventory Import */}
          <div className="bg-ui-card rounded-xl border border-ui-border p-4 sm:p-5 shadow-sm space-y-3">
            <div>
              <h2 className="text-sm font-bold text-ui-ink">Bulk CSV Catalog Import</h2>
              <p className="text-xs text-ui-muted mt-0.5 break-words">
                Upload a CSV file with columns: <code className="font-mono break-words">name, description, price, stock_quantity, category_slug, image_url</code> (whole number INR prices, no decimals).
              </p>
            </div>
            <CsvUploader
              enabled
              onUploadComplete={() => {
                void fetchProducts();
              }}
            />
          </div>
        </div>
      )}

      {/* ======== CATEGORIES TAB ======== */}
      {activeTab === "categories" && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="add-category-btn"
              onClick={openAddCategory}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-4 py-2 rounded-lg bg-ui-accent text-ui-accent-ink text-xs font-semibold hover:bg-ui-accent-hover transition shadow-sm"
            >
              <Plus className="w-4 h-4" />
              Add Category
            </button>
          </div>

          {isLoadingCategories ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-14 rounded-lg bg-ui-subtle animate-pulse" />
              ))}
            </div>
          ) : categories.length === 0 ? (
            <div className="bg-ui-card rounded-xl border border-ui-border p-8 sm:p-12 text-center text-ui-muted">
              <Layers className="w-16 h-16 mx-auto mb-3 text-ui-muted/60" />
              <h3 className="text-base font-semibold text-ui-ink mb-1">No categories</h3>
              <p className="text-xs text-ui-muted">Create your first category to organize products.</p>
            </div>
          ) : (
            <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm overflow-hidden">
              <div className="md:overflow-x-auto">
                <table className="w-full text-sm block md:table" data-testid="categories-table">
                  <thead className="hidden md:table-header-group">
                    <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left">
                      <th className="px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300">Name</th>
                      <th className="px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300">Slug</th>
                      <th className="px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300">Products</th>
                      <th className="px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300">Status</th>
                      <th className="px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300 text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="block md:table-row-group divide-y divide-ui-divider">
                    {categories.map((cat) => (
                      <tr
                        key={cat.id}
                        data-testid={`category-row-${cat.id}`}
                        className="block md:table-row p-3.5 md:p-0 space-y-2 md:space-y-0 hover:bg-ui-subtle/70 transition"
                      >
                        <td className="flex items-center justify-between gap-3 py-1 md:py-3 px-0 md:px-4 md:table-cell font-semibold text-ui-ink">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Name</span>
                          <span className="min-w-0 break-words text-right md:text-left">{cat.name}</span>
                        </td>
                        <td className="flex items-center justify-between gap-3 py-1 md:py-3 px-0 md:px-4 md:table-cell text-xs text-ui-muted font-mono">
                          <span className="md:hidden text-[11px] font-sans font-semibold text-ui-muted shrink-0">Slug</span>
                          <span className="min-w-0 break-all text-right md:text-left">{cat.slug}</span>
                        </td>
                        <td className="flex items-center justify-between gap-3 py-1 md:py-3 px-0 md:px-4 md:table-cell text-xs text-ui-body">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Products</span>
                          <span>{getProductCountForCategory(cat.id)}</span>
                        </td>
                        <td className="flex items-center justify-between gap-3 py-1 md:py-3 px-0 md:px-4 md:table-cell">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Status</span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              cat.isActive
                                ? "ui-badge-success"
                                : "ui-badge-neutral"
                            }`}
                          >
                            {cat.isActive ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="flex items-center justify-between gap-3 pt-2 pb-1 md:py-3 px-0 md:px-4 border-t border-ui-divider/60 md:border-t-0 md:table-cell md:text-right">
                          <span className="md:hidden text-[11px] font-semibold text-ui-muted shrink-0">Actions</span>
                          <button
                            type="button"
                            data-testid={`edit-category-${cat.id}`}
                            onClick={() => openEditCategory(cat)}
                            title="Edit Category"
                            className="p-1.5 rounded-lg hover:bg-ui-subtle text-ui-muted hover:text-ui-ink transition"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ======== PRODUCT MODAL ======== */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[1px] p-4">
          <div
            data-testid="product-modal"
            className="bg-ui-card border border-ui-border rounded-xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-ui-border">
              <h2 className="text-lg font-bold text-ui-ink">
                {editingProduct ? "Edit Product" : "Add New Product"}
              </h2>
              <button
                type="button"
                onClick={closeProductModal}
                className="p-1 rounded-lg hover:bg-ui-subtle text-ui-muted hover:text-ui-ink transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-4">
              {modalError && (
                <div
                  data-testid="modal-error"
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-lg border ui-badge-danger text-xs font-medium"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 break-words">{modalError}</span>
                </div>
              )}
              {/* Name */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Product Name *
                </label>
                <input
                  type="text"
                  data-testid="product-name-input"
                  value={productForm.name}
                  onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                  placeholder="e.g. Ballpoint Pen Pack"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                />
              </div>
              {/* Description */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Description
                </label>
                <textarea
                  data-testid="product-description-input"
                  value={productForm.description}
                  onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                  rows={3}
                  placeholder="Product description..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                />
              </div>
              {/* Price & Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Price (₹) *
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    data-testid="product-price-input"
                    value={priceRupeesInput}
                    placeholder="0"
                    onKeyDown={(e) => {
                      if (["e", "E", "+", "-", ".", ","].includes(e.key)) {
                        e.preventDefault();
                      }
                    }}
                    onChange={(e) => {
                      const digitsOnly = e.target.value.replace(/\D/g, "");
                      setPriceRupeesInput(digitsOnly);
                      const whole = digitsOnly === "" ? 0 : parseInt(digitsOnly, 10);
                      setProductForm({
                        ...productForm,
                        priceCents: Number.isFinite(whole) ? whole * 100 : 0,
                      });
                    }}
                    min="0"
                    step="1"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Category *
                  </label>
                  <select
                    data-testid="product-category-select"
                    value={productForm.categoryId}
                    onChange={(e) => setProductForm({ ...productForm, categoryId: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                  >
                    <option value="">Select category</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {/* Stock Quantity & Low Stock Threshold */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Stock Quantity
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    data-testid="product-stock-input"
                    value={stockQuantityInput}
                    onKeyDown={(e) => {
                      if (["e", "E", "+", "-", ".", ","].includes(e.key)) {
                        e.preventDefault();
                      }
                    }}
                    onChange={(e) => {
                      const digitsOnly = e.target.value.replace(/\D/g, "");
                      setStockQuantityInput(digitsOnly);
                      const parsed = digitsOnly === "" ? 0 : parseInt(digitsOnly, 10);
                      setProductForm({
                        ...productForm,
                        stockQuantity: Number.isFinite(parsed) ? parsed : 0,
                      });
                    }}
                    min="0"
                    step="1"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Low Stock Threshold
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    data-testid="product-low-stock-input"
                    value={lowStockThresholdInput}
                    onKeyDown={(e) => {
                      if (["e", "E", "+", "-", ".", ","].includes(e.key)) {
                        e.preventDefault();
                      }
                    }}
                    onChange={(e) => {
                      const digitsOnly = e.target.value.replace(/\D/g, "");
                      setLowStockThresholdInput(digitsOnly);
                      const parsed = digitsOnly === "" ? 0 : parseInt(digitsOnly, 10);
                      setProductForm({
                        ...productForm,
                        lowStockThreshold: Number.isFinite(parsed) ? parsed : 0,
                      });
                    }}
                    min="0"
                    step="1"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* SKU & Active Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    SKU (Optional)
                  </label>
                  <input
                    type="text"
                    data-testid="product-sku-input"
                    value={productForm.sku}
                    onChange={(e) => setProductForm({ ...productForm, sku: e.target.value })}
                    placeholder="e.g. PEN-BLK-01"
                    maxLength={100}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                  />
                </div>
                <div className="flex items-center gap-2 py-2">
                  <input
                    type="checkbox"
                    id="product-active"
                    data-testid="product-active-checkbox"
                    checked={productForm.isActive}
                    onChange={(e) => setProductForm({ ...productForm, isActive: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-indigo-600"
                  />
                  <label htmlFor="product-active" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Active (visible in storefront)
                  </label>
                </div>
              </div>

              {/* Image Upload Zone */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Product Image
                </label>

                {/* Preview strip — shown when a valid image URL exists */}
                {(() => {
                  const previewUrl = sanitizeSafeUrl(productForm.imageUrl, { allowDataImage: true });
                  return previewUrl ? (
                    <div className="flex items-center gap-3 mb-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      <SafeImage
                        src={previewUrl}
                        alt="Preview"
                        width={56}
                        height={56}
                        className="w-14 h-14 rounded-lg object-cover bg-slate-200 dark:bg-slate-700 shrink-0"
                      />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">{productForm.imageUrl}</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">Current image</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setProductForm((p) => ({ ...p, imageUrl: "" }))}
                      className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-red-500 transition shrink-0"
                      title="Remove image"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    </div>
                  ) : null;
                })()}

                {/* Drop zone */}
                <div
                  onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    const file = e.dataTransfer.files[0];
                    if (file) handleImageUpload(file);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`relative flex flex-col items-center justify-center gap-2 py-5 px-4 text-center rounded-xl border-2 border-dashed cursor-pointer transition-all ${
                    isDragOver
                      ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950/40"
                      : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 hover:border-slate-400 dark:hover:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="w-6 h-6 text-indigo-500 animate-spin" />
                      <p className="text-xs text-slate-500 dark:text-slate-400">Uploading…</p>
                    </>
                  ) : (
                    <>
                      <UploadCloud className="w-6 h-6 text-slate-400" />
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Drop image here or <span className="text-indigo-600 dark:text-indigo-400 underline">browse</span>
                      </p>
                      <p className="text-[10px] text-slate-400">JPEG, PNG, WebP, GIF · Max 4 MB</p>
                    </>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleImageUpload(file);
                      e.target.value = "";
                    }}
                  />
                </div>

                {uploadError && (
                  <p className="mt-1.5 text-xs text-red-600 dark:text-red-400 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    {uploadError}
                  </p>
                )}

                {/* Fallback: manual URL entry */}
                <div className="mt-2">
                  <input
                    type="text"
                    data-testid="product-image-input"
                    value={productForm.imageUrl}
                    onChange={(e) => {
                      setProductForm({ ...productForm, imageUrl: e.target.value });
                      clearUploadError();
                    }}
                    placeholder="Or paste an image URL / /uploads/filename.jpg"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-slate-400 dark:focus:ring-indigo-500"
                  />
                </div>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 p-4 sm:p-5 border-t border-ui-border">
              <button
                type="button"
                onClick={closeProductModal}
                className="w-full sm:w-auto px-4 py-2 rounded-lg border border-ui-border text-xs font-semibold text-ui-body hover:bg-ui-subtle transition"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="product-submit-btn"
                onClick={handleProductSubmit}
                disabled={isSubmitting || !productForm.name.trim()}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-4 py-2 rounded-lg bg-ui-accent text-ui-accent-ink text-xs font-semibold hover:bg-ui-accent-hover transition disabled:opacity-50 shadow-sm"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {editingProduct ? "Save Changes" : "Create Product"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======== STOCK ADJUSTMENT MODAL ======== */}
      {showStockModal && stockProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[1px] p-4">
          <div
            data-testid="stock-modal"
            className="bg-ui-card border border-ui-border rounded-xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-ui-border">
              <h2 className="text-lg font-bold text-ui-ink">Adjust Stock</h2>
              <button
                type="button"
                onClick={closeStockModal}
                className="p-1 rounded-lg hover:bg-ui-subtle text-ui-muted hover:text-ui-ink transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-4">
              {modalError && (
                <div
                  data-testid="modal-error"
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-lg border ui-badge-danger text-xs font-medium"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 break-words">{modalError}</span>
                </div>
              )}
              <div className="p-3 bg-ui-subtle border border-ui-border rounded-lg">
                <span className="text-xs text-ui-muted block">Product</span>
                <span className="font-semibold text-sm text-ui-ink break-words block">{stockProduct.name}</span>
                <span className="text-xs text-ui-muted block">
                  Current stock: {stockProduct.stockQuantity}
                </span>
              </div>

              {/* Mode Toggle */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStockAdj({ ...stockAdj, mode: "absolute" });
                    setStockInputText(String(stockProduct.stockQuantity));
                    setModalError(null);
                  }}
                  className={`flex-1 py-2 rounded-lg text-xs font-semibold transition ${
                    stockAdj.mode === "absolute"
                      ? "bg-ui-accent text-ui-accent-ink"
                      : "bg-ui-subtle text-ui-body hover:text-ui-ink border border-ui-border"
                  }`}
                >
                  Set Absolute
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockAdj({ ...stockAdj, mode: "delta" });
                    setStockInputText("");
                    setModalError(null);
                  }}
                  className={`flex-1 py-2 rounded-lg text-xs font-semibold transition ${
                    stockAdj.mode === "delta"
                      ? "bg-ui-accent text-ui-accent-ink"
                      : "bg-ui-subtle text-ui-body hover:text-ui-ink border border-ui-border"
                  }`}
                >
                  +/- Delta
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {stockAdj.mode === "absolute" ? "New Quantity" : "Delta (+/-)"}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  data-testid="stock-value-input"
                  value={stockInputText}
                  onChange={(e) => {
                    setStockInputText(e.target.value);
                    if (modalError) setModalError(null);
                  }}
                  placeholder={stockAdj.mode === "absolute" ? "e.g. 25" : "e.g. +10 or -5"}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Reason *
                </label>
                <input
                  type="text"
                  data-testid="stock-reason-input"
                  value={stockAdj.reason}
                  onChange={(e) => setStockAdj({ ...stockAdj, reason: e.target.value })}
                  placeholder="e.g. Restock delivery, Inventory correction"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                />
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 p-4 sm:p-5 border-t border-ui-border">
              <button
                type="button"
                onClick={closeStockModal}
                className="w-full sm:w-auto px-4 py-2 rounded-lg border border-ui-border text-xs font-semibold text-ui-body hover:bg-ui-subtle transition"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="stock-submit-btn"
                onClick={handleStockSubmit}
                disabled={isSubmitting || !stockAdj.reason.trim()}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-4 py-2 rounded-lg bg-ui-accent text-ui-accent-ink text-xs font-semibold hover:bg-ui-accent-hover transition disabled:opacity-50 shadow-sm"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowUpDown className="w-4 h-4" />
                )}
                Update Stock
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======== CATEGORY MODAL ======== */}
      {showCategoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[1px] p-4">
          <div
            data-testid="category-modal"
            className="bg-ui-card border border-ui-border rounded-xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-ui-border">
              <h2 className="text-lg font-bold text-ui-ink">
                {editingCategory ? "Edit Category" : "Add New Category"}
              </h2>
              <button
                type="button"
                onClick={closeCategoryModal}
                className="p-1 rounded-lg hover:bg-ui-subtle text-ui-muted hover:text-ui-ink transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-4">
              {modalError && (
                <div
                  data-testid="modal-error"
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-lg border ui-badge-danger text-xs font-medium"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 break-words">{modalError}</span>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Category Name *
                </label>
                <input
                  type="text"
                  data-testid="category-name-input"
                  value={categoryForm.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    setCategoryForm({
                      ...categoryForm,
                      name,
                      slug: editingCategory ? categoryForm.slug : autoSlug(name),
                    });
                  }}
                  placeholder="e.g. Office Furniture"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Slug *</label>
                <input
                  type="text"
                  data-testid="category-slug-input"
                  value={categoryForm.slug}
                  onChange={(e) => setCategoryForm({ ...categoryForm, slug: e.target.value })}
                  placeholder="office-furniture"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-indigo-500"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="cat-active"
                  data-testid="category-active-checkbox"
                  checked={categoryForm.isActive}
                  onChange={(e) => setCategoryForm({ ...categoryForm, isActive: e.target.checked })}
                  className="rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-indigo-600"
                />
                <label htmlFor="cat-active" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Active
                </label>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 p-4 sm:p-5 border-t border-ui-border">
              <button
                type="button"
                onClick={closeCategoryModal}
                className="w-full sm:w-auto px-4 py-2 rounded-lg border border-ui-border text-xs font-semibold text-ui-body hover:bg-ui-subtle transition"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="category-submit-btn"
                onClick={handleCategorySubmit}
                disabled={isSubmitting || !categoryForm.name.trim() || !categoryForm.slug.trim()}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-4 py-2 rounded-lg bg-ui-accent text-ui-accent-ink text-xs font-semibold hover:bg-ui-accent-hover transition disabled:opacity-50 shadow-sm"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {editingCategory ? "Save Changes" : "Create Category"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======== DELETE CONFIRMATION MODAL ======== */}
      {productToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[1px] p-4">
          <div
            data-testid="delete-product-modal"
            className="bg-ui-card border border-ui-border rounded-xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="p-4 sm:p-5 space-y-4">
              {modalError && (
                <div
                  data-testid="modal-error"
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-lg border ui-badge-danger text-xs font-medium"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 break-words">{modalError}</span>
                </div>
              )}
              <div className="flex items-start gap-3 sm:gap-4">
                <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/60 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-base font-bold text-ui-ink mb-1">Delete Product</h3>
                  <p className="text-xs text-ui-body leading-relaxed break-words">
                    Are you sure you want to delete <span className="font-semibold text-ui-ink break-words">&ldquo;{productToDelete.name}&rdquo;</span>? This will permanently remove the item from the catalog and log this deletion to audit logs.
                  </p>
                  {productToDelete.sku && (
                    <p className="text-[11px] font-mono text-ui-muted mt-2 break-all">
                      SKU: {productToDelete.sku}
                    </p>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 px-4 sm:px-5 py-3.5 bg-ui-subtle border-t border-ui-border">
              <button
                type="button"
                onClick={() => {
                  setProductToDelete(null);
                  setModalError(null);
                }}
                disabled={isSubmitting}
                className="w-full sm:w-auto px-4 py-2 rounded-lg border border-ui-border text-xs font-semibold text-ui-body hover:bg-ui-card transition"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-delete-product-btn"
                onClick={handleDeleteProduct}
                disabled={isSubmitting}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting…</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Product</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
