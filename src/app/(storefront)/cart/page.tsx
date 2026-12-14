"use client";

import { useState } from "react";
import Link from "next/link";
import { SafeImage } from "@/components/ui/SafeImage";
import { useRouter } from "next/navigation";
import { useCart } from "@/lib/cart-context";
import { useCheckout } from "@/hooks/useCheckout";
import { sanitizeSafeUrl } from "@/lib/security/url";
import {
  Plus,
  Minus,
  ShoppingBag,
  ArrowRight,
  AlertCircle,
  Loader2,
} from "lucide-react";

export default function CartPage() {
  const router = useRouter();
  const {
    items,
    updateQuantity,
    removeFromCart,
    clearCart,
    isDepartmentUnassigned,
  } = useCart();
  const [notes, setNotes] = useState("");
  const { submitOrder, isSubmitting, errorMessage: error } = useCheckout({
    onSuccess: (orderId) => {
      clearCart();
      router.push(
        orderId
          ? `/orders?placedOrder=${encodeURIComponent(orderId)}`
          : "/orders?success=true"
      );
    },
  });

  const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);

  const handleCheckout = async () => {
    if (items.length === 0 || isSubmitting || isDepartmentUnassigned) return;
    await submitOrder(
      items.map((i) => ({
        productId: i.product.id,
        quantity: i.quantity,
      })),
      notes
    );
  };

  if (items.length === 0) {
    return (
      <div className="bg-ui-card rounded-xl border border-ui-border p-6 sm:p-12 text-center max-w-lg mx-auto shadow-sm">
        <ShoppingBag className="w-16 h-16 mx-auto mb-3 text-ui-muted opacity-50" />
        <h2 className="text-lg font-bold text-ui-ink mb-1">Your Shopping Cart is Empty</h2>
        <p className="text-xs text-ui-muted mb-6">
          Your cart currently has no items. Visit the catalog to add stationery, electronics, or equipment.
        </p>
        <Link
          href="/"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink text-xs font-semibold transition shadow-sm"
        >
          <span>Explore Catalog</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-ui-border pb-3">
        <h1 className="text-xl sm:text-2xl font-black text-ui-ink">Review Cart & Checkout</h1>
        <p className="text-xs text-ui-muted">
          Review requisition line items and quantities before placing your order.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8">
        {/* Left Column: Line Items Table & Notes */}
        <div className="lg:col-span-2 space-y-6 min-w-0">
          <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm overflow-hidden">
            <div className="p-3.5 sm:p-4 border-b border-ui-border bg-ui-subtle font-semibold text-xs text-ui-body">
              Cart Items ({items.length})
            </div>
            <div className="divide-y divide-ui-divider">
              {items.map(({ product, quantity }) => {
                const safeImageUrl = sanitizeSafeUrl(product.imageUrl, { allowDataImage: true });
                return (
                <div
                  key={product.id}
                  className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4"
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-lg bg-ui-image border border-ui-divider overflow-hidden shrink-0">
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
                      <h3 className="font-semibold text-sm text-ui-ink line-clamp-2 sm:truncate">
                        {product.name}
                      </h3>
                      {product.sku && (
                        <p className="text-xs text-ui-muted font-mono break-all">SKU: {product.sku}</p>
                      )}
                    </div>
                  </div>

                  {/* Controls: Quantity Stepper + Remove */}
                  <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 w-full sm:w-auto pl-[4.25rem] sm:pl-0 shrink-0">
                    {/* Quantity Stepper */}
                    <div className="flex items-center rounded-lg border border-ui-border bg-ui-subtle p-1">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        onClick={() => updateQuantity(product.id, quantity - 1)}
                        className="w-7 h-7 sm:w-6 sm:h-6 flex items-center justify-center text-ui-body hover:text-ui-ink"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-8 text-center text-xs font-semibold text-ui-ink tabular-nums">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        onClick={() => updateQuantity(product.id, quantity + 1)}
                        disabled={quantity >= product.stockQuantity}
                        className="w-7 h-7 sm:w-6 sm:h-6 flex items-center justify-center text-ui-body hover:text-ui-ink disabled:opacity-30"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Remove */}
                    <div className="sm:min-w-[80px] sm:text-right">
                      <button
                        type="button"
                        onClick={() => removeFromCart(product.id)}
                        className="text-xs text-ui-muted hover:text-rose-600 dark:hover:text-rose-400 transition"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          </div>

          {/* Requisition Notes */}
          <div className="bg-ui-card rounded-xl border border-ui-border p-4 shadow-sm">
            <label className="block text-xs font-semibold text-ui-body mb-1.5">
              Order Requisition Notes (Optional)
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Provide business justification or specific delivery instructions..."
              rows={3}
              className="w-full p-2.5 rounded-lg border border-ui-border bg-ui-subtle text-ui-ink placeholder:text-ui-muted text-xs focus:ring-2 focus:ring-ui-accent focus:bg-ui-card focus:outline-none"
            />
          </div>
        </div>

        {/* Right Column: Submit */}
        <div className="space-y-4">
          <div className="bg-ui-card rounded-xl border border-ui-border p-5 shadow-sm space-y-4">
            <h3 className="font-bold text-sm text-ui-ink border-b border-ui-divider pb-2">
              Order Summary
            </h3>

            {/* Requisition summary */}
            <div className="space-y-2 text-xs text-ui-body">
              <div className="flex justify-between">
                <span>Distinct Line Items</span>
                <span className="font-semibold text-ui-ink tabular-nums">{items.length}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Free (Internal)</span>
              </div>
              <div className="pt-2 border-t border-ui-border flex justify-between text-sm">
                <span className="font-bold text-ui-ink">Total Units</span>
                <span className="font-black text-ui-ink tabular-nums">{totalUnits}</span>
              </div>
            </div>

            {isDepartmentUnassigned && (
              <div
                role="alert"
                data-testid="cart-page-dept-warning"
                className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200 text-xs flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Your account is not assigned to a department yet. An administrator must assign your department before you can submit orders.
                </span>
              </div>
            )}

            {error && (
              <div className="p-3 ui-badge-danger rounded-lg text-xs break-words">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleCheckout}
              disabled={isSubmitting || isDepartmentUnassigned}
              className={`w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition shadow-sm ${
                isSubmitting || isDepartmentUnassigned
                  ? "bg-ui-subtle border border-ui-border cursor-not-allowed text-ui-muted"
                  : "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink active:scale-98"
              }`}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Submitting Order...</span>
                </>
              ) : (
                <>
                  <span>Confirm & Submit Order</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
