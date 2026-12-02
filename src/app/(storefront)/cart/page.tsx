"use client";

import React, { useState } from "react";
import Link from "next/link";
import { SafeImage } from "@/components/ui/SafeImage";
import { useRouter } from "next/navigation";
import { useCart } from "@/lib/cart-context";
import { useStoreConfig } from "@/hooks/useStoreConfig";
import { BudgetMeter } from "@/components/storefront/BudgetMeter";
import { formatCurrency } from "@/lib/utils";
import { sanitizeSafeUrl } from "@/lib/security/url";
import {
  Plus,
  Minus,
  ShoppingBag,
  ArrowRight,
  ShieldCheck,
  Clock,
  Loader2,
} from "lucide-react";

export default function CartPage() {
  const router = useRouter();
  const { items, updateQuantity, removeFromCart, clearCart, cartTotalCents } = useCart();
  const { autoApproveLimitCents, budgets } = useStoreConfig();
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasThreshold = typeof autoApproveLimitCents === "number" && autoApproveLimitCents >= 0;
  const isAutoApproved = hasThreshold ? cartTotalCents < autoApproveLimitCents : null;
  const activeBudget = budgets.length > 0 ? budgets[0] : undefined;

  const handleCheckout = async () => {
    if (items.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);

    const idempotencyKey = `chk-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          items: items.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
          })),
          notes: notes.trim() || null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || "Checkout submission failed");
      }

      clearCart();
      router.push(`/orders?placedOrder=${data.orderId}`);
    } catch (err: any) {
      setError(err.message || "Failed to submit order");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="bg-ui-card rounded-xl border border-ui-border p-12 text-center max-w-lg mx-auto shadow-sm">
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
        <h1 className="text-2xl font-black text-ui-ink">Review Cart & Checkout</h1>
        <p className="text-xs text-ui-muted">
          Review requisition line items against approval limits before placing your order.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Column: Line Items Table & Notes */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm overflow-hidden">
            <div className="p-4 border-b border-ui-border bg-ui-subtle font-semibold text-xs text-ui-body">
              Cart Items ({items.length})
            </div>
            <div className="divide-y divide-ui-divider">
              {items.map(({ product, quantity }) => {
                const safeImageUrl = sanitizeSafeUrl(product.imageUrl, { allowDataImage: true });
                return (
                <div key={product.id} className="p-4 flex items-center gap-4">
                  <div className="relative w-16 h-16 rounded-lg bg-ui-image border border-ui-divider overflow-hidden shrink-0">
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
                    <h3 className="font-semibold text-sm text-ui-ink truncate">
                      {product.name}
                    </h3>
                    <p className="text-xs text-ui-muted">{formatCurrency(product.priceCents)} unit price</p>
                  </div>

                  {/* Quantity Stepper */}
                  <div className="flex items-center rounded-lg border border-ui-border bg-ui-subtle p-1">
                    <button
                      type="button"
                      onClick={() => updateQuantity(product.id, quantity - 1)}
                      className="w-6 h-6 flex items-center justify-center text-ui-body hover:text-ui-ink"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-8 text-center text-xs font-semibold text-ui-ink tabular-nums">
                      {quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateQuantity(product.id, quantity + 1)}
                      disabled={quantity >= product.stockQuantity}
                      className="w-6 h-6 flex items-center justify-center text-ui-body hover:text-ui-ink disabled:opacity-30"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Total & Remove */}
                  <div className="text-right min-w-[80px]">
                    <span className="block font-bold text-sm text-ui-ink tabular-nums">
                      {formatCurrency(product.priceCents * quantity)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFromCart(product.id)}
                      className="text-xs text-ui-muted hover:text-rose-600 dark:hover:text-rose-400 transition"
                    >
                      Remove
                    </button>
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
          {activeBudget && (
            <BudgetMeter
              totalCents={activeBudget.totalCents}
              remainingCents={activeBudget.remainingCents}
              cartTotalCents={cartTotalCents}
            />
          )}

          <div className="bg-ui-card rounded-xl border border-ui-border p-5 shadow-sm space-y-4">
            <h3 className="font-bold text-sm text-ui-ink border-b border-ui-divider pb-2">
              Order Summary
            </h3>

            {/* Price breakdown */}
            <div className="space-y-2 text-xs text-ui-body">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-semibold text-ui-ink tabular-nums">{formatCurrency(cartTotalCents)}</span>
              </div>
              <div className="flex justify-between">
                <span>Shipping & Handling</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Free (Internal)</span>
              </div>
              <div className="flex justify-between">
                <span>Estimated Tax</span>
                <span className="font-semibold text-ui-ink">₹0.00 (Exempt)</span>
              </div>
              <div className="pt-2 border-t border-ui-border flex justify-between text-sm">
                <span className="font-bold text-ui-ink">Total Order</span>
                <span className="font-black text-ui-ink tabular-nums">{formatCurrency(cartTotalCents)}</span>
              </div>
            </div>

            {isAutoApproved !== null && (
              <div
                className={`p-3 rounded-lg text-xs flex items-start gap-2 ${
                  isAutoApproved ? "ui-badge-success" : "ui-badge-pending"
                }`}
              >
                {isAutoApproved ? (
                  <>
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Total is below {formatCurrency(autoApproveLimitCents!)} — qualifies for automatic approval.
                    </span>
                  </>
                ) : (
                  <>
                    <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Total meets or exceeds {formatCurrency(autoApproveLimitCents!)} — will route to your department manager for approval.
                    </span>
                  </>
                )}
              </div>
            )}

            {error && (
              <div className="p-3 ui-badge-danger rounded-lg text-xs">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleCheckout}
              disabled={isSubmitting}
              className={`w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition shadow-sm ${
                isSubmitting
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
