"use client";

/**
 * Corporate Office Store - Dynamic Rule Builder Component
 * Admin configuration panel for managing store-wide settings:
 * auto-approval threshold, company name, and logo URL.
 */

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Settings,
  IndianRupee,
  Building2,
  ImageIcon,
  RotateCcw,
  Save,
  Upload,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { sanitizeSafeUrl } from "@/lib/security/url";
import { useImageUpload } from "@/hooks/useImageUpload";

// ── Types ────────────────────────────────────────────────────────────────────
export interface StoreConfig {
  auto_approve_limit_cents: number;
  company_name: string;
  primary_color?: string;
  logo_url: string;
}

export interface DynamicRuleBuilderProps {
  currentConfig: StoreConfig;
  onSave: (config: Partial<StoreConfig>) => void;
  readOnly?: boolean;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function centsToWholeRupees(cents: number): string {
  return String(Math.max(0, Math.round(cents / 100)));
}

function wholeRupeesToCents(rupees: string): number {
  const trimmed = rupees.trim();
  if (!/^\d+$/.test(trimmed)) return NaN;
  const parsed = parseInt(trimmed, 10);
  if (isNaN(parsed) || parsed < 0) return NaN;
  return parsed * 100;
}

// ── Component ────────────────────────────────────────────────────────────────
export const DynamicRuleBuilder: React.FC<DynamicRuleBuilderProps> = ({
  currentConfig,
  onSave,
  readOnly = false,
}) => {
  // Local form state — threshold displayed as whole natural rupees
  const [approvalRupees, setApprovalRupees] = useState(
    centsToWholeRupees(currentConfig.auto_approve_limit_cents)
  );
  const [companyName, setCompanyName] = useState(currentConfig.company_name);
  const [logoUrl, setLogoUrl] = useState(currentConfig.logo_url);
  const { isUploading, uploadError, uploadImage, clearError } = useImageUpload();

  // Reset form when currentConfig changes externally
  useEffect(() => {
    setApprovalRupees(centsToWholeRupees(currentConfig.auto_approve_limit_cents));
    setCompanyName(currentConfig.company_name);
    setLogoUrl(currentConfig.logo_url);
    clearError();
  }, [currentConfig, clearError]);

  // Handle local image file upload (validation + error reporting handled in useImageUpload)
  const handleLocalFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (readOnly) {
      e.target.value = "";
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;

    const uploadedUrl = await uploadImage(file);
    if (uploadedUrl) {
      setLogoUrl(uploadedUrl);
    }
    e.target.value = "";
  };

  const safeLogoPreviewUrl = useMemo(() => {
    const sanitized = sanitizeSafeUrl(logoUrl.trim(), { allowDataImage: true });
    if (!sanitized) return null;
    // Re-verify safe scheme/path locally before passing into JSX <img src>
    if (sanitized.startsWith("data:image/")) {
      return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(sanitized)
        ? sanitized
        : null;
    }
    if (sanitized.startsWith("/") && !sanitized.startsWith("//")) {
      try {
        const parsedRel = new URL(sanitized, "https://localhost.invalid");
        return parsedRel.origin === "https://localhost.invalid"
          ? `${parsedRel.pathname}${parsedRel.search}${parsedRel.hash}`
          : null;
      } catch {
        return null;
      }
    }
    try {
      const parsed = new URL(sanitized);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
    } catch {
      return null;
    }
  }, [logoUrl]);

  // ── Change Detection ───────────────────────────────────────────────────
  const hasChanges = useMemo(() => {
    const newCents = wholeRupeesToCents(approvalRupees);
    return (
      (!Number.isNaN(newCents) && newCents !== currentConfig.auto_approve_limit_cents) ||
      companyName.trim() !== currentConfig.company_name ||
      logoUrl.trim() !== currentConfig.logo_url
    );
  }, [approvalRupees, companyName, logoUrl, currentConfig]);

  // ── Validation ─────────────────────────────────────────────────────────
  const validationErrors = useMemo(() => {
    const errors: Record<string, string> = {};

    const newCents = wholeRupeesToCents(approvalRupees);
    if (Number.isNaN(newCents)) {
      errors.approvalRupees = "Must be a valid whole natural number in ₹ (no decimals).";
    }

    if (!companyName.trim()) {
      errors.companyName = "Company name is required.";
    }

    return errors;
  }, [approvalRupees, companyName]);

  const isFormValid = Object.keys(validationErrors).length === 0;

  // ── Handlers ───────────────────────────────────────────────────────────
  const handleReset = useCallback(() => {
    if (readOnly) return;
    setApprovalRupees(centsToWholeRupees(currentConfig.auto_approve_limit_cents));
    setCompanyName(currentConfig.company_name);
    setLogoUrl(currentConfig.logo_url);
  }, [currentConfig, readOnly]);

  const handleSave = useCallback(() => {
    if (readOnly || !isFormValid || !hasChanges) return;

    // Only send changed fields
    const changes: Partial<StoreConfig> = {};
    const newCents = wholeRupeesToCents(approvalRupees);

    if (!Number.isNaN(newCents) && newCents !== currentConfig.auto_approve_limit_cents) {
      changes.auto_approve_limit_cents = newCents;
    }
    if (companyName.trim() !== currentConfig.company_name) {
      changes.company_name = companyName.trim();
    }
    if (logoUrl.trim() !== currentConfig.logo_url) {
      changes.logo_url = logoUrl.trim();
    }

    onSave(changes);
  }, [
    readOnly,
    isFormValid,
    hasChanges,
    approvalRupees,
    companyName,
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
              inputMode="numeric"
              min="0"
              step="1"
              disabled={readOnly}
              value={approvalRupees}
              onKeyDown={(e) => {
                if (["e", "E", "+", "-", ".", ","].includes(e.key)) {
                  e.preventDefault();
                }
              }}
              onChange={(e) => {
                if (!readOnly) setApprovalRupees(e.target.value.replace(/\D/g, ""));
              }}
              className={cn(
                "w-full pl-8 pr-4 py-2.5 rounded-lg border text-ui-ink bg-ui-card font-semibold focus:outline-none focus:ring-2 transition-shadow disabled:opacity-60 disabled:cursor-not-allowed",
                validationErrors.approvalRupees
                  ? "border-red-300 dark:border-rose-700 focus:ring-red-400"
                  : "border-ui-border focus:ring-ui-accent/35 focus:border-ui-accent"
              )}
            />
          </div>
          {validationErrors.approvalRupees && (
            <p className="text-xs text-red-600 dark:text-rose-400">{validationErrors.approvalRupees}</p>
          )}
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
            disabled={readOnly}
            value={companyName}
            onChange={(e) => {
              if (!readOnly) setCompanyName(e.target.value);
            }}
            maxLength={255}
            className={cn(
              "w-full px-4 py-2.5 rounded-lg border text-ui-ink bg-ui-card focus:outline-none focus:ring-2 transition-shadow disabled:opacity-60 disabled:cursor-not-allowed",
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

        {/* Logo URL & Local Upload */}
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <label
              htmlFor="logo-url"
              className="flex items-center gap-2 text-sm font-medium text-ui-body"
            >
              <ImageIcon className="w-4 h-4 text-ui-muted shrink-0" />
              Logo URL or Local File
            </label>
            <span className="text-xs text-ui-muted">
              Web URL or Local Upload
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative flex-1 min-w-0">
              <input
                data-testid="rule-builder-logo-url"
                id="logo-url"
                type="text"
                disabled={readOnly}
                value={logoUrl}
                onChange={(e) => {
                  if (readOnly) return;
                  setLogoUrl(e.target.value);
                  clearError();
                }}
                className="w-full px-3.5 py-2.5 rounded-lg border border-ui-border bg-ui-card text-ui-ink text-xs focus:outline-none focus:ring-2 focus:ring-ui-accent/35 focus:border-ui-accent transition disabled:opacity-60 disabled:cursor-not-allowed"
                placeholder="https://example.com/logo.png or /logo.svg"
              />
            </div>

            {/* Upload from Local File */}
            <label
              className={cn(
                "inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border text-xs font-semibold shadow-sm transition shrink-0",
                readOnly || isUploading
                  ? "opacity-60 cursor-not-allowed bg-ui-subtle text-ui-muted border-ui-border"
                  : "cursor-pointer bg-ui-card text-ui-body border-ui-border hover:bg-ui-subtle"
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
                disabled={readOnly || isUploading}
                onChange={handleLocalFileUpload}
              />
            </label>
          </div>

          {uploadError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{uploadError}</p>
          )}

          {/* Logo Preview */}
          {logoUrl.trim() && (
            <div className="mt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-ui-subtle rounded-xl border border-ui-border">
              <div className="flex items-center gap-3 min-w-0">
                {safeLogoPreviewUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    key={safeLogoPreviewUrl}
                    data-testid="rule-builder-logo-preview"
                    src={safeLogoPreviewUrl}
                    alt="Logo preview"
                    className="w-10 h-10 object-contain rounded-lg border border-ui-border bg-ui-card p-1 shrink-0"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                ) : (
                  <div
                    className="w-10 h-10 flex items-center justify-center rounded-lg border border-ui-border bg-ui-card text-ui-muted shrink-0"
                    aria-label="Invalid logo preview"
                  >
                    <ImageIcon className="w-4 h-4" />
                  </div>
                )}
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-semibold text-ui-ink truncate">
                    Active Logo Preview
                  </span>
                  <span className="text-[11px] text-ui-muted truncate max-w-full sm:max-w-md">
                    {!safeLogoPreviewUrl
                      ? "Invalid or unsupported image URL"
                      : safeLogoPreviewUrl.startsWith("data:")
                        ? "Local Image File (Ready to save)"
                        : safeLogoPreviewUrl}
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  setLogoUrl("");
                  clearError();
                }}
                className="text-xs text-rose-600 dark:text-rose-400 hover:underline font-semibold shrink-0 self-end sm:self-auto disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-ui-divider">
        <button
          data-testid="rule-builder-reset-btn"
          type="button"
          onClick={handleReset}
          disabled={readOnly || !hasChanges}
          className={cn(
            "w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium border transition-all",
            !readOnly && hasChanges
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
          disabled={readOnly || !isFormValid || !hasChanges}
          className={cn(
            "w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg text-sm font-semibold transition-all shadow-sm",
            !readOnly && isFormValid && hasChanges
              ? "bg-ui-accent text-ui-accent-ink hover:bg-ui-accent-hover active:scale-95"
              : "bg-ui-subtle text-ui-muted border border-ui-border cursor-not-allowed opacity-60"
          )}
        >
          <Save className="w-4 h-4" />
          Save Changes
        </button>
      </div>
    </div>
  );
};
