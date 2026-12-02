"use client";

import React, { useState } from "react";
import { SafeImage } from "@/components/ui/SafeImage";
import { Product } from "@/lib/db/schema";
import { formatCurrency } from "@/lib/utils";
import { sanitizeSafeUrl } from "@/lib/security/url";
import { ShoppingCart, Plus, Minus, PackageCheck, AlertCircle, XCircle, ShieldCheck, Clock } from "lucide-react";

export interface ProductCardProps {
  product: Product;
  onAddToCart: (product: Product, quantity: number) => void;
  autoApproveLimitCents?: number | null;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  onAddToCart,
  autoApproveLimitCents = null,
}) => {
  const [quantity, setQuantity] = useState(1);
  const [isAdding, setIsAdding] = useState(false);
  const [imageError, setImageError] = useState(false);
  const safeImageUrl = sanitizeSafeUrl(product.imageUrl, { allowDataImage: true });

  const isOutOfStock = product.stockQuantity <= 0;
  const isLowStock =
    product.stockQuantity > 0 &&
    product.stockQuantity <= (product.lowStockThreshold ?? 5);
  const lineTotalCents = product.priceCents * quantity;
  const hasThreshold = typeof autoApproveLimitCents === "number" && autoApproveLimitCents >= 0;
  const isAutoApproveEligible = hasThreshold && lineTotalCents < autoApproveLimitCents;

  const handleIncrement = () => {
    if (quantity < product.stockQuantity) {
      setQuantity((q) => q + 1);
    }
  };

  const handleDecrement = () => {
    if (quantity > 1) {
      setQuantity((q) => q - 1);
    }
  };

  const handleAdd = () => {
    if (isOutOfStock || !product.isActive) return;
    setIsAdding(true);
    onAddToCart(product, quantity);
    setTimeout(() => {
      setIsAdding(false);
      setQuantity(1);
    }, 400);
  };

  return (
    <div
      data-testid={`product-card-${product.id}`}
      className="group relative flex flex-col rounded-xl border border-ui-border bg-ui-card p-4 shadow-sm hover:shadow-md hover:border-ui-accent/40 transition-all duration-200"
    >
      {/* Product Image & Stock Badge Overlay */}
      <div className="relative aspect-square w-full mb-3 rounded-lg overflow-hidden bg-ui-image border border-ui-divider flex items-center justify-center">
        {safeImageUrl && !imageError ? (
          <SafeImage
            src={safeImageUrl}
            alt={product.name}
            fill
            sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
            className="object-cover group-hover:scale-105 transition-transform duration-300"
            onError={() => setImageError(true)}
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-ui-muted p-4">
            <PackageCheck className="w-12 h-12 mb-1 opacity-50" />
            <span className="text-xs font-medium">Product Image</span>
          </div>
        )}

        {/* Stock Status Badge */}
        <div className="absolute top-2 right-2">
          {isOutOfStock ? (
            <span
              data-testid="badge-out-of-stock"
              className="ui-badge-danger inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold shadow-sm"
            >
              <XCircle className="w-3.5 h-3.5" />
              Out of Stock
            </span>
          ) : isLowStock ? (
            <span
              data-testid="badge-low-stock"
              className="ui-badge-warning inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold shadow-sm"
            >
              <AlertCircle className="w-3.5 h-3.5" />
              Low Stock: {product.stockQuantity} left
            </span>
          ) : (
            <span
              data-testid="badge-in-stock"
              className="ui-badge-success inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold shadow-sm"
            >
              <PackageCheck className="w-3.5 h-3.5" />
              In Stock
            </span>
          )}
        </div>
      </div>

      {/* Product Details */}
      <div className="flex flex-col flex-1 justify-between">
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            {product.sku ? (
              <span className="text-[11px] uppercase font-mono tracking-wider text-ui-muted truncate">
                SKU: {product.sku}
              </span>
            ) : (
              <span />
            )}
            {hasThreshold && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                  isAutoApproveEligible ? "ui-badge-success" : "ui-badge-pending"
                }`}
                title={
                  isAutoApproveEligible
                    ? "Line total qualifies for instant auto-approval"
                    : "Line total requires manager sign-off"
                }
              >
                {isAutoApproveEligible ? (
                  <>
                    <ShieldCheck className="w-3 h-3" />
                    Auto-Approve
                  </>
                ) : (
                  <>
                    <Clock className="w-3 h-3" />
                    Mgr. Approval
                  </>
                )}
              </span>
            )}
          </div>
          <h3 className="font-semibold text-ui-ink text-sm line-clamp-2 mb-1" title={product.name}>
            {product.name}
          </h3>
          {product.description && (
            <p className="text-xs text-ui-muted line-clamp-2 mb-2.5">
              {product.description}
            </p>
          )}
        </div>

        {/* Price + Add to Cart Controls */}
        <div className="pt-2.5 border-t border-ui-divider mt-2 space-y-2.5">
          <div className="flex items-baseline justify-between">
            <span className="text-base font-black text-ui-ink tabular-nums">
              {formatCurrency(product.priceCents)}
            </span>
            {quantity > 1 && (
              <span className="text-[11px] font-medium text-ui-muted tabular-nums">
                Total: {formatCurrency(lineTotalCents)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Quantity Stepper */}
            <div className="flex items-center rounded-lg border border-ui-border bg-ui-subtle p-0.5">
              <button
                type="button"
                onClick={handleDecrement}
                disabled={isOutOfStock || quantity <= 1}
                className="w-7 h-7 flex items-center justify-center rounded text-ui-body hover:bg-ui-card disabled:opacity-40 transition-colors"
                aria-label="Decrease quantity"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span
                data-testid="product-quantity-display"
                className="w-8 text-center text-xs font-semibold text-ui-ink tabular-nums"
              >
                {quantity}
              </span>
              <button
                type="button"
                onClick={handleIncrement}
                disabled={isOutOfStock || quantity >= product.stockQuantity}
                className="w-7 h-7 flex items-center justify-center rounded text-ui-body hover:bg-ui-card disabled:opacity-40 transition-colors"
                aria-label="Increase quantity"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Add to Cart Button */}
            <button
              type="button"
              data-testid="add-to-cart-btn"
              onClick={handleAdd}
              disabled={isOutOfStock || !product.isActive || isAdding}
              className={`flex-1 flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold transition-all ${
                isOutOfStock
                  ? "bg-ui-subtle border border-ui-border cursor-not-allowed text-ui-muted"
                  : isAdding
                    ? "bg-emerald-600 text-white"
                    : "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink active:scale-95 shadow-sm"
              }`}
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>{isOutOfStock ? "Unavailable" : isAdding ? "Added!" : "Add to Cart"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
