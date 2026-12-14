"use client";

import { useState, useEffect, useCallback } from "react";
import { formatDate } from "@/lib/utils";
import {
  RefreshCw,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Filter,
  Calendar,
  User,
  ArrowRight,
  FileText,
} from "lucide-react";

interface AuditLog {
  id: string;
  adminUserId: string;
  adminUserName?: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  createdAt: string;
}

const ACTION_TYPES = [
  "ALL",
  "CREATE",
  "UPDATE",
  "DELETE",
  "APPROVE",
  "REJECT",
  "STOCK_ADJUST",
  "CONFIG_UPDATE",
];

const ENTITY_TYPES = [
  "ALL",
  "PRODUCT",
  "CATEGORY",
  "ORDER",
  "DEPARTMENT_BUDGET",
  "STORE_SETTINGS",
  "USER",
];

const ACTION_COLORS: Record<string, string> = {
  CREATE: "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800",
  UPDATE: "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800",
  DELETE: "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800",
  APPROVE: "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800",
  REJECT: "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800",
  STOCK_ADJUST: "bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800",
  CONFIG_UPDATE: "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800",
};

const PAGE_SIZE = 20;

export default function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Filters
  const [actionFilter, setActionFilter] = useState("ALL");
  const [entityFilter, setEntityFilter] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const fetchLogs = useCallback(
    async (page = 1) => {
      setIsLoading(true);
      try {
        const params = new URLSearchParams();
        params.set("page", String(page));
        params.set("limit", String(PAGE_SIZE));
        if (actionFilter !== "ALL") params.set("action", actionFilter);
        if (entityFilter !== "ALL") params.set("entityType", entityFilter);
        if (dateFrom) params.set("from", dateFrom);
        if (dateTo) params.set("to", dateTo);

        const res = await fetch(`/api/admin/audit-logs?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setLogs(data.logs || []);
          setTotalCount(data.total ?? data.count ?? (data.logs?.length || 0));
          setCurrentPage(page);
          setErrorMessage(null);
        } else if (res.status === 403) {
          setErrorMessage(
            "Access Restricted: Audit logs require Administrator permissions."
          );
          setLogs([]);
          setTotalCount(0);
        } else {
          setErrorMessage("Failed to load audit logs. Please try again.");
        }
      } catch (err) {
        console.error("Failed to fetch audit logs", err);
        setErrorMessage("Network error occurred while fetching audit logs.");
      } finally {
        setIsLoading(false);
      }
    },
    [actionFilter, entityFilter, dateFrom, dateTo]
  );

  // Fetch on filter change
  useEffect(() => {
    fetchLogs(1);
  }, [fetchLogs]);

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  const toggleExpand = (logId: string) => {
    setExpandedLogId((prev) => (prev === logId ? null : logId));
  };

  const renderJsonDiff = (
    oldValRaw: unknown,
    newValRaw: unknown
  ) => {
    let oldVal = oldValRaw;
    let newVal = newValRaw;
    if (typeof oldVal === "string") {
      try {
        oldVal = JSON.parse(oldVal);
      } catch {}
    }
    if (typeof newVal === "string") {
      try {
        newVal = JSON.parse(newVal);
      } catch {}
    }

    if (!oldVal && !newVal) {
      return <p className="text-xs text-slate-400 italic">No change data recorded.</p>;
    }

    const isOldObj = typeof oldVal === "object" && oldVal !== null;
    const isNewObj = typeof newVal === "object" && newVal !== null;

    if (!isOldObj && !isNewObj) {
      return (
        <div className="text-xs">
          <span className="text-rose-600 dark:text-rose-400 line-through mr-2">{String(oldVal ?? "—")}</span>
          <ArrowRight className="inline w-3 h-3 text-slate-400 mr-2" />
          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{String(newVal ?? "—")}</span>
        </div>
      );
    }

    const oldObj = isOldObj ? (oldVal as Record<string, unknown>) : null;
    const newObj = isNewObj ? (newVal as Record<string, unknown>) : null;

    const allKeys = new Set([
      ...(oldObj ? Object.keys(oldObj) : []),
      ...(newObj ? Object.keys(newObj) : []),
    ]);

    return (
      <div className="space-y-1.5">
        {Array.from(allKeys).map((key) => {
          const oldV = oldObj ? oldObj[key] : undefined;
          const newV = newObj ? newObj[key] : undefined;
          const changed = JSON.stringify(oldV) !== JSON.stringify(newV);

          return (
            <div
              key={key}
              className={`flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-2 text-xs px-2 py-1.5 rounded ${
                changed ? "bg-amber-50/70 dark:bg-amber-950/35" : ""
              }`}
            >
              <span className="font-mono font-semibold text-slate-500 dark:text-slate-400 sm:min-w-[120px] shrink-0 break-all">
                {key}:
              </span>
              {changed ? (
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  <span className="text-rose-600 dark:text-rose-400 line-through break-all">
                    {oldV !== undefined ? (typeof oldV === "object" ? JSON.stringify(oldV) : String(oldV)) : "—"}
                  </span>
                  <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold break-all">
                    {newV !== undefined ? (typeof newV === "object" ? JSON.stringify(newV) : String(newV)) : "—"}
                  </span>
                </div>
              ) : (
                <span className="text-slate-500 dark:text-slate-400 break-all">
                  {JSON.stringify(newV ?? oldV)}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-ui-border pb-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-ui-ink">Audit Logs</h1>
          <p className="text-xs text-ui-muted mt-0.5">
            Immutable record of all administrative actions and system changes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <span className="text-xs text-ui-muted">{totalCount.toLocaleString()} total entries</span>
          <button
            type="button"
            data-testid="audit-refresh-btn"
            onClick={() => fetchLogs(currentPage)}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition disabled:opacity-50 shadow-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm p-4">
        <div className="flex items-center gap-2 mb-3">
          <Filter className="w-4 h-4 text-ui-muted" />
          <span className="text-xs font-bold text-ui-ink">Filters</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Action Type Filter */}
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-ui-muted block mb-1">
              Action Type
            </label>
            <select
              data-testid="filter-action"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="w-full py-2 px-3 rounded-lg border border-ui-border text-xs bg-ui-subtle text-ui-ink focus:outline-none focus:ring-2 focus:ring-ui-accent"
            >
              {ACTION_TYPES.map((action) => (
                <option key={action} value={action}>
                  {action === "ALL" ? "All Actions" : action.replace("_", " ")}
                </option>
              ))}
            </select>
          </div>

          {/* Entity Type Filter */}
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-ui-muted block mb-1">
              Entity Type
            </label>
            <select
              data-testid="filter-entity"
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className="w-full py-2 px-3 rounded-lg border border-ui-border text-xs bg-ui-subtle text-ui-ink focus:outline-none focus:ring-2 focus:ring-ui-accent"
            >
              {ENTITY_TYPES.map((entity) => (
                <option key={entity} value={entity}>
                  {entity === "ALL" ? "All Entities" : entity.replace("_", " ")}
                </option>
              ))}
            </select>
          </div>

          {/* Date From */}
          <div className="min-w-0">
            <label className="text-[10px] font-bold uppercase tracking-wider text-ui-muted block mb-1">
              From Date
            </label>
            <div className="relative min-w-0">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ui-muted pointer-events-none" />
              <input
                type="date"
                data-testid="filter-date-from"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full min-w-0 max-w-full py-2 pl-9 pr-3 rounded-lg border border-ui-border bg-ui-subtle text-ui-ink text-xs focus:outline-none focus:ring-2 focus:ring-ui-accent"
              />
            </div>
          </div>

          {/* Date To */}
          <div className="min-w-0">
            <label className="text-[10px] font-bold uppercase tracking-wider text-ui-muted block mb-1">
              To Date
            </label>
            <div className="relative min-w-0">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ui-muted pointer-events-none" />
              <input
                type="date"
                data-testid="filter-date-to"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-full min-w-0 max-w-full py-2 pl-9 pr-3 rounded-lg border border-ui-border bg-ui-subtle text-ui-ink text-xs focus:outline-none focus:ring-2 focus:ring-ui-accent"
              />
            </div>
          </div>
        </div>

        {/* Clear Filters */}
        {(actionFilter !== "ALL" || entityFilter !== "ALL" || dateFrom || dateTo) && (
          <button
            type="button"
            onClick={() => {
              setActionFilter("ALL");
              setEntityFilter("ALL");
              setDateFrom("");
              setDateTo("");
            }}
            className="mt-3 text-xs text-ui-muted hover:text-ui-ink underline transition"
          >
            Clear all filters
          </button>
        )}
      </div>

      {/* Access Restriction or Error Alert */}
      {errorMessage && (
        <div className="ui-badge-warning px-4 py-3 rounded-xl flex items-start sm:items-center justify-between gap-3 text-xs">
          <span className="min-w-0 break-words">{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="font-bold hover:opacity-80 shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* Audit Log Table */}
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-16 rounded-xl bg-ui-subtle border border-ui-border animate-pulse" />
          ))}
        </div>
      ) : logs.length === 0 ? (
        <div className="bg-ui-card rounded-xl border border-ui-border p-8 sm:p-16 text-center shadow-sm">
          <FileText className="w-16 h-16 mx-auto mb-4 text-ui-muted opacity-50" />
          <h3 className="text-base font-bold text-ui-ink mb-1">No audit logs found</h3>
          <p className="text-xs text-ui-muted">
            {actionFilter !== "ALL" || entityFilter !== "ALL" || dateFrom || dateTo
              ? "Try adjusting your filters to see more results."
              : "Administrative actions will appear here as they occur."}
          </p>
        </div>
      ) : (
        <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm overflow-hidden">
          {/* Desktop Table Header */}
          <div className="hidden lg:grid lg:grid-cols-[auto_1.2fr_1.1fr_0.9fr_1fr_0.9fr] gap-3 px-4 py-3 border-b border-ui-border bg-ui-subtle">
            <div className="w-6" />
            <span className="text-[10px] font-bold uppercase tracking-wider text-ui-muted">
              Timestamp
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-ui-muted">
              Admin User
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-ui-muted">
              Action
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-ui-muted">
              Entity Type
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-ui-muted">
              Entity ID
            </span>
          </div>

          {/* Log Rows */}
          {logs.map((log, index) => {
            const isExpanded = expandedLogId === log.id;
            const actionColor =
              ACTION_COLORS[log.action] || "ui-badge-neutral";

            return (
              <div key={`${log.id}-${index}`} data-testid={`audit-row-${log.id}`}>
                {/* Mobile & Tablet Card Row */}
                <div
                  className="lg:hidden p-3.5 space-y-2 border-b border-ui-divider hover:bg-ui-subtle/60 cursor-pointer"
                  onClick={() => toggleExpand(log.id)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border w-fit shrink-0 ${actionColor}`}
                      >
                        {log.action.replace("_", " ")}
                      </span>
                      <span className="text-xs font-medium text-ui-body truncate">
                        {log.entityType.replace("_", " ")}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="text-ui-muted shrink-0 p-0.5"
                      aria-label={isExpanded ? "Collapse log details" : "Expand log details"}
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <User className="w-3.5 h-3.5 text-ui-muted shrink-0" />
                      <span className="font-semibold text-ui-body truncate">
                        {log.adminUserName || log.adminUserId}
                      </span>
                    </div>
                    <span className="text-[11px] text-ui-muted font-mono shrink-0">
                      {formatDate(log.createdAt)}
                    </span>
                  </div>

                  <div className="text-[11px] text-ui-muted font-mono truncate">
                    Entity: {log.entityId}
                  </div>
                </div>

                {/* Desktop 6-Column Row */}
                <div
                  className="hidden lg:grid lg:grid-cols-[auto_1.2fr_1.1fr_0.9fr_1fr_0.9fr] gap-3 px-4 py-3 items-center border-b border-ui-divider hover:bg-ui-subtle/60 cursor-pointer"
                  onClick={() => toggleExpand(log.id)}
                >
                  <button
                    type="button"
                    className="text-ui-muted shrink-0"
                    aria-label={isExpanded ? "Collapse log details" : "Expand log details"}
                  >
                    {isExpanded ? (
                      <ChevronDown className="w-4 h-4" />
                    ) : (
                      <ChevronRight className="w-4 h-4" />
                    )}
                  </button>

                  <span className="text-[11px] text-ui-muted font-mono min-w-0 truncate">
                    {formatDate(log.createdAt)}
                  </span>

                  <div className="flex items-center gap-1.5 min-w-0">
                    <User className="w-3.5 h-3.5 text-ui-muted shrink-0" />
                    <span className="text-xs font-semibold text-ui-body truncate">
                      {log.adminUserName || log.adminUserId}
                    </span>
                  </div>

                  <div className="min-w-0">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border w-fit ${actionColor}`}
                    >
                      {log.action.replace("_", " ")}
                    </span>
                  </div>

                  <span className="text-xs text-ui-body min-w-0 truncate">
                    {log.entityType.replace("_", " ")}
                  </span>

                  <span className="text-xs text-ui-muted font-mono min-w-0 truncate">
                    {log.entityId.slice(0, 12)}…
                  </span>
                </div>

                {/* Expanded Diff View */}
                {isExpanded && (
                  <div className="border-b border-ui-divider bg-ui-subtle/50 px-3.5 sm:px-6 py-3 sm:py-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="min-w-0">
                        <h4 className="text-[10px] font-bold uppercase tracking-wider text-ui-muted mb-2">
                          Changes (Old → New)
                        </h4>
                        {renderJsonDiff(log.oldValue, log.newValue)}
                      </div>
                      <div className="space-y-2 min-w-0">
                        <h4 className="text-[10px] font-bold uppercase tracking-wider text-ui-muted mb-2">
                          Details
                        </h4>
                        <div className="text-xs space-y-1">
                          <p className="break-all">
                            <span className="text-ui-muted">Log ID:</span>{" "}
                            <span className="font-mono text-ui-body break-all">{log.id}</span>
                          </p>
                          <p className="break-all">
                            <span className="text-ui-muted">Full Entity ID:</span>{" "}
                            <span className="font-mono text-ui-body break-all">{log.entityId}</span>
                          </p>
                          <p className="break-words">
                            <span className="text-ui-muted">Timestamp:</span>{" "}
                            <span className="text-ui-body">
                              {new Date(log.createdAt).toISOString()}
                            </span>
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <span className="text-xs text-ui-muted">
            Page {currentPage} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="pagination-prev"
              onClick={() => fetchLogs(currentPage - 1)}
              disabled={currentPage <= 1 || isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Previous
            </button>
            <button
              type="button"
              data-testid="pagination-next"
              onClick={() => fetchLogs(currentPage + 1)}
              disabled={currentPage >= totalPages || isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
