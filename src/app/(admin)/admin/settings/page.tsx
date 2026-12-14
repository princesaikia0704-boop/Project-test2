"use client";

import React, { useState, useEffect, useCallback } from "react";
import { DynamicRuleBuilder } from "@/components/admin/DynamicRuleBuilder";
import { sanitizeSafeUrl } from "@/lib/security/url";
import {
  UI_THEME_PRESETS,
  DEFAULT_UI_THEME,
  type UiThemeId,
  isValidUiTheme,
  applyUiThemeToDocument,
} from "@/lib/theme-presets";
import {
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Sun,
  Moon,
  Palette,
  Bell,
  Check,
  Sliders,
  Layers,
  Mail,
  Save,
  Send,
} from "lucide-react";

interface StoreConfig {
  auto_approve_limit_cents: number;
  company_name: string;
  primary_color?: string;
  logo_url: string;
  notification_email?: string;
  approval_alert_mode?: "instant" | "none";
  low_stock_alerts_enabled?: boolean;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

function removeStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore restricted storage context errors
  }
}

type SettingsTab = "appearance" | "rules" | "notifications";
type ThemeMode = "light" | "dark";

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");

  // Role Detection
  const [userRole, setUserRole] = useState<string>("MANAGER");
  const isAdmin = userRole === "ADMIN";

  // Store Config State
  const [config, setConfig] = useState<StoreConfig | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "success" | "error">("idle");

  // Theme & Appearance State
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [uiTheme, setUiTheme] = useState<UiThemeId>(DEFAULT_UI_THEME);
  const [compactDensity, setCompactDensity] = useState(false);

  // Notification Preferences State (Persisted in PostgreSQL store_settings)
  const [notificationEmail, setNotificationEmail] = useState<string>("");
  const [isSavingNotifications, setIsSavingNotifications] = useState(false);
  const [isSendingTestAlert, setIsSendingTestAlert] = useState(false);
  const [notificationFeedback, setNotificationFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [approvalEmailPref, setApprovalEmailPref] = useState<"instant" | "none">("instant");
  const [lowStockAlerts, setLowStockAlerts] = useState(true);

  // Detect authenticated role for page header badge
  useEffect(() => {
    if (typeof window === "undefined") return;

    const loadUserRole = async () => {
      try {
        const res = await fetch("/api/auth/me");
        if (!res.ok) {
          setUserRole("MANAGER");
          return;
        }
        const data = await res.json();
        const role = String(data?.user?.role || "").toUpperCase();
        setUserRole(role || "EMPLOYEE");
      } catch {
        setUserRole("MANAGER");
      }
    };

    loadUserRole();
  }, []);

  // Initialize Theme from localStorage / DOM on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const rawTheme = readStorage("app_theme");
    const savedTheme: ThemeMode = rawTheme === "dark" ? "dark" : "light";
    setTheme(savedTheme);
    if (rawTheme && rawTheme !== "light" && rawTheme !== "dark") {
      writeStorage("app_theme", "light");
      document.documentElement.classList.remove("dark");
    }

    const savedUiTheme = readStorage("app_ui_theme");
    const resolvedUiTheme = isValidUiTheme(savedUiTheme) ? savedUiTheme : DEFAULT_UI_THEME;
    setUiTheme(resolvedUiTheme);
    applyUiThemeToDocument(resolvedUiTheme);

    if (readStorage("app_primary_color")) {
      removeStorage("app_primary_color");
      const root = document.documentElement;
      ["--accent-500", "--accent-600", "--accent-700", "--accent-dark-fill", "--accent-dark-hover", "--accent-dark-text"].forEach(
        (prop) => root.style.removeProperty(prop)
      );
      if (root.getAttribute("data-accent") === "custom") {
        root.setAttribute("data-accent", "indigo");
      }
    }

    const savedCompact = readStorage("app_compact") === "true";
    setCompactDensity(savedCompact);
    if (savedCompact) {
      document.documentElement.setAttribute("data-compact", "true");
    } else {
      document.documentElement.removeAttribute("data-compact");
    }
  }, []);

  const handleUiThemeChange = (nextUiTheme: UiThemeId) => {
    setUiTheme(nextUiTheme);
    writeStorage("app_ui_theme", nextUiTheme);
    applyUiThemeToDocument(nextUiTheme);
  };

  // Theme Switcher Handler
  const handleThemeChange = (newTheme: ThemeMode) => {
    setTheme(newTheme);
    writeStorage("app_theme", newTheme);

    const root = document.documentElement;
    if (newTheme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  };

  const handleCompactToggle = () => {
    const next = !compactDensity;
    setCompactDensity(next);
    writeStorage("app_compact", String(next));
    if (next) {
      document.documentElement.setAttribute("data-compact", "true");
    } else {
      document.documentElement.removeAttribute("data-compact");
    }
  };

  // Notification Preference Handlers (Server-persisted)
  const saveNotificationUpdates = async (
    updates: Partial<StoreConfig>,
    successMessage: string
  ): Promise<boolean> => {
    if (!isAdmin) return false;
    setIsSavingNotifications(true);
    setNotificationFeedback(null);
    try {
      const res = await fetch("/api/admin/store-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotificationFeedback({
          type: "error",
          message:
            res.status === 403
              ? "Only Administrators can update notification settings."
              : data.message || "Failed to save notification preference.",
        });
        return false;
      }
      if (data.config) {
        setConfig(data.config);
      }
      setNotificationFeedback({ type: "success", message: successMessage });
      return true;
    } catch {
      setNotificationFeedback({
        type: "error",
        message: "Network error while saving notification settings.",
      });
      return false;
    } finally {
      setIsSavingNotifications(false);
    }
  };

  const handleSaveNotificationEmail = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isAdmin) return;
    const trimmed = notificationEmail.trim();
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setNotificationFeedback({
        type: "error",
        message: "Please enter a valid recipient email address.",
      });
      return;
    }
    await saveNotificationUpdates(
      { notification_email: trimmed },
      trimmed ? `Saved recipient email: ${trimmed}` : "Recipient email cleared."
    );
  };

  const handleSendTestAlert = async () => {
    if (!isAdmin) return;
    const trimmed = notificationEmail.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setNotificationFeedback({
        type: "error",
        message: "Enter a valid Approver & Alert Recipient Email first.",
      });
      return;
    }

    setIsSendingTestAlert(true);
    setNotificationFeedback(null);
    try {
      const res = await fetch("/api/admin/notifications/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotificationFeedback({
          type: "error",
          message:
            res.status === 403
              ? "Only Administrators can send test notifications."
              : data.message || "Failed to send test email.",
        });
        return;
      }
      setNotificationFeedback({
        type: "success",
        message: data.message || `Test email sent to ${trimmed}`,
      });
    } catch {
      setNotificationFeedback({
        type: "error",
        message: "Network error while dispatching test email.",
      });
    } finally {
      setIsSendingTestAlert(false);
    }
  };

  const handleApprovalEmailChange = async (val: "instant" | "none") => {
    if (!isAdmin) return;
    const previous = approvalEmailPref;
    setApprovalEmailPref(val);
    const ok = await saveNotificationUpdates(
      { approval_alert_mode: val },
      `Purchase order alert mode set to ${val}.`
    );
    if (!ok) setApprovalEmailPref(previous);
  };

  const handleLowStockToggle = async () => {
    if (!isAdmin) return;
    const previous = lowStockAlerts;
    const next = !lowStockAlerts;
    setLowStockAlerts(next);
    const ok = await saveNotificationUpdates(
      { low_stock_alerts_enabled: next },
      `Low-stock alerts ${next ? "enabled" : "disabled"}.`
    );
    if (!ok) setLowStockAlerts(previous);
  };

  // Fetch Store Config
  const fetchConfig = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/admin/store-config");
      if (res.ok) {
        const data = await res.json();
        const conf = data.config || null;
        setConfig(conf);
        if (conf?.company_name) {
          writeStorage("app_company_name", conf.company_name);
        }
        if (conf?.logo_url !== undefined) {
          const safeLogo = sanitizeSafeUrl(conf.logo_url, { allowDataImage: true }) || "";
          writeStorage("app_logo_url", safeLogo);
        }
        if (typeof conf?.notification_email === "string") {
          setNotificationEmail(conf.notification_email);
        }
        if (conf?.approval_alert_mode === "none") {
          setApprovalEmailPref("none");
        } else if (
          conf?.approval_alert_mode === "instant" ||
          conf?.approval_alert_mode === "daily"
        ) {
          setApprovalEmailPref("instant");
        }
        if (typeof conf?.low_stock_alerts_enabled === "boolean") {
          setLowStockAlerts(conf.low_stock_alerts_enabled);
        }
      }
    } catch (err) {
      console.error("Failed to fetch store config", err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  const handleSaveConfig = async (updates: Partial<StoreConfig>) => {
    if (!isAdmin) return;
    setIsSaving(true);
    setSaveStatus("idle");

    try {
      const res = await fetch("/api/admin/store-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });

      if (res.ok) {
        const data = await res.json();
        const updated = data.config || config;
        setConfig(updated);
        setSaveStatus("success");

        // Sync branding to localStorage and dispatch event for immediate live UI update
        if (updates.company_name) {
          writeStorage("app_company_name", updates.company_name);
          document.title = `${updates.company_name} — Corporate Supply Management`;
        }
        if (updates.logo_url !== undefined) {
          const safeLogo = sanitizeSafeUrl(updates.logo_url, { allowDataImage: true }) || "";
          writeStorage("app_logo_url", safeLogo);
        }
        window.dispatchEvent(new Event("storage"));

        setTimeout(() => setSaveStatus("idle"), 3500);
      } else {
        setSaveStatus("error");
        setTimeout(() => setSaveStatus("idle"), 3500);
      }
    } catch (err) {
      console.error("Failed to save config", err);
      setSaveStatus("error");
      setTimeout(() => setSaveStatus("idle"), 3500);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-ui-border pb-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-ui-ink flex flex-wrap items-center gap-2 sm:gap-2.5">
            <span>Settings & Preferences</span>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-ui-accent-soft text-ui-accent-soft-ink border border-ui-accent-soft-border whitespace-nowrap">
              {userRole === "ADMIN" ? "Admin Settings" : "Manager Preferences"}
            </span>
          </h1>
          <p className="text-xs text-ui-muted mt-0.5">
            Configure display themes, order approval thresholds, and email alerts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {saveStatus === "success" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border ui-badge-success">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Settings saved!
            </span>
          )}
          {saveStatus === "error" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border ui-badge-danger">
              <AlertTriangle className="w-3.5 h-3.5" />
              Save failed.
            </span>
          )}

          <button
            type="button"
            data-testid="settings-refresh-btn"
            onClick={fetchConfig}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-ui-border bg-ui-card text-xs font-semibold text-ui-body hover:bg-ui-subtle transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 bg-ui-subtle p-1.5 rounded-xl border border-ui-border w-full sm:w-fit">
        <button
          type="button"
          data-testid="tab-appearance"
          onClick={() => setActiveTab("appearance")}
          className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
            activeTab === "appearance"
              ? "bg-ui-card text-ui-ink shadow-sm border border-ui-border"
              : "border border-transparent text-ui-muted hover:text-ui-ink"
          }`}
        >
          <Sun className="w-3.5 h-3.5" />
          <span>Appearance & Themes</span>
        </button>
        <button
          type="button"
          data-testid="tab-rules"
          onClick={() => setActiveTab("rules")}
          className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
            activeTab === "rules"
              ? "bg-ui-card text-ui-ink shadow-sm border border-ui-border"
              : "border border-transparent text-ui-muted hover:text-ui-ink"
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Store Rules & Branding</span>
        </button>
        <button
          type="button"
          data-testid="tab-notifications"
          onClick={() => setActiveTab("notifications")}
          className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
            activeTab === "notifications"
              ? "bg-ui-card text-ui-ink shadow-sm border border-ui-border"
              : "border border-transparent text-ui-muted hover:text-ui-ink"
          }`}
        >
          <Bell className="w-3.5 h-3.5" />
          <span>Notifications</span>
        </button>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: APPEARANCE & THEMES                                               */}
      {/* ========================================================================= */}
      {activeTab === "appearance" && (
        <div className="space-y-6">
          {/* Portal Visual Theme Presets (Dynamic Registry) */}
          <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-ui-ink flex items-center gap-2">
                  <Palette className="w-4 h-4 text-ui-accent" />
                  Portal Visual Theme
                </h2>
                <p className="text-xs text-ui-muted mt-0.5">
                  Preview and switch across curated corporate procurement palettes without hardcoding. Applies live to Storefront and Admin panels in both Light and Dark mode.
                </p>
              </div>
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-ui-accent-soft text-ui-accent-soft-ink border border-ui-accent-soft-border self-start sm:self-auto shrink-0">
                {UI_THEME_PRESETS.find((preset) => preset.id === uiTheme)?.name}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {UI_THEME_PRESETS.map((preset) => {
                const isSelected = uiTheme === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`ui-theme-${preset.id}`}
                    onClick={() => handleUiThemeChange(preset.id)}
                    className={`relative flex flex-col items-start p-4 rounded-xl border-2 text-left transition-all ${
                      isSelected
                        ? "border-ui-accent bg-ui-accent-soft/45 ring-1 ring-ui-accent"
                        : "border-ui-border hover:border-ui-accent/50 bg-ui-card"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between w-full gap-2 mb-3">
                      <div className="flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="w-5 h-5 rounded-md border border-black/15 shadow-inner"
                          style={{ backgroundColor: preset.swatches.canvas }}
                          title="Page canvas"
                        />
                        <span
                          aria-hidden="true"
                          className="w-5 h-5 rounded-md border border-black/15 shadow-inner"
                          style={{ backgroundColor: preset.swatches.nav }}
                          title="Navigation surface"
                        />
                        <span
                          aria-hidden="true"
                          className="w-5 h-5 rounded-md border border-black/15 shadow-inner"
                          style={{ backgroundColor: preset.swatches.card }}
                          title="Card surface"
                        />
                        <span
                          aria-hidden="true"
                          className="w-5 h-5 rounded-md border border-black/15 shadow-sm"
                          style={{ backgroundColor: preset.swatches.accent }}
                          title="Primary accent"
                        />
                        <span
                          aria-hidden="true"
                          className="w-5 h-5 rounded-md border border-black/10"
                          style={{ backgroundColor: preset.swatches.soft }}
                          title="Soft badge tint"
                        />
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {preset.id === DEFAULT_UI_THEME && (
                          <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-ui-subtle text-ui-muted border border-ui-border">
                            Default
                          </span>
                        )}
                        {isSelected && (
                          <span className="w-5 h-5 rounded-full bg-ui-accent text-ui-accent-ink flex items-center justify-center">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    </div>

                    <span className="font-bold text-sm text-ui-ink">{preset.name}</span>
                    <span className="text-[11px] text-ui-body mt-1 leading-relaxed">
                      {preset.subtitle}
                    </span>
                    <span className="text-[10px] font-medium text-ui-muted mt-2.5 pt-2 border-t border-ui-divider w-full">
                      Best for: {preset.bestFor}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Theme Selector Card */}
          <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm p-4 sm:p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-ui-ink flex items-center gap-2">
                <Sun className="w-4 h-4 text-amber-500" />
                Display Theme Mode
              </h2>
              <p className="text-xs text-ui-muted mt-0.5">
                Select your preferred lighting mode. Switches cleanly between daylight mode and dark mode.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Light Mode Option */}
              <button
                type="button"
                data-testid="theme-light-btn"
                onClick={() => handleThemeChange("light")}
                className={`relative flex flex-col items-start p-4 rounded-xl border-2 text-left transition-all ${
                  theme === "light"
                    ? "border-ui-accent bg-ui-accent-soft/45 ring-1 ring-ui-accent"
                    : "border-ui-border hover:border-ui-accent/50 bg-ui-card"
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center text-amber-600 dark:text-amber-400 mb-3">
                  <Sun className="w-4 h-4" />
                </div>
                <span className="font-bold text-sm text-ui-ink">Light Mode</span>
                <span className="text-[11px] text-ui-muted mt-1">
                  Crisp daylight surfaces paired with your selected Portal Visual Theme.
                </span>
                {theme === "light" && (
                  <span className="absolute top-3 right-3 w-5 h-5 rounded-full bg-ui-accent text-ui-accent-ink flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </button>

              {/* Dark Mode Option */}
              <button
                type="button"
                data-testid="theme-dark-btn"
                onClick={() => handleThemeChange("dark")}
                className={`relative flex flex-col items-start p-4 rounded-xl border-2 text-left transition-all ${
                  theme === "dark"
                    ? "border-ui-accent bg-ui-accent-soft/45 ring-1 ring-ui-accent"
                    : "border-ui-border hover:border-ui-accent/50 bg-ui-card"
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-ui-accent-soft flex items-center justify-center text-ui-accent mb-3">
                  <Moon className="w-4 h-4" />
                </div>
                <span className="font-bold text-sm text-ui-ink">Dark Mode</span>
                <span className="text-[11px] text-ui-muted mt-1">
                  Deep slate & charcoal surfaces adapted to your selected Portal Visual Theme.
                </span>
                {theme === "dark" && (
                  <span className="absolute top-3 right-3 w-5 h-5 rounded-full bg-ui-accent text-ui-accent-ink flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Display Density Switch */}
          <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-ui-ink flex items-center gap-2">
                <Layers className="w-4 h-4 text-ui-muted shrink-0" />
                Compact View Density
              </h2>
              <p className="text-xs text-ui-muted mt-0.5">
                Reduces row padding and margins in tables to display more items on larger screens.
              </p>
            </div>

            <button
              type="button"
              onClick={handleCompactToggle}
              className={`relative inline-flex h-6 w-11 shrink-0 self-start sm:self-auto cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                compactDensity ? "bg-ui-accent" : "bg-slate-300 dark:bg-slate-700"
              }`}
            >
              <span
                className={`toggle-knob pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                  compactDensity ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: STORE RULES & BRANDING                                            */}
      {/* ========================================================================= */}
      {activeTab === "rules" && (
        <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm p-4 sm:p-6 space-y-5">
          {!isAdmin && (
            <div
              data-testid="settings-readonly-banner"
              className="flex items-start gap-2.5 p-3.5 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Read-Only Access:</span> Only Administrators can modify Store Rules &amp; Branding. You can still customize your personal Appearance &amp; Themes.
              </div>
            </div>
          )}

          {isLoading ? (
            <div className="space-y-3">
              <div className="h-44 rounded-lg bg-ui-subtle animate-pulse" />
            </div>
          ) : config ? (
            <DynamicRuleBuilder
              currentConfig={config}
              onSave={handleSaveConfig}
              readOnly={userRole !== "ADMIN"}
            />
          ) : (
            <p className="text-xs text-ui-muted">No configuration found.</p>
          )}

          {isSaving && (
            <div className="flex items-center gap-2 mt-4 text-xs text-ui-muted">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Saving changes...
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: NOTIFICATIONS & ALERTS                                            */}
      {/* ========================================================================= */}
      {activeTab === "notifications" && (
        <div className="space-y-6">
          <div className="bg-ui-card rounded-xl border border-ui-border shadow-sm p-4 sm:p-6 space-y-6">
            {!isAdmin && (
              <div
                data-testid="settings-readonly-banner"
                className="flex items-start gap-2.5 p-3.5 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Read-Only Access:</span> Only Administrators can modify notification recipients and alert settings.
                </div>
              </div>
            )}

            <div>
              <h2 className="text-base font-bold text-ui-ink flex items-center gap-2">
                <Bell className="w-4 h-4 text-ui-accent" />
                Manager & Approver Notification Preferences
              </h2>
              <p className="text-xs text-ui-muted mt-0.5">
                Configure when and how department managers receive requisition approval notifications.
              </p>
            </div>

            {/* Notification Recipient Email Input */}
            <div className="p-4 rounded-xl border border-ui-border bg-ui-subtle space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="text-xs font-bold text-ui-ink flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-ui-accent" />
                  Approver & Alert Recipient Email
                </label>
                {notificationFeedback && (
                  <span
                    className={`text-[11px] font-semibold flex items-start sm:items-center gap-1 min-w-0 break-words ${
                      notificationFeedback.type === "success"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {notificationFeedback.type === "success" ? (
                      <Check className="w-3 h-3 shrink-0 mt-0.5 sm:mt-0" />
                    ) : (
                      <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 sm:mt-0" />
                    )}
                    <span className="min-w-0 break-words">{notificationFeedback.message}</span>
                  </span>
                )}
              </div>

              <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    type="email"
                    data-testid="notification-email-input"
                    disabled={!isAdmin}
                    value={notificationEmail}
                    onChange={(e) => {
                      if (!isAdmin) return;
                      setNotificationEmail(e.target.value);
                      setNotificationFeedback(null);
                    }}
                    placeholder="e.g. approver@company.com"
                    className="w-full text-xs px-3.5 py-2.5 rounded-lg border border-ui-border bg-ui-card text-ui-ink placeholder:text-ui-muted focus:outline-none focus:ring-2 focus:ring-ui-accent/35 focus:border-ui-accent transition disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>
                <button
                  type="button"
                  data-testid="save-notification-email-btn"
                  disabled={!isAdmin || isSavingNotifications}
                  onClick={handleSaveNotificationEmail}
                  className="px-3.5 py-2.5 rounded-lg bg-ui-accent hover:bg-ui-accent-hover disabled:opacity-50 disabled:cursor-not-allowed text-ui-accent-ink text-xs font-semibold transition shadow-sm flex items-center justify-center gap-1.5 shrink-0"
                >
                  {isSavingNotifications ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Save Email
                </button>
                <button
                  type="button"
                  data-testid="send-test-alert-btn"
                  disabled={!isAdmin || isSendingTestAlert}
                  onClick={handleSendTestAlert}
                  className="px-3.5 py-2.5 rounded-lg border border-ui-border bg-ui-card text-ui-body hover:bg-ui-subtle disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold transition flex items-center justify-center gap-1.5 shrink-0"
                >
                  {isSendingTestAlert ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-ui-accent" />
                  ) : (
                    <Send className="w-3.5 h-3.5 text-ui-muted" />
                  )}
                  Send Test Ping
                </button>
              </div>

              <p className="text-[11px] text-ui-muted">
                Purchase requisition alerts, manager approvals, and automated threshold warnings will be routed to this mailbox.
              </p>
            </div>

            {/* Radio options for Approval emails */}
            <div className="space-y-2.5">
              <label className="text-xs font-bold text-ui-body block">
                Purchase Order Requisition Alerts
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  { id: "instant" as const, label: "Instant Email", desc: "Alert immediately when order exceeds threshold" },
                  { id: "none" as const, label: "Muted", desc: "Only view in Approvals portal without emails" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!isAdmin}
                    onClick={() => handleApprovalEmailChange(opt.id)}
                    className={`p-3 rounded-xl border text-left transition disabled:opacity-60 disabled:cursor-not-allowed ${
                      approvalEmailPref === opt.id
                        ? "border-ui-accent bg-ui-accent-soft/50 text-ui-ink ring-1 ring-ui-accent/40"
                        : "border-ui-border hover:border-ui-accent/40 bg-ui-card text-ui-ink"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">{opt.label}</span>
                      {approvalEmailPref === opt.id && <Check className="w-3.5 h-3.5 text-ui-accent" />}
                    </div>
                    <p className="text-[11px] text-ui-muted mt-1">{opt.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Toggle row: Low Stock */}
            <div className="pt-4 border-t border-ui-divider flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
              <div className="min-w-0">
                <span className="text-xs font-bold text-ui-ink block">
                  Inventory Low-Stock Warning
                </span>
                <span className="text-[11px] text-ui-muted">
                  Notify store administrators as soon as an item has 5 or fewer items remaining.
                </span>
              </div>
              <button
                type="button"
                data-testid="low-stock-alerts-toggle"
                disabled={!isAdmin}
                onClick={handleLowStockToggle}
                className={`relative inline-flex h-6 w-11 shrink-0 self-start sm:self-auto rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${
                  !isAdmin ? "" : "cursor-pointer "
                }${
                  lowStockAlerts ? "bg-ui-accent" : "bg-slate-300 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`toggle-knob pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                    lowStockAlerts ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
