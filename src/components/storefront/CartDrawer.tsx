"use client";

import React from "react";
import Link from "next/link";
import { SafeImage } from "@/components/ui/SafeImage";
import { useRouter } from "next/navigation";
import { useCart } from "@/lib/cart-context";
import { useCheckout } from "@/hooks/useCheckout";
import { useStoreConfig } from "@/hooks/useStoreConfig";
import { BudgetMeter } from "@/components/storefront/BudgetMeter";
import { formatCurrency } from "@/lib/utils";
import { sanitizeSafeUrl } from "@/lib/security/url";
import {
  X,
  Trash2,
  Plus,
  Minus,
  ShoppingBag,
  ArrowRight,
  ShieldCheck,
  Clock,
  AlertCircle,
  Loader2,
} from "lucide-react";

export interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  departmentBudget?: {
    totalCents: number;
    remainingCents: number;
  };
  autoApproveLimitCents?: number;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  isOpen,
  onClose,
  departmentBudget,
  autoApproveLimitCents,
}) => {
  const router = useRouter();
  const { items, updateQuantity, removeFromCart, clearCart, cartTotalCents } = useCart();
  const liveConfig = useStoreConfig();
  const { submitOrder, isSubmitting, errorMessage } = useCheckout({
    onSuccess: () => {
      clearCart();
      onClose();
      router.push("/orders?success=true");
    },
  });

  if (!isOpen) return null;

  const effectiveBudget =
    departmentBudget ?? (liveConfig.budgets.length > 0 ? liveConfig.budgets[0] : undefined);
  const effectiveThreshold =
    autoApproveLimitCents ?? liveConfig.autoApproveLimitCents;
  const hasThreshold = typeof effectiveThreshold === "number" && effectiveThreshold >= 0;
  const isOverBudget = effectiveBudget
    ? cartTotalCents > effectiveBudget.remainingCents
    : false;
  const isAutoApproved = hasThreshold ? cartTotalCents < effectiveThreshold : null;

  const handleCheckout = async () => {
    if (items.length === 0 || isSubmitting) return;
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
      <div className="relative w-full max-w-md bg-ui-card border-l border-ui-border h-full shadow-2xl flex flex-col z-10">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-ui-border">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-ui-accent-soft-ink" />
            <h2 className="text-base font-bold text-ui-ink">Your Cart ({items.length})</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-ui-muted hover:text-ui-ink hover:bg-ui-subtle transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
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
              {effectiveBudget && (
                <BudgetMeter
                  totalCents={effectiveBudget.totalCents}
                  remainingCents={effectiveBudget.remainingCents}
                  cartTotalCents={cartTotalCents}
                />
              )}

              {/* Line Items List */}
              <div className="space-y-3">
                {items.map(({ product, quantity }) => {
                  const safeImageUrl = sanitizeSafeUrl(product.imageUrl, { allowDataImage: true });
                  return (
                  <div
                    key={product.id}
                    className="flex items-center gap-3 p-3 rounded-lg border border-ui-divider bg-ui-subtle"
                  >
                    <div className="relative w-14 h-14 rounded bg-ui-image border border-ui-divider overflow-hidden shrink-0">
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
                      <h4 className="text-xs font-semibold text-ui-ink truncate" title={product.name}>
                        {product.name}
                      </h4>
                      <p className="text-xs text-ui-muted mb-1.5">
                        {formatCurrency(product.priceCents)} each
                      </p>

                      <div className="flex items-center justify-between">
                        {/* Stepper */}
                        <div className="flex items-center rounded border border-ui-border bg-ui-card p-0.5">
                          <button
                            type="button"
                            onClick={() => updateQuantity(product.id, quantity - 1)}
                            className="w-5 h-5 flex items-center justify-center text-ui-body hover:text-ui-ink"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-6 text-center text-xs font-medium text-ui-ink tabular-nums">
                            {quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQuantity(product.id, quantity + 1)}
                            disabled={quantity >= product.stockQuantity}
                            className="w-5 h-5 flex items-center justify-center text-ui-body hover:text-ui-ink disabled:opacity-30"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        {/* Subtotal & Remove */}
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-ui-ink tabular-nums">
                            {formatCurrency(product.priceCents * quantity)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeFromCart(product.id)}
                            className="text-ui-muted hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                            title="Remove item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>

              {/* Error Message */}
              {errorMessage && (
                <div className="p-3 ui-badge-danger rounded-lg text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Checkout Controls */}
        {items.length > 0 && (
          <div className="p-5 border-t border-ui-border bg-ui-subtle space-y-3">
            {isAutoApproved !== null && (
              <div
                className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2 ${
                  isAutoApproved ? "ui-badge-success" : "ui-badge-pending"
                }`}
              >
                {isAutoApproved ? (
                  <>
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Under {formatCurrency(effectiveThreshold!)} — qualifies for auto-approval</span>
                  </>
                ) : (
                  <>
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>Requires Manager approval (threshold {formatCurrency(effectiveThreshold!)})</span>
                  </>
                )}
              </div>
            )}

            <div className="flex justify-between items-baseline text-sm">
              <span className="text-ui-body">Cart Total</span>
              <span className="text-xl font-black text-ui-ink tabular-nums">
                {formatCurrency(cartTotalCents)}
              </span>
            </div>

            <div className="flex gap-2">
              <Link
                href="/cart"
                onClick={onClose}
                className="w-1/3 flex items-center justify-center py-2.5 px-3 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition-colors"
              >
                View Full Cart
              </Link>

              <button
                type="button"
                data-testid="checkout-submit-btn"
                onClick={handleCheckout}
                disabled={isSubmitting || isOverBudget}
                className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-bold transition-all ${
                  isSubmitting || isOverBudget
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
