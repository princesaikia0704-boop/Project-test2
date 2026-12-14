"use client";

import { useState, useEffect, useCallback } from "react";
import { formatCurrency, formatDate } from "@/lib/utils";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  ClipboardCheck,
  CheckCircle2,
  XCircle,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Package,
  User,
  Building2,
  Clock,
  Loader2,
  Inbox,
  History,
  FileText,
} from "lucide-react";

interface OrderItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
}

interface PendingOrder {
  id: string;
  orderNumber?: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  departmentId: string;
  departmentName?: string;
  totalCents: number;
  status: string;
  createdAt: string;
  notes?: string | null;
  items?: OrderItem[];
}

export default function ApprovalsPage() {
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
  const [orders, setOrders] = useState<PendingOrder[]>([]);
  const [historyOrders, setHistoryOrders] = useState<PendingOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [processingIds, setProcessingIds] = useState<Set<string>>(new Set());

  // Rejection modal state
  const [rejectingOrder, setRejectingOrder] = useState<PendingOrder | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionError, setRejectionError] = useState<string | null>(null);

  // Fetch pending approvals: reads data.approvals instead of data.orders
  const fetchPendingOrders = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    else setIsRefreshing(true);

    try {
      const res = await fetch("/api/admin/approvals");
      if (res.ok) {
        const data = await res.json();
        // Support both data.approvals and fallback to data.orders
        setOrders(data.approvals || data.orders || []);
      }
    } catch (err) {
      console.error("Failed to fetch pending approvals", err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Fetch department-wide order history
  const fetchDepartmentHistory = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    else setIsRefreshing(true);

    try {
      const res = await fetch("/api/admin/orders");
      if (res.ok) {
        const data = await res.json();
        setHistoryOrders(data.orders || []);
      }
    } catch (err) {
      console.error("Failed to fetch department order history", err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Initial fetch for BOTH pending and history so both tab counters show correct counts
  useEffect(() => {
    fetchPendingOrders();
    fetchDepartmentHistory();
  }, [fetchPendingOrders, fetchDepartmentHistory]);

  // Auto-refresh both every 15 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      fetchPendingOrders(true);
      fetchDepartmentHistory(true);
    }, 15_000);
    return () => clearInterval(interval);
  }, [fetchPendingOrders, fetchDepartmentHistory]);

  // Decision handler: sends { decision: "APPROVE" } or { decision: "REJECT", comment: "..." }
  const handleDecision = async (
    orderId: string,
    decision: "APPROVE" | "REJECT",
    comment?: string
  ) => {
    setProcessingIds((prev) => new Set(prev).add(orderId));

    // Optimistic UI: remove from pending list immediately
    const previousOrders = [...orders];
    setOrders((prev) => prev.filter((o) => o.id !== orderId));

    try {
      const payload: { decision: "APPROVE" | "REJECT"; comment?: string } =
        decision === "APPROVE"
          ? { decision: "APPROVE" }
          : { decision: "REJECT", comment: comment?.trim() };

      const res = await fetch(`/api/orders/${orderId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        // Rollback on failure
        setOrders(previousOrders);
        const errData = await res.json().catch(() => ({}));
        alert(errData.message || errData.error || "Failed to process approval decision");
      } else {
        // Refresh department history in the background
        fetchDepartmentHistory(true);
      }
    } catch (err: unknown) {
      // Rollback on error
      setOrders(previousOrders);
      alert(err instanceof Error ? err.message : "Error processing approval");
    } finally {
      setProcessingIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
    }
  };

  const openRejectModal = (order: PendingOrder) => {
    setRejectingOrder(order);
    setRejectionReason("");
    setRejectionError(null);
  };

  const confirmRejection = async () => {
    if (!rejectionReason.trim()) {
      setRejectionError("Rejection reason comment is required by the approval API.");
      return;
    }
    if (!rejectingOrder) return;
    const orderId = rejectingOrder.id;
    const comment = rejectionReason.trim();
    setRejectingOrder(null);
    await handleDecision(orderId, "REJECT", comment);
  };

  const toggleExpand = (orderId: string) => {
    setExpandedOrderId((prev) => (prev === orderId ? null : orderId));
  };

  const currentList = activeTab === "pending" ? orders : historyOrders;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-ui-border pb-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-ui-ink">Manager Approvals Portal</h1>
          <p className="text-xs text-ui-muted mt-0.5">
            Review department purchase requisitions and inspect department-wide order history.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="approvals-refresh-btn"
            onClick={() => (activeTab === "pending" ? fetchPendingOrders(true) : fetchDepartmentHistory(true))}
            disabled={isRefreshing}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition disabled:opacity-50 shadow-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 border-b border-ui-border pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("pending")}
          className={`flex items-center justify-center gap-2 px-3 sm:px-4 py-2 flex-1 lg:flex-initial text-xs font-bold rounded-lg transition ${
            activeTab === "pending"
              ? "bg-ui-accent text-ui-accent-ink shadow"
              : "text-ui-body hover:text-ui-ink hover:bg-ui-card"
          }`}
        >
          <ClipboardCheck className="w-4 h-4 shrink-0" />
          <span>Pending Approvals</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
              activeTab === "pending" ? "bg-white/20 text-white" : "bg-ui-subtle text-ui-body border border-ui-border"
            }`}
          >
            {orders.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className={`flex items-center justify-center gap-2 px-3 sm:px-4 py-2 flex-1 lg:flex-initial text-xs font-bold rounded-lg transition ${
            activeTab === "history"
              ? "bg-ui-accent text-ui-accent-ink shadow"
              : "text-ui-body hover:text-ui-ink hover:bg-ui-card"
          }`}
        >
          <History className="w-4 h-4 shrink-0" />
          <span>Department Order History</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
              activeTab === "history" ? "bg-white/20 text-white" : "bg-ui-subtle text-ui-body border border-ui-border"
            }`}
          >
            {historyOrders.length}
          </span>
        </button>
      </div>

      {/* Loading State */}
      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-ui-subtle border border-ui-border animate-pulse" />
          ))}
        </div>
      ) : currentList.length === 0 ? (
        /* Empty State */
        <EmptyState
          icon={Inbox}
          title={activeTab === "pending" ? "All caught up!" : "No department orders yet"}
          description={
            activeTab === "pending"
              ? "There are no orders pending approval for your department right now."
              : "No orders have been placed in your department yet."
          }
          className="bg-ui-card rounded-xl border border-ui-border p-8 sm:p-16 shadow-sm"
        />
      ) : (
        /* Orders List */
        <div className="space-y-3">
          {currentList.map((order) => {
            const isExpanded = expandedOrderId === order.id;
            const isProcessing = processingIds.has(order.id);

            return (
              <div
                key={order.id}
                data-testid={`approval-card-${order.id}`}
                className="bg-ui-card rounded-xl border border-ui-border shadow-sm overflow-hidden transition-all hover:border-ui-accent/40"
              >
                <div className="p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
                  {/* Order Info */}
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleExpand(order.id)}
                      className="text-ui-muted hover:text-ui-ink p-1 shrink-0"
                      aria-label={isExpanded ? "Collapse details" : "Expand details"}
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </button>

                    {/* Order Reference */}
                    <div className="min-w-0">
                      <span className="font-mono text-xs font-bold text-ui-ink block break-all">
                        {order.orderNumber || `#${order.id.slice(0, 8)}`}
                      </span>
                      <span className="text-[10px] text-ui-muted font-mono">
                        ID: {order.id.slice(0, 8)}
                      </span>
                    </div>

                    {/* Requester */}
                    <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                      <User className="w-3.5 h-3.5 text-ui-muted shrink-0" />
                      <div className="min-w-0">
                        <span className="text-xs font-semibold text-ui-body block truncate">
                          {order.userName || order.userId}
                        </span>
                        {order.userEmail && (
                          <span className="text-[10px] text-ui-muted block truncate">{order.userEmail}</span>
                        )}
                      </div>
                    </div>

                    {/* Department */}
                    <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                      <Building2 className="w-3.5 h-3.5 text-ui-muted shrink-0" />
                      <span className="text-xs text-ui-body break-words">
                        {order.departmentName || order.departmentId}
                      </span>
                    </div>

                    {/* Status Badge */}
                    <div className="shrink-0"><StatusBadge status={order.status} /></div>

                    {/* Total */}
                    <div className="shrink-0">
                      <span className="text-[10px] text-ui-muted font-medium block">Total</span>
                      <span className="text-sm font-black text-ui-ink tabular-nums">
                        {formatCurrency(order.totalCents)}
                      </span>
                    </div>

                    {/* Date */}
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Clock className="w-3.5 h-3.5 text-ui-muted shrink-0" />
                      <span className="text-[10px] text-ui-muted">
                        {formatDate(order.createdAt)}
                      </span>
                    </div>
                  </div>

                  {/* Action Buttons for Pending Orders */}
                  {order.status === "PENDING_APPROVAL" && (
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full md:w-auto shrink-0">
                      <button
                        type="button"
                        data-testid={`approve-btn-${order.id}`}
                        onClick={() => handleDecision(order.id, "APPROVE")}
                        disabled={isProcessing}
                        className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition disabled:opacity-50"
                      >
                        {isProcessing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        Approve
                      </button>
                      <button
                        type="button"
                        data-testid={`reject-btn-${order.id}`}
                        onClick={() => openRejectModal(order)}
                        disabled={isProcessing}
                        className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg ui-badge-danger text-xs font-bold hover:opacity-90 transition disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>

                {/* Expanded Order Items */}
                {isExpanded && (
                  <div className="border-t border-ui-divider bg-ui-subtle px-3.5 sm:px-4 py-3 space-y-3">
                    {order.notes && order.notes.trim() && (
                      <div
                        data-testid={`order-notes-${order.id}`}
                        className="flex items-start gap-2.5 bg-ui-card rounded-lg border border-ui-border p-3"
                      >
                        <FileText className="w-4 h-4 text-ui-accent shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-ui-muted block mb-0.5">
                            Requisition Notes
                          </span>
                          <p className="text-xs text-ui-ink whitespace-pre-wrap break-words">
                            {order.notes.trim()}
                          </p>
                        </div>
                      </div>
                    )}
                    <div>
                      <h4 className="text-[10px] font-bold uppercase tracking-wider text-ui-muted mb-2">
                        Order Items ({order.items?.length || 0})
                      </h4>
                      {order.items && order.items.length > 0 ? (
                        <div className="space-y-2">
                          {order.items.map((item) => (
                            <div
                              key={item.id}
                              className="flex flex-wrap sm:flex-nowrap items-center gap-3 bg-ui-card rounded-lg border border-ui-border p-3"
                            >
                              <div className="w-8 h-8 rounded-lg bg-ui-image flex items-center justify-center shrink-0">
                                <Package className="w-4 h-4 text-ui-muted" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <span className="text-xs font-semibold text-ui-ink block truncate">
                                  {item.productName || item.productId}
                                </span>
                                <span className="text-[10px] text-ui-muted">
                                  Qty: {item.quantity} × {formatCurrency(item.unitPriceCents)}
                                </span>
                              </div>
                              <span className="text-xs font-bold text-ui-ink tabular-nums shrink-0 ml-auto">
                                {formatCurrency(item.quantity * item.unitPriceCents)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-ui-muted">No item details available.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal for Entering Rejection Reason */}
      {rejectingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-ui-card rounded-2xl border border-ui-border max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-ui-divider">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg ui-badge-danger flex items-center justify-center shrink-0">
                  <XCircle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-sm text-ui-ink">Reject Order Requisition</h3>
                  <p className="text-xs text-ui-muted truncate">
                    Order {rejectingOrder.orderNumber || `#${rejectingOrder.id.slice(0, 8)}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRejectingOrder(null)}
                className="text-ui-muted hover:text-ui-ink p-1 shrink-0"
              >
                ✕
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-ui-body mb-1.5">
                Rejection Reason / Comment <span className="text-rose-500">*</span>
              </label>
              <textarea
                value={rejectionReason}
                onChange={(e) => {
                  setRejectionReason(e.target.value);
                  if (rejectionError) setRejectionError(null);
                }}
                placeholder="Explain why this requisition is being rejected (required by policy)..."
                rows={3}
                className="w-full p-2.5 rounded-lg border border-ui-border bg-ui-subtle text-ui-ink text-xs focus:ring-2 focus:ring-rose-500 focus:bg-ui-card focus:outline-none"
                autoFocus
              />
              {rejectionError && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1 font-medium break-words">{rejectionError}</p>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-ui-divider">
              <button
                type="button"
                onClick={() => setRejectingOrder(null)}
                className="w-full sm:w-auto px-3.5 py-2 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmRejection}
                className="w-full sm:w-auto px-4 py-2 rounded-lg bg-rose-600 text-xs font-bold text-white hover:bg-rose-700 transition"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
