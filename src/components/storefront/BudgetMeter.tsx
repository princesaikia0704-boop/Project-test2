"use client";

import React from "react";
import { formatCurrency, calculateBudgetZone, BudgetZone } from "@/lib/utils";
import { AlertTriangle, CheckCircle2, AlertOctagon, TrendingUp } from "lucide-react";

export interface BudgetMeterProps {
  totalCents: number;
  remainingCents: number;
  cartTotalCents: number;
  className?: string;
  showDetails?: boolean;
}

export const BudgetMeter: React.FC<BudgetMeterProps> = ({
  totalCents,
  remainingCents,
  cartTotalCents,
  className = "",
  showDetails = true,
}) => {
  const { zone, ratio, projectedRemainingCents } = calculateBudgetZone(
    totalCents,
    remainingCents,
    cartTotalCents
  );

  const percentageSpent = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  const baseSpentCents = Math.max(0, totalCents - remainingCents);
  const basePercent =
    totalCents > 0
      ? Math.min(100, Math.round((baseSpentCents / totalCents) * 100))
      : 0;
  const cartPercent =
    totalCents > 0
      ? Math.min(
          100 - basePercent,
          Math.round((cartTotalCents / totalCents) * 100)
        )
      : 100;

  const zoneConfigs: Record<
    BudgetZone,
    {
      badge: string;
      label: string;
      barColor: string;
      cartBarColor: string;
      textColor: string;
      bgColor: string;
      borderColor: string;
      icon: React.ReactNode;
    }
  > = {
    GREEN: {
      badge: "Healthy (<70%)",
      label: "Within Budget",
      barColor: "bg-emerald-500",
      cartBarColor: "bg-emerald-300 dark:bg-emerald-400/70",
      textColor: "text-emerald-700 dark:text-emerald-300",
      bgColor: "bg-emerald-50 dark:bg-emerald-950/40",
      borderColor: "border-emerald-200 dark:border-emerald-800/80",
      icon: <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
    },
    AMBER: {
      badge: "Caution (70-90%)",
      label: "Approaching Limit",
      barColor: "bg-amber-500",
      cartBarColor: "bg-amber-300 dark:bg-amber-400/70",
      textColor: "text-amber-800 dark:text-amber-300",
      bgColor: "bg-amber-50 dark:bg-amber-950/40",
      borderColor: "border-amber-200 dark:border-amber-800/80",
      icon: <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
    },
    RED: {
      badge: "Critical (>90%)",
      label: projectedRemainingCents < 0 ? "Budget Overdraft" : "Budget Warning",
      barColor: "bg-red-500",
      cartBarColor: "bg-red-300 dark:bg-rose-400/70",
      textColor: "text-red-700 dark:text-rose-300",
      bgColor: "bg-red-50 dark:bg-rose-950/40",
      borderColor: "border-red-200 dark:border-rose-800/80",
      icon: <AlertOctagon className="w-4 h-4 text-red-600 dark:text-rose-400" />,
    },
  };

  const currentZone = zoneConfigs[zone];

  return (
    <div
      data-testid="budget-meter"
      data-zone={zone}
      className={`rounded-xl border p-4 transition-all duration-200 ${currentZone.bgColor} ${currentZone.borderColor} ${className}`}
    >
      {/* Header with Zone Badge */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5 font-medium text-sm text-slate-800 dark:text-slate-100">
          <TrendingUp className="w-4 h-4 text-slate-600 dark:text-slate-300" />
          <span>Department Budget Meter</span>
        </div>
        <div
          data-testid="budget-zone-badge"
          className={`flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${currentZone.bgColor} ${currentZone.borderColor} ${currentZone.textColor}`}
        >
          {currentZone.icon}
          <span>{currentZone.label}</span>
        </div>
      </div>

      {/* Progress Bar with Base + Cart Segments */}
      <div className="space-y-1.5 mb-3">
        <div
          role="progressbar"
          aria-valuenow={percentageSpent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Department Budget Utilization"
          className="relative w-full h-3 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden flex"
        >
          {/* Baseline committed spend */}
          <div
            style={{ width: `${basePercent}%` }}
            className={`h-full ${currentZone.barColor} transition-all duration-300`}
            title={`Committed: ${formatCurrency(baseSpentCents)}`}
          />
          {/* In-cart pending spend */}
          {cartTotalCents > 0 && (
            <div
              style={{ width: `${cartPercent}%` }}
              className={`h-full ${currentZone.cartBarColor} animate-pulse transition-all duration-300`}
              title={`Cart Addition: ${formatCurrency(cartTotalCents)}`}
            />
          )}
        </div>

        {/* Utilization percentage label */}
        <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 font-medium">
          <span>{percentageSpent}% utilized</span>
          <span>{100 - percentageSpent}% available</span>
        </div>
      </div>

      {/* Financial Details Grid */}
      {showDetails && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-700/60 text-xs">
          <div>
            <span className="text-slate-500 dark:text-slate-400 block">Total Budget</span>
            <span className="font-semibold text-slate-800 dark:text-slate-100">{formatCurrency(totalCents)}</span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400 block">Current Remaining</span>
            <span className="font-semibold text-slate-800 dark:text-slate-100">{formatCurrency(remainingCents)}</span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400 block">Cart Total</span>
            <span className="font-semibold text-indigo-600 dark:text-indigo-400">+{formatCurrency(cartTotalCents)}</span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400 block">Projected Balance</span>
            <span
              className={`font-bold ${
                projectedRemainingCents < 0 ? "text-red-600 dark:text-rose-400 underline" : currentZone.textColor
              }`}
            >
              {formatCurrency(projectedRemainingCents)}
            </span>
          </div>
        </div>
      )}

      {/* Overdraft Alert Banner */}
      {projectedRemainingCents < 0 && (
        <div className="mt-2.5 p-2 bg-red-100/80 dark:bg-rose-950/70 border border-red-300 dark:border-rose-800 rounded text-xs text-red-800 dark:text-rose-200 font-medium flex items-center gap-1.5">
          <AlertOctagon className="w-4 h-4 shrink-0 text-red-600 dark:text-rose-400" />
          <span>
            Cart total exceeds remaining funds by {formatCurrency(Math.abs(projectedRemainingCents))}. Order will fail checkout.
          </span>
        </div>
      )}
    </div>
  );
};
