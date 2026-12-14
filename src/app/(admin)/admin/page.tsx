"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { formatCurrency } from "@/lib/utils";
import {
  ShoppingCart,
  Clock,
  IndianRupee,
  AlertTriangle,
  RefreshCw,
  TrendingUp,
  ArrowRight,
  BarChart3,
  Download,
  AlertCircle,
} from "lucide-react";

interface KpiData {
  monthlyOrderVolume: number;
  totalOrderVolume: number;
  pendingApprovalsCount: number;
  spendMtdCents: number;
  totalSpendCents: number;
  lowStockAlertCount: number;
}

interface KpiCardItem {
  label: string;
  value: string;
  periodBadge?: string;
  icon: React.ReactNode;
  color: string;
  iconBg: string;
  trend?: React.ReactNode;
  highlight?: boolean;
  href?: string;
}

const DEFAULT_KPIS: KpiData = {
  monthlyOrderVolume: 0,
  totalOrderVolume: 0,
  pendingApprovalsCount: 0,
  spendMtdCents: 0,
  totalSpendCents: 0,
  lowStockAlertCount: 0,
};

export default function AdminDashboardPage() {
  const [kpis, setKpis] = useState<KpiData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [systemStatus, setSystemStatus] = useState<"healthy" | "degraded" | "checking">("checking");
  const [userRole, setUserRole] = useState<"ADMIN" | "MANAGER" | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.authenticated) return;
        const role = data.user?.role;
        if (role === "ADMIN" || role === "MANAGER") {
          setUserRole(role);
        }
      })
      .catch(() => {
        // Ignore transient role fetch failure; defaults to restricted quick actions
      });
    return () => {
      active = false;
    };
  }, []);

  const checkHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/health");
      if (res.ok) setSystemStatus("healthy");
      else setSystemStatus("degraded");
    } catch {
      setSystemStatus("degraded");
    }
  }, []);

  const fetchKpis = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      else setIsRefreshing(true);

      try {
        const tzOffset = new Date().getTimezoneOffset();
        const res = await fetch(`/api/admin/kpis?tzOffset=${tzOffset}`);
        if (res.ok) {
          const data = await res.json();
          setKpis({
            monthlyOrderVolume: data.monthlyOrderVolume ?? 0,
            totalOrderVolume: data.totalOrderVolume ?? 0,
            pendingApprovalsCount: data.pendingApprovalsCount ?? 0,
            spendMtdCents: data.spendMtdCents ?? 0,
            totalSpendCents: data.totalSpendCents ?? 0,
            lowStockAlertCount: data.lowStockAlertCount ?? 0,
          });
          setError(null);
          setLastRefresh(new Date());
        } else {
          const errData = await res.json().catch(() => ({}));
          setError(
            errData.message ||
              `Could not load live metrics (${res.status} ${res.statusText}). Displaying baseline data.`
          );
        }
      } catch (err: unknown) {
        setError(
          err instanceof Error
            ? err.message
            : "Network error loading dashboard metrics."
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    []
  );

  // Initial fetch
  useEffect(() => {
    fetchKpis();
    checkHealth();
  }, [fetchKpis, checkHealth]);

  // Auto-refresh every 30 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      fetchKpis(true);
      checkHealth();
    }, 30_000);
    return () => clearInterval(interval);
  }, [fetchKpis, checkHealth]);

  // Baseline data ensures cards never vanish from UI even if loading or during error
  const activeKpis = kpis || DEFAULT_KPIS;
  const currentMonthLabel = new Date().toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });

  const kpiCards: KpiCardItem[] = [
    {
      label: "Monthly Orders (MTD)",
      value: activeKpis.monthlyOrderVolume.toLocaleString(),
      periodBadge: currentMonthLabel,
      icon: <ShoppingCart className="w-5 h-5" />,
      color: "bg-ui-accent-soft/75 text-ui-accent-soft-ink border-ui-accent-soft-border",
      iconBg: "bg-ui-card/80 border border-ui-accent-soft-border",
      trend: <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />,
    },
    {
      label: "Pending Approvals",
      value: activeKpis.pendingApprovalsCount.toLocaleString(),
      icon: <Clock className="w-5 h-5" />,
      color:
        activeKpis.pendingApprovalsCount > 0
          ? "ui-badge-warning"
          : "bg-ui-card text-ui-body border-ui-border",
      iconBg: "bg-ui-card/80 border border-ui-border",
      highlight: activeKpis.pendingApprovalsCount > 0,
      href: "/admin/approvals",
    },
    {
      label: "Monthly Billing (MTD)",
      value: formatCurrency(activeKpis.spendMtdCents),
      periodBadge: currentMonthLabel,
      icon: <IndianRupee className="w-5 h-5" />,
      color: "ui-badge-success",
      iconBg: "bg-ui-card/80 border border-ui-border",
    },
    {
      label: "Low Stock Alerts",
      value: activeKpis.lowStockAlertCount.toLocaleString(),
      icon: <AlertTriangle className="w-5 h-5" />,
      color:
        activeKpis.lowStockAlertCount > 0
          ? "ui-badge-danger"
          : "bg-ui-card text-ui-body border-ui-border",
      iconBg: "bg-ui-card/80 border border-ui-border",
      highlight: activeKpis.lowStockAlertCount > 0,
      ...(userRole === "ADMIN" ? { href: "/admin/catalog" } : {}),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-ui-border pb-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-ui-ink">Admin Dashboard</h1>
          <p className="text-xs text-ui-muted mt-0.5">
            Corporate Office Store — Key Performance Indicators
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {lastRefresh && (
            <span className="text-[10px] text-ui-muted">
              Updated {lastRefresh.toLocaleTimeString()}
            </span>
          )}
          <a
            href="/api/admin/billing/export"
            download
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg ui-badge-success text-xs font-semibold hover:opacity-90 transition shadow-sm"
            title="Download billing and cost sheet Excel/CSV"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Billing Sheet</span>
          </a>
          <button
            type="button"
            data-testid="kpi-refresh-btn"
            onClick={() => {
              fetchKpis(true);
              checkHealth();
            }}
            disabled={isRefreshing}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition disabled:opacity-50 shadow-sm"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>
      </div>

      {/* Error Alert Banner */}
      {error && (
        <div className="p-3 ui-badge-warning rounded-xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchKpis(true)}
            className="underline font-bold hover:opacity-80 shrink-0 self-end sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {/* KPI Cards (Always Rendered) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {isLoading && !kpis
          ? Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-32 rounded-xl bg-ui-subtle border border-ui-border animate-pulse"
              />
            ))
          : kpiCards.map((card) => {
              const cardClassName = `min-w-0 rounded-xl border p-4 sm:p-5 shadow-sm transition hover:shadow-md ${card.color} ${
                card.highlight ? "ring-2 ring-offset-1 dark:ring-offset-slate-950 ring-current/20" : ""
              }`;
              const cardTestId = `kpi-card-${card.label.toLowerCase().replace(/[\s()]/g, "-")}`;
              const cardInner = (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${card.iconBg}`}
                    >
                      {card.icon}
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      {card.periodBadge && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-ui-card/80 border border-current/20 opacity-85 whitespace-nowrap">
                          {card.periodBadge}
                        </span>
                      )}
                      {card.trend && (
                        <div className="flex items-center gap-1 text-[10px] font-semibold shrink-0">
                          {card.trend}
                        </div>
                      )}
                      {card.href && (
                        <ArrowRight className="w-4 h-4 opacity-50 shrink-0" />
                      )}
                    </div>
                  </div>
                  <div className="mt-3 min-w-0">
                    <span className="block text-2xl font-black tabular-nums break-words">{card.value}</span>
                    <p className="text-xs font-medium mt-0.5 opacity-80 break-words">
                      {card.label}
                    </p>
                  </div>
                </>
              );

              return card.href ? (
                <Link
                  key={card.label}
                  href={card.href}
                  data-testid={cardTestId}
                  className={cardClassName}
                >
                  {cardInner}
                </Link>
              ) : (
                <div
                  key={card.label}
                  data-testid={cardTestId}
                  className={cardClassName}
                >
                  {cardInner}
                </div>
              );
            })}
      </div>

      {/* Quick Actions */}
      <div className={`grid grid-cols-1 ${userRole === "ADMIN" ? "lg:grid-cols-3" : "sm:grid-cols-2"} gap-4`}>
        <Link
          href="/admin/approvals"
          data-testid="quick-action-approvals"
          className="flex items-center gap-3.5 sm:gap-4 p-3.5 sm:p-4 rounded-xl border border-ui-border bg-ui-card shadow-sm hover:shadow-md hover:border-ui-accent/40 transition group min-w-0"
        >
          <div className="w-10 h-10 rounded-lg ui-badge-warning flex items-center justify-center shrink-0 group-hover:scale-110 transition">
            <Clock className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-bold text-ui-ink truncate">Review Approvals</h3>
            <p className="text-xs text-ui-muted break-words">
              {activeKpis.pendingApprovalsCount} orders pending review
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-ui-muted shrink-0 group-hover:translate-x-1 transition" />
        </Link>

        {userRole === "ADMIN" && (
          <Link
            href="/admin/catalog"
            data-testid="quick-action-catalog"
            className="flex items-center gap-3.5 sm:gap-4 p-3.5 sm:p-4 rounded-xl border border-ui-border bg-ui-card shadow-sm hover:shadow-md hover:border-ui-accent/40 transition group min-w-0"
          >
            <div className="w-10 h-10 rounded-lg bg-ui-accent-soft border border-ui-accent-soft-border flex items-center justify-center shrink-0 text-ui-accent-soft-ink group-hover:scale-110 transition">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-bold text-ui-ink truncate">Manage Catalog</h3>
              <p className="text-xs text-ui-muted break-words">Products, categories & stock</p>
            </div>
            <ArrowRight className="w-4 h-4 text-ui-muted shrink-0 group-hover:translate-x-1 transition" />
          </Link>
        )}

        <Link
          href="/admin/settings"
          data-testid="quick-action-settings"
          className="flex items-center gap-3.5 sm:gap-4 p-3.5 sm:p-4 rounded-xl border border-ui-border bg-ui-card shadow-sm hover:shadow-md hover:border-ui-accent/40 transition group min-w-0"
        >
          <div className="w-10 h-10 rounded-lg bg-ui-subtle border border-ui-divider flex items-center justify-center shrink-0 text-ui-body group-hover:scale-110 transition">
            <IndianRupee className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-bold text-ui-ink truncate">Store Settings</h3>
            <p className="text-xs text-ui-muted break-words">Rules, approvals & branding</p>
          </div>
          <ArrowRight className="w-4 h-4 text-ui-muted shrink-0 group-hover:translate-x-1 transition" />
        </Link>
      </div>

      {/* System Status */}
      <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm">
        <div className="p-4 border-b border-ui-divider flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-ui-ink">System Overview</h2>
            <p className="text-[11px] text-ui-muted">Overall cumulative totals across all time</p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-[10px] font-semibold px-2.5 py-1 rounded-full self-start sm:self-auto shrink-0 ${
              systemStatus === "healthy"
                ? "ui-badge-success"
                : systemStatus === "degraded"
                ? "ui-badge-danger"
                : "ui-badge-neutral"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                systemStatus === "healthy"
                  ? "bg-emerald-500 animate-pulse"
                  : systemStatus === "degraded"
                  ? "bg-rose-500"
                  : "bg-slate-400"
              }`}
            />
            {systemStatus === "healthy"
              ? "All Systems Operational"
              : systemStatus === "degraded"
              ? "Service Disrupted"
              : "Checking Systems..."}
          </span>
        </div>
        <div className="p-4 sm:p-6 text-center text-ui-muted">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 text-left">
            <div className="p-3 bg-ui-subtle border border-ui-divider rounded-lg min-w-0">
              <span className="text-[10px] text-ui-muted font-medium block">Total Orders (All-Time)</span>
              <span className="text-base sm:text-lg font-black text-ui-ink tabular-nums break-words block">
                {activeKpis.totalOrderVolume.toLocaleString()}
              </span>
            </div>
            <div className="p-3 bg-ui-subtle border border-ui-divider rounded-lg min-w-0">
              <span className="text-[10px] text-ui-muted font-medium block">Total Expenditure (All-Time)</span>
              <span className="text-base sm:text-lg font-black text-ui-ink tabular-nums break-words block">
                {formatCurrency(activeKpis.totalSpendCents)}
              </span>
            </div>
            <div className="p-3 bg-ui-subtle border border-ui-divider rounded-lg min-w-0">
              <span className="text-[10px] text-ui-muted font-medium block">Awaiting Review</span>
              <span className="text-base sm:text-lg font-black text-ui-ink tabular-nums break-words block">
                {activeKpis.pendingApprovalsCount}
              </span>
            </div>
            <div className="p-3 bg-ui-subtle border border-ui-divider rounded-lg min-w-0">
              <span className="text-[10px] text-ui-muted font-medium block">Low Stock Items</span>
              <span className="text-base sm:text-lg font-black text-ui-ink tabular-nums break-words block">
                {activeKpis.lowStockAlertCount}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
