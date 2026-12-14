"use client";

import React from "react";
import Link from "next/link";
import { SafeImage } from "@/components/ui/SafeImage";
import { useRouter } from "next/navigation";
import { useCart } from "@/lib/cart-context";
import { useCheckout } from "@/hooks/useCheckout";
import { sanitizeSafeUrl } from "@/lib/security/url";
import {
  X,
  Trash2,
  Plus,
  Minus,
  ShoppingBag,
  ArrowRight,
  AlertCircle,
  Loader2,
} from "lucide-react";

export interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  isOpen,
  onClose,
}) => {
  const router = useRouter();
  const {
    items,
    updateQuantity,
    removeFromCart,
    clearCart,
    isDepartmentUnassigned,
  } = useCart();
  const { submitOrder, isSubmitting, errorMessage } = useCheckout({
    onSuccess: (orderId) => {
      clearCart();
      onClose();
      router.push(
        orderId
          ? `/orders?placedOrder=${encodeURIComponent(orderId)}`
          : "/orders?success=true"
      );
    },
  });

  if (!isOpen) return null;

  const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);

  const handleCheckout = async () => {
    if (items.length === 0 || isSubmitting || isDepartmentUnassigned) return;
    await submitOrder(
      items.map((i) => ({
        productId: i.product.id,
        quantity: i.quantity,
      }))
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm transition-opacity"
        onClick={onClose}
      />

      {/* Drawer Container */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Shopping Cart"
        className="relative w-full max-w-md bg-ui-card border-l border-ui-border h-full shadow-2xl flex flex-col z-10"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 border-b border-ui-border">
          <div className="flex items-center gap-2 min-w-0">
            <ShoppingBag className="w-5 h-5 text-ui-accent-soft-ink shrink-0" />
            <h2 className="text-base font-bold text-ui-ink truncate">Your Cart ({items.length})</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cart"
            className="p-1.5 rounded-md text-ui-muted hover:text-ui-ink hover:bg-ui-subtle transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 text-ui-muted">
              <ShoppingBag className="w-14 h-14 mb-2 opacity-40" />
              <p className="text-sm font-medium text-ui-ink mb-1">Your cart is empty</p>
              <p className="text-xs text-ui-muted mb-4">Add supplies from the catalog to build an order.</p>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink rounded-lg text-xs font-semibold transition-colors shadow-sm"
              >
                Browse Catalog
              </button>
            </div>
          ) : (
            <>

              {/* Line Items List */}
              <div className="space-y-3">
                {items.map(({ product, quantity }) => {
                  const safeImageUrl = sanitizeSafeUrl(product.imageUrl, { allowDataImage: true });
                  return (
                  <div
                    key={product.id}
                    className="flex items-center gap-3 p-2.5 sm:p-3 rounded-lg border border-ui-divider bg-ui-subtle"
                  >
                    <div className="relative w-12 h-12 sm:w-14 sm:h-14 rounded bg-ui-image border border-ui-divider overflow-hidden shrink-0">
                      {safeImageUrl ? (
                        <SafeImage
                          src={safeImageUrl}
                          alt={product.name}
                          fill
                          className="object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-ui-muted text-xs">
                          Item
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <h4 className="text-xs font-semibold text-ui-ink truncate mb-1.5" title={product.name}>
                        {product.name}
                      </h4>

                      <div className="flex items-center justify-between gap-2">
                        {/* Stepper */}
                        <div className="flex items-center rounded border border-ui-border bg-ui-card p-0.5">
                          <button
                            type="button"
                            aria-label="Decrease quantity"
                            onClick={() => updateQuantity(product.id, quantity - 1)}
                            className="w-7 h-7 sm:w-6 sm:h-6 flex items-center justify-center text-ui-body hover:text-ui-ink"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-6 text-center text-xs font-medium text-ui-ink tabular-nums">
                            {quantity}
                          </span>
                          <button
                            type="button"
                            aria-label="Increase quantity"
                            onClick={() => updateQuantity(product.id, quantity + 1)}
                            disabled={quantity >= product.stockQuantity}
                            className="w-7 h-7 sm:w-6 sm:h-6 flex items-center justify-center text-ui-body hover:text-ui-ink disabled:opacity-30"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        {/* Remove */}
                        <button
                          type="button"
                          onClick={() => removeFromCart(product.id)}
                          className="p-1.5 text-ui-muted hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                          title="Remove item"
                          aria-label={`Remove ${product.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>

              {/* Unassigned Department Warning */}
              {isDepartmentUnassigned && (
                <div
                  role="alert"
                  data-testid="cart-drawer-dept-warning"
                  className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200 text-xs flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Your account is not assigned to a department yet. An administrator must assign your department before you can submit orders.
                  </span>
                </div>
              )}

              {/* Error Message */}
              {errorMessage && (
                <div className="p-3 ui-badge-danger rounded-lg text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="min-w-0 break-words">{errorMessage}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Checkout Controls */}
        {items.length > 0 && (
          <div className="p-4 sm:p-5 border-t border-ui-border bg-ui-subtle space-y-3">
            <div className="flex justify-between items-baseline text-sm">
              <span className="text-ui-body">Total Units</span>
              <span className="text-xl font-black text-ui-ink tabular-nums">
                {totalUnits}
              </span>
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2">
              <Link
                href="/cart"
                onClick={onClose}
                className="w-full sm:w-auto sm:min-w-[110px] text-center flex items-center justify-center py-2.5 px-3 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition-colors"
              >
                View Full Cart
              </Link>

              <button
                type="button"
                data-testid="checkout-submit-btn"
                onClick={handleCheckout}
                disabled={isSubmitting || isDepartmentUnassigned}
                className={`w-full sm:flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-bold transition-all ${
                  isSubmitting || isDepartmentUnassigned
                    ? "bg-ui-subtle border border-ui-border cursor-not-allowed text-ui-muted"
                    : "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink active:scale-95 shadow"
                }`}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Submitting Order...</span>
                  </>
                ) : (
                  <>
                    <span>Submit Checkout</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
