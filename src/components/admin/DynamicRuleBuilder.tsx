"use client";

/**
 * Corporate Office Store - Dynamic Rule Builder Component
 * Admin configuration panel for managing store-wide settings:
 * auto-approval threshold, company name, brand color, and logo URL.
 */

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Settings,
  IndianRupee,
  Building2,
  Palette,
  ImageIcon,
  RotateCcw,
  Save,
  Check,
  Upload,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { sanitizeSafeUrl } from "@/lib/security/url";
import { useImageUpload } from "@/hooks/useImageUpload";

const BRAND_COLOR_PALETTE = [
  { name: "Navy", hex: "#0F172A" },
  { name: "Slate", hex: "#334155" },
  { name: "Indigo", hex: "#4F46E5" },
  { name: "Blue", hex: "#2563EB" },
  { name: "Sky", hex: "#0284C7" },
  { name: "Teal", hex: "#0D9488" },
  { name: "Emerald", hex: "#059669" },
  { name: "Forest", hex: "#16A34A" },
  { name: "Amber", hex: "#D97706" },
  { name: "Orange", hex: "#EA580C" },
  { name: "Rose", hex: "#E11D48" },
  { name: "Purple", hex: "#7C3AED" },
  { name: "Pink", hex: "#DB2777" },
  { name: "Black", hex: "#18181B" },
];

// ── Types ────────────────────────────────────────────────────────────────────
export interface StoreConfig {
  auto_approve_limit_cents: number;
  company_name: string;
  primary_color: string;
  logo_url: string;
}

export interface DynamicRuleBuilderProps {
  currentConfig: StoreConfig;
  onSave: (config: Partial<StoreConfig>) => void;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function centsToDollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function dollarsToCents(dollars: string): number {
  const parsed = parseFloat(dollars);
  if (isNaN(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100);
}

function isValidHexColor(color: string): boolean {
  return /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(color);
}

// ── Component ────────────────────────────────────────────────────────────────
export const DynamicRuleBuilder: React.FC<DynamicRuleBuilderProps> = ({
  currentConfig,
  onSave,
}) => {
  // Local form state — threshold displayed in dollars
  const [approvalDollars, setApprovalDollars] = useState(
    centsToDollars(currentConfig.auto_approve_limit_cents)
  );
  const [companyName, setCompanyName] = useState(currentConfig.company_name);
  const [primaryColor, setPrimaryColor] = useState(currentConfig.primary_color);
  const [logoUrl, setLogoUrl] = useState(currentConfig.logo_url);
  const { isUploading, uploadError, uploadImage, clearError } = useImageUpload();

  // Reset form when currentConfig changes externally
  useEffect(() => {
    setApprovalDollars(centsToDollars(currentConfig.auto_approve_limit_cents));
    setCompanyName(currentConfig.company_name);
    setPrimaryColor(currentConfig.primary_color);
    setLogoUrl(currentConfig.logo_url);
    clearError();
  }, [currentConfig]);

  // Handle local image file upload (validation + error reporting handled in useImageUpload)
  const handleLocalFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const uploadedUrl = await uploadImage(file);
    if (uploadedUrl) {
      setLogoUrl(uploadedUrl);
    }
    e.target.value = "";
  };

  // ── Change Detection ───────────────────────────────────────────────────
  const hasChanges = useMemo(() => {
    const newCents = dollarsToCents(approvalDollars);
    return (
      newCents !== currentConfig.auto_approve_limit_cents ||
      companyName.trim() !== currentConfig.company_name ||
      primaryColor.trim() !== currentConfig.primary_color ||
      logoUrl.trim() !== currentConfig.logo_url
    );
  }, [approvalDollars, companyName, primaryColor, logoUrl, currentConfig]);

  // ── Validation ─────────────────────────────────────────────────────────
  const validationErrors = useMemo(() => {
    const errors: Record<string, string> = {};

    const dollars = parseFloat(approvalDollars);
    if (isNaN(dollars) || dollars < 0) {
      errors.approvalDollars = "Must be a valid non-negative rupee amount (₹).";
    }

    if (!companyName.trim()) {
      errors.companyName = "Company name is required.";
    }

    if (!primaryColor.trim()) {
      errors.primaryColor = "Primary color is required.";
    } else if (!isValidHexColor(primaryColor.trim())) {
      errors.primaryColor = "Must be a valid hex color (e.g. #0F172A).";
    }

    return errors;
  }, [approvalDollars, companyName, primaryColor]);

  const isFormValid = Object.keys(validationErrors).length === 0;

  // ── Handlers ───────────────────────────────────────────────────────────
  const handleReset = useCallback(() => {
    setApprovalDollars(centsToDollars(currentConfig.auto_approve_limit_cents));
    setCompanyName(currentConfig.company_name);
    setPrimaryColor(currentConfig.primary_color);
    setLogoUrl(currentConfig.logo_url);
  }, [currentConfig]);

  const handleSave = useCallback(() => {
    if (!isFormValid || !hasChanges) return;

    // Only send changed fields
    const changes: Partial<StoreConfig> = {};
    const newCents = dollarsToCents(approvalDollars);

    if (newCents !== currentConfig.auto_approve_limit_cents) {
      changes.auto_approve_limit_cents = newCents;
    }
    if (companyName.trim() !== currentConfig.company_name) {
      changes.company_name = companyName.trim();
    }
    if (primaryColor.trim() !== currentConfig.primary_color) {
      changes.primary_color = primaryColor.trim();
    }
    if (logoUrl.trim() !== currentConfig.logo_url) {
      changes.logo_url = logoUrl.trim();
    }

    onSave(changes);
  }, [
    isFormValid,
    hasChanges,
    approvalDollars,
    companyName,
    primaryColor,
    logoUrl,
    currentConfig,
    onSave,
  ]);

  // ── Render ─────────────────────────────────────────────────────────────
  return (
    <div data-testid="dynamic-rule-builder" className="w-full max-w-2xl space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-ui-subtle border border-ui-border">
          <Settings className="w-5 h-5 text-ui-accent" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-ui-ink">Store Configuration</h2>
          <p className="text-sm text-ui-muted">
            Manage approval rules, branding, and display settings.
          </p>
        </div>
      </div>

      {/* Form Fields */}
      <div className="space-y-5">
        {/* Auto-Approval Threshold */}
        <div className="space-y-1.5">
          <label
            htmlFor="auto-approve-limit"
            className="flex items-center gap-2 text-sm font-medium text-ui-body"
          >
            <IndianRupee className="w-4 h-4 text-ui-muted" />
            Auto-Approval Threshold
          </label>
          <p className="text-xs text-ui-muted">
            Orders below this amount will be automatically approved without manager review.
          </p>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ui-muted font-medium">
              ₹
            </span>
            <input
              data-testid="rule-builder-approval-limit"
              id="auto-approve-limit"
              type="number"
              min="0"
              step="0.01"
              value={approvalDollars}
              onChange={(e) => setApprovalDollars(e.target.value)}
              className={cn(
                "w-full pl-8 pr-4 py-2.5 rounded-lg border text-ui-ink bg-ui-card font-semibold focus:outline-none focus:ring-2 transition-shadow",
                validationErrors.approvalDollars
                  ? "border-red-300 dark:border-rose-700 focus:ring-red-400"
                  : "border-ui-border focus:ring-ui-accent/35 focus:border-ui-accent"
              )}
            />
          </div>
          {validationErrors.approvalDollars && (
            <p className="text-xs text-red-600 dark:text-rose-400">{validationErrors.approvalDollars}</p>
          )}
          <p className="text-xs text-ui-muted">
            Internal value: {dollarsToCents(approvalDollars).toLocaleString()} paisa (₹)
          </p>
        </div>

        {/* Company Name */}
        <div className="space-y-1.5">
          <label
            htmlFor="company-name"
            className="flex items-center gap-2 text-sm font-medium text-ui-body"
          >
            <Building2 className="w-4 h-4 text-ui-muted" />
            Company Name
          </label>
          <input
            data-testid="rule-builder-company-name"
            id="company-name"
            type="text"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            maxLength={255}
            className={cn(
              "w-full px-4 py-2.5 rounded-lg border text-ui-ink bg-ui-card focus:outline-none focus:ring-2 transition-shadow",
              validationErrors.companyName
                ? "border-red-300 dark:border-rose-700 focus:ring-red-400"
                : "border-ui-border focus:ring-ui-accent/35 focus:border-ui-accent"
            )}
            placeholder="e.g. Acme Corporation"
          />
          {validationErrors.companyName && (
            <p className="text-xs text-red-600 dark:text-rose-400">{validationErrors.companyName}</p>
          )}
        </div>

        {/* Primary Brand Color */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="primary-color"
              className="flex items-center gap-2 text-sm font-medium text-ui-body"
            >
              <Palette className="w-4 h-4 text-ui-muted" />
              Primary Brand Color
            </label>
            <span className="text-xs text-ui-muted font-mono">
              Selected: <strong className="text-ui-ink">{primaryColor.toUpperCase()}</strong>
            </span>
          </div>
          <p className="text-xs text-ui-muted">
            Pick a corporate brand color from the visual grid or use the visual color wheel:
          </p>

          {/* Visual Color Grid Palette */}
          <div className="p-3 bg-ui-subtle rounded-xl border border-ui-border space-y-3">
            <div className="grid grid-cols-7 gap-2">
              {BRAND_COLOR_PALETTE.map((c) => {
                const isSelected = primaryColor.trim().toUpperCase() === c.hex.toUpperCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setPrimaryColor(c.hex)}
                    title={`${c.name} (${c.hex})`}
                    className={`group relative h-9 rounded-lg transition-all flex items-center justify-center shadow-sm ${
                      isSelected
                        ? "ring-2 ring-offset-2 ring-offset-ui-card ring-ui-accent scale-105 z-10"
                        : "hover:scale-105 opacity-90 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: c.hex }}
                  >
                    {isSelected && (
                      <Check className="w-4 h-4 text-white drop-shadow-md stroke-[2.5]" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Visual Color Picker Swatch & Manual Input */}
            <div className="flex items-center gap-2.5 pt-2 border-t border-ui-divider">
              <label
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle cursor-pointer shadow-sm shrink-0"
              >
                <input
                  type="color"
                  value={isValidHexColor(primaryColor.trim()) ? primaryColor.trim() : "#0F172A"}
                  onChange={(e) => setPrimaryColor(e.target.value.toUpperCase())}
                  className="w-5 h-5 rounded cursor-pointer border-0 p-0 bg-transparent"
                />
                <span>Visual Color Picker</span>
              </label>

              <div className="relative flex-1">
                <input
                  data-testid="rule-builder-primary-color"
                  id="primary-color"
                  type="text"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  maxLength={7}
                  className={cn(
                    "w-full px-3 py-1.5 rounded-lg border text-xs text-ui-ink bg-ui-card font-mono focus:outline-none focus:ring-2 transition-shadow",
                    validationErrors.primaryColor
                      ? "border-red-300 dark:border-rose-700 focus:ring-red-400"
                      : "border-ui-border focus:ring-ui-accent/35 focus:border-ui-accent"
                  )}
                  placeholder="#0F172A"
                />
              </div>

              {/* Color Preview Square */}
              <div
                data-testid="rule-builder-color-preview"
                className="swatch w-8 h-8 rounded-lg border border-ui-border shrink-0 shadow-inner"
                style={{
                  backgroundColor: isValidHexColor(primaryColor.trim())
                    ? primaryColor.trim()
                    : "#E2E8F0",
                }}
                title={
                  isValidHexColor(primaryColor.trim())
                    ? primaryColor.trim()
                    : "Invalid color"
                }
              />
            </div>
          </div>
          {validationErrors.primaryColor && (
            <p className="text-xs text-red-600 dark:text-rose-400">{validationErrors.primaryColor}</p>
          )}
        </div>

        {/* Logo URL & Local Upload */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="logo-url"
              className="flex items-center gap-2 text-sm font-medium text-ui-body"
            >
              <ImageIcon className="w-4 h-4 text-ui-muted" />
              Logo URL or Local File
            </label>
            <span className="text-xs text-ui-muted">
              Web URL or Local Upload
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative flex-1">
              <input
                data-testid="rule-builder-logo-url"
                id="logo-url"
                type="text"
                value={logoUrl}
                onChange={(e) => {
                  setLogoUrl(e.target.value);
                  clearError();
                }}
                className="w-full px-3.5 py-2.5 rounded-lg border border-ui-border bg-ui-card text-ui-ink text-xs focus:outline-none focus:ring-2 focus:ring-ui-accent/35 focus:border-ui-accent transition"
                placeholder="https://example.com/logo.png or /logo.svg"
              />
            </div>

            {/* Upload from Local File */}
            <label
              className={cn(
                "inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border text-xs font-semibold shadow-sm transition cursor-pointer shrink-0",
                isUploading
                  ? "opacity-60 cursor-not-allowed bg-ui-subtle text-ui-muted border-ui-border"
                  : "bg-ui-card text-ui-body border-ui-border hover:bg-ui-subtle"
              )}
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-ui-accent" />
                  <span>Uploading…</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4 text-ui-accent" />
                  <span>Upload from local file</span>
                </>
              )}
              <input
                type="file"
                data-testid="logo-file-upload-input"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                disabled={isUploading}
                onChange={handleLocalFileUpload}
              />
            </label>
          </div>

          {uploadError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{uploadError}</p>
          )}

          {/* Logo Preview */}
          {logoUrl.trim() && (
            <div className="mt-2 flex items-center justify-between gap-3 p-3 bg-ui-subtle rounded-xl border border-ui-border">
              <div className="flex items-center gap-3 min-w-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  key={logoUrl.trim()}
                  data-testid="rule-builder-logo-preview"
                  src={sanitizeSafeUrl(logoUrl.trim(), { allowDataImage: true }) || ""}
                  alt="Logo preview"
                  className="w-10 h-10 object-contain rounded-lg border border-ui-border bg-ui-card p-1 shrink-0"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = "none";
                  }}
                />
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-semibold text-ui-ink truncate">
                    Active Logo Preview
                  </span>
                  <span className="text-[11px] text-ui-muted truncate max-w-sm sm:max-w-md">
                    {logoUrl.trim().startsWith("data:") ? "Local Image File (Ready to save)" : logoUrl.trim()}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLogoUrl("");
                  clearError();
                }}
                className="text-xs text-rose-600 dark:text-rose-400 hover:underline font-semibold shrink-0"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex items-center justify-end gap-3 pt-4 border-t border-ui-divider">
        <button
          data-testid="rule-builder-reset-btn"
          type="button"
          onClick={handleReset}
          disabled={!hasChanges}
          className={cn(
            "flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium border transition-all",
            hasChanges
              ? "text-ui-body bg-ui-card border-ui-border hover:bg-ui-subtle"
              : "text-ui-muted bg-ui-subtle border-ui-border opacity-60 cursor-not-allowed"
          )}
        >
          <RotateCcw className="w-4 h-4" />
          Reset
        </button>
        <button
          data-testid="rule-builder-save-btn"
          type="button"
          onClick={handleSave}
          disabled={!isFormValid || !hasChanges}
          className={cn(
            "flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-semibold transition-all shadow-sm",
            isFormValid && hasChanges
              ? "bg-ui-accent text-ui-accent-ink hover:bg-ui-accent-hover active:scale-95"
              : "bg-ui-subtle text-ui-muted border border-ui-border cursor-not-allowed"
          )}
        >
          <Save className="w-4 h-4" />
          Save Changes
        </button>
      </div>
    </div>
  );
};
