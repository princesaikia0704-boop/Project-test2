import React from "react";
import { cn } from "@/lib/utils";
import { Clock, CheckCircle2, XCircle, Truck, Ban, HelpCircle } from "lucide-react";

export type OrderStatus =
  | "PENDING"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED"
  | "FULFILLED";

interface StatusBadgeProps {
  status: OrderStatus | string;
  className?: string;
  showIcon?: boolean;
}

interface StatusDetails {
  label: string;
  classes: string;
  icon: React.ComponentType<{ className?: string }>;
  testId: string;
}

const STATUS_CONFIG: Record<string, StatusDetails> = {
  PENDING: {
    label: "Pending",
    classes: "ui-badge-pending",
    icon: Clock,
    testId: "status-chip-pending",
  },
  PENDING_APPROVAL: {
    label: "Pending Approval",
    classes: "ui-badge-pending",
    icon: Clock,
    testId: "status-chip-pending",
  },
  APPROVED: {
    label: "Approved",
    classes: "ui-badge-success",
    icon: CheckCircle2,
    testId: "status-chip-approved",
  },
  REJECTED: {
    label: "Rejected",
    classes: "ui-badge-danger",
    icon: XCircle,
    testId: "status-chip-rejected",
  },
  CANCELLED: {
    label: "Cancelled",
    classes: "ui-badge-neutral",
    icon: Ban,
    testId: "status-chip-cancelled",
  },
  FULFILLED: {
    label: "Fulfilled",
    classes: "ui-badge-success",
    icon: Truck,
    testId: "status-chip-fulfilled",
  },
};

/**
 * Renders a standardized, accessible pill badge for order and entity statuses.
 * Includes status icon, theme-adaptive color styling, and automated test-id attributes.
 */
export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  className,
  showIcon = true,
}) => {
  const normalizedKey = status?.toUpperCase() ?? "";
  const config = STATUS_CONFIG[normalizedKey] ?? {
    label: status ?? "Unknown",
    classes: "ui-badge-neutral",
    icon: HelpCircle,
    testId: `status-chip-${normalizedKey.toLowerCase() || "unknown"}`,
  };

  const Icon = config.icon;

  return (
    <span
      data-testid={config.testId}
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap",
        config.classes,
        className
      )}
    >
      {showIcon && <Icon className="w-3.5 h-3.5" />}
      {config.label}
    </span>
  );
};
