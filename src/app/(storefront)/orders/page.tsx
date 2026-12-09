"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Order } from "@/lib/db/schema";
import { formatCurrency } from "@/lib/utils";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Package,
} from "lucide-react";

function OrdersContent() {
  const searchParams = useSearchParams();
  const placedOrder = searchParams.get("placedOrder");
  const isSuccess = searchParams.get("success") === "true";
  const showConfirmationBanner = Boolean(placedOrder || isSuccess);

  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const fetchOrders = async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/orders");
      if (res.ok) {
        const data = await res.json();
        setOrders(data.orders || []);
      }
    } catch (err) {
      console.error("Failed to load orders", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, []);

  const handleCancelOrder = async (orderId: string) => {
    if (!confirm("Are you sure you want to cancel this order? Reserved stock will be returned.")) {
      return;
    }

    setCancellingId(orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}/cancel`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || "Failed to cancel order");
      }

      setFeedbackMessage("Order cancelled successfully.");
      // Optimistic update
      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, status: "CANCELLED" } : o))
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to cancel order";
      alert(msg);
    } finally {
      setCancellingId(null);
    }
  };

  const matchedPlacedOrder = placedOrder
    ? orders.find((o) => o.id === placedOrder || o.orderNumber === placedOrder)
    : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-ui-border pb-3">
        <div>
          <h1 className="text-2xl font-black text-ui-ink">Personal Order History</h1>
          <p className="text-xs text-ui-muted">
            Track lifecycle approval states and cancel pending supply requests.
          </p>
        </div>
      </div>

      {showConfirmationBanner && (
        <div
          data-testid="order-confirmation-banner"
          className="p-4 ui-badge-success rounded-xl text-xs flex items-start gap-3 shadow-sm"
        >
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Order placed successfully!</p>
            <p className="mt-0.5">
              {placedOrder
                ? `Your supply requisition (${matchedPlacedOrder?.orderNumber || placedOrder}) has been submitted and is listed below.`
                : "Your supply requisition has been submitted and is listed below."}
            </p>
          </div>
        </div>
      )}

      {feedbackMessage && (
        <div className="p-3 ui-badge-success rounded-lg text-xs font-medium">
          {feedbackMessage}
        </div>
      )}

      {isLoading ? (
        <div className="p-12 text-center text-ui-muted">
          <Loader2 className="w-8 h-8 animate-spin mx-auto mb-2" />
          <p className="text-xs">Loading order history...</p>
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No orders found"
          description="You haven't placed any supply requisitions yet."
          className="bg-ui-card rounded-xl border border-ui-border shadow-sm"
        />
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const isPending = order.status === "PENDING_APPROVAL";
            const isRejected = order.status === "REJECTED";

            return (
              <div
                key={order.id}
                data-testid={`order-card-${order.id}`}
                className="bg-ui-card rounded-xl border border-ui-border p-5 shadow-sm space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-ui-divider pb-3">
                  <div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-sm text-ui-ink">
                        {order.orderNumber || order.id}
                      </span>
                      <StatusBadge status={order.status} />
                    </div>
                    <span className="text-xs text-ui-muted mt-1 block">
                      Placed on {new Date(order.createdAt).toLocaleDateString("en-US", {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <span className="text-xs text-ui-muted block">Total</span>
                      <span className="text-base font-black text-ui-ink tabular-nums">
                        {formatCurrency(order.totalCents)}
                      </span>
                    </div>

                    {isPending && (
                      <button
                        type="button"
                        data-testid="cancel-order-btn"
                        onClick={() => handleCancelOrder(order.id)}
                        disabled={cancellingId === order.id}
                        className="px-3 py-1.5 rounded-lg ui-badge-danger text-xs font-semibold hover:opacity-90 transition"
                      >
                        {cancellingId === order.id ? "Cancelling..." : "Cancel Order"}
                      </button>
                    )}
                  </div>
                </div>

                {/* Rejection Reason Banner (Per T2-F18-05) */}
                {isRejected && order.rejectionReason && (
                  <div
                    data-testid="rejection-reason-banner"
                    className="p-3 ui-badge-danger rounded-lg text-xs flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold block">Manager Rejection Comment:</span>
                      <p className="mt-0.5">{order.rejectionReason}</p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="p-12 text-center text-ui-muted">
          <Loader2 className="w-8 h-8 animate-spin mx-auto mb-2" />
          <p className="text-xs">Loading order history...</p>
        </div>
      }
    >
      <OrdersContent />
    </Suspense>
  );
}
