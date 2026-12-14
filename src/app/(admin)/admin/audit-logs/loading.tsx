import React from "react";

/** Loading skeleton for the audit logs page. */
export default function AuditLogsLoading() {
  return (
    <div className="p-2 sm:p-6 space-y-5 animate-pulse">
      <div className="h-7 w-32 bg-slate-200 dark:bg-slate-700 rounded-lg" />

      {/* Filter bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="h-9 flex-1 bg-slate-100 dark:bg-slate-800 rounded-lg" />
        <div className="h-9 w-full sm:w-36 bg-slate-100 dark:bg-slate-800 rounded-lg" />
        <div className="h-9 w-full sm:w-24 bg-slate-100 dark:bg-slate-800 rounded-lg" />
      </div>

      {/* Log table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="px-3 sm:px-4 py-3 border-b border-slate-50 dark:border-slate-800/60 flex items-center gap-2 sm:gap-4">
            <div className="h-3 w-20 sm:w-24 bg-slate-100 dark:bg-slate-800 rounded shrink-0" />
            <div className="h-5 w-16 bg-slate-200 dark:bg-slate-700 rounded-full shrink-0" />
            <div className="h-3 flex-1 min-w-0 bg-slate-100 dark:bg-slate-800 rounded" />
            <div className="h-3 w-16 sm:w-28 bg-slate-100 dark:bg-slate-800 rounded shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}
