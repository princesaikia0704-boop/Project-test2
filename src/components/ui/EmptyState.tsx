import React from "react";
import { cn } from "@/lib/utils";
import { PackageSearch, type LucideIcon } from "lucide-react";

interface EmptyStateProps {
  /** The icon to display — defaults to PackageSearch */
  icon?: LucideIcon;
  title: string;
  description?: string;
  /** Optional action button */
  action?: {
    label: string;
    onClick: () => void;
  };
  className?: string;
}

/**
 * Generic empty-state placeholder rendered when a list or table has no items.
 * Accepts a custom icon, title, description, and optional CTA button.
 */
export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon = PackageSearch,
  title,
  description,
  action,
  className,
}) => {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center py-10 sm:py-16 px-4 sm:px-6 space-y-4",
        className
      )}
    >
      <div className="w-16 h-16 bg-ui-subtle border border-ui-divider rounded-2xl flex items-center justify-center">
        <Icon className="w-8 h-8 text-ui-muted" />
      </div>

      <div className="space-y-1">
        <p className="text-sm font-semibold text-ui-ink">{title}</p>
        {description && (
          <p className="text-xs text-ui-muted max-w-xs">{description}</p>
        )}
      </div>

      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-2 px-4 py-2 bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink text-xs font-semibold rounded-lg transition-colors shadow-sm"
        >
          {action.label}
        </button>
      )}
    </div>
  );
};
