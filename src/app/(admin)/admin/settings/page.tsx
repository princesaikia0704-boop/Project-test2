"use client";

import React, { useState, useEffect, useCallback } from "react";
import { DynamicRuleBuilder } from "@/components/admin/DynamicRuleBuilder";
import {
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Sun,
  Moon,
  Monitor,
  Palette,
  Bell,
  Shield,
  Download,
  Database,
  Sparkles,
  Check,
  Sliders,
  Layers,
  Mail,
  Save,
  Send,
  Upload,
} from "lucide-react";

interface StoreConfig {
  auto_approve_limit_cents: number;
  company_name: string;
  primary_color: string;
  logo_url: string;
  notification_email?: string;
  approval_alert_mode?: "instant" | "daily" | "none";
  low_stock_alerts_enabled?: boolean;
  weekly_digest_enabled?: boolean;
}

type SettingsTab = "appearance" | "rules" | "notifications" | "system";
type ThemeMode = "light" | "dark" | "system";

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");

  // Role & Developer Site Detection
  const [isDeveloper, setIsDeveloper] = useState(false);
  const [userRole, setUserRole] = useState<string>("MANAGER");

  // Store Config State
  const [config, setConfig] = useState<StoreConfig | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "success" | "error">("idle");

  // Theme & Appearance State
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [compactDensity, setCompactDensity] = useState(false);

  // Notification Preferences State (Persisted in PostgreSQL store_settings)
  const [notificationEmail, setNotificationEmail] = useState<string>("");
  const [isSavingNotifications, setIsSavingNotifications] = useState(false);
  const [isSendingTestAlert, setIsSendingTestAlert] = useState(false);
  const [notificationFeedback, setNotificationFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [approvalEmailPref, setApprovalEmailPref] = useState<"instant" | "daily" | "none">("instant");
  const [lowStockAlerts, setLowStockAlerts] = useState(true);
  const [weeklyDigest, setWeeklyDigest] = useState(true);

  // System & Action Feedback
  const [systemFeedback, setSystemFeedback] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);

  // Detect Persona & Role for Developer Site gating
  useEffect(() => {
    if (typeof window === "undefined") return;

    const checkDeveloperRole = async () => {
      try {
        const res = await fetch("/api/auth/me");
        if (!res.ok) {
          setUserRole("MANAGER");
          setIsDeveloper(false);
          setActiveTab((curr) => (curr === "system" ? "appearance" : curr));
          return;
        }
        const data = await res.json();
        const role = String(data?.user?.role || "").toUpperCase();
        const effectiveRole = role || "EMPLOYEE";
        setUserRole(effectiveRole);

        // System & Maintenance section is strictly restricted to server-authenticated ADMIN
        const isDev = Boolean(data?.authenticated) && effectiveRole === "ADMIN";
        setIsDeveloper(isDev);

        if (!isDev) {
          setActiveTab((curr) => (curr === "system" ? "appearance" : curr));
        }
      } catch {
        setIsDeveloper(false);
        setActiveTab((curr) => (curr === "system" ? "appearance" : curr));
      }
    };

    checkDeveloperRole();
  }, []);

  // Initialize Theme from localStorage / DOM on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedTheme = (localStorage.getItem("app_theme") as ThemeMode) || "light";
    setTheme(savedTheme);

    const savedCompact = localStorage.getItem("app_compact") === "true";
    setCompactDensity(savedCompact);
    if (savedCompact) {
      document.documentElement.setAttribute("data-compact", "true");
    } else {
      document.documentElement.removeAttribute("data-compact");
    }
  }, []);

  // Theme Switcher Handler
  const handleThemeChange = (newTheme: ThemeMode) => {
    setTheme(newTheme);
    localStorage.setItem("app_theme", newTheme);

    const root = document.documentElement;
    if (newTheme === "dark") {
      root.classList.add("dark");
    } else if (newTheme === "light") {
      root.classList.remove("dark");
    } else {
      // System mode
      const isSystemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      if (isSystemDark) {
        root.classList.add("dark");
      } else {
        root.classList.remove("dark");
      }
    }
  };

  const handleCompactToggle = () => {
    const next = !compactDensity;
    setCompactDensity(next);
    localStorage.setItem("app_compact", String(next));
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

  const handleApprovalEmailChange = async (val: "instant" | "daily" | "none") => {
    const previous = approvalEmailPref;
    setApprovalEmailPref(val);
    const ok = await saveNotificationUpdates(
      { approval_alert_mode: val },
      `Purchase order alert mode set to ${val}.`
    );
    if (!ok) setApprovalEmailPref(previous);
  };

  const handleLowStockToggle = async () => {
    const previous = lowStockAlerts;
    const next = !lowStockAlerts;
    setLowStockAlerts(next);
    const ok = await saveNotificationUpdates(
      { low_stock_alerts_enabled: next },
      `Low-stock alerts ${next ? "enabled" : "disabled"}.`
    );
    if (!ok) setLowStockAlerts(previous);
  };

  const handleWeeklyDigestToggle = async () => {
    const previous = weeklyDigest;
    const next = !weeklyDigest;
    setWeeklyDigest(next);
    const ok = await saveNotificationUpdates(
      { weekly_digest_enabled: next },
      `Weekly department spend summary ${next ? "enabled" : "disabled"}.`
    );
    if (!ok) setWeeklyDigest(previous);
  };

  // Helper to apply dynamic brand color with WCAG-safe dark mode contrast
  const applyBrandColor = (hex?: string) => {
    if (!hex || !/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(hex)) return;
    const clean = hex.replace("#", "");
    const bigint = parseInt(clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean, 16);
    if (!isNaN(bigint)) {
      const r = (bigint >> 16) & 255;
      const g = (bigint >> 8) & 255;
      const b = bigint & 255;
      const rgb = `${r} ${g} ${b}`;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const mixWhite = (ratio: number) =>
        `${Math.round(r + (255 - r) * ratio)} ${Math.round(g + (255 - g) * ratio)} ${Math.round(b + (255 - b) * ratio)}`;
      const scaleRgb = (factor: number) =>
        `${Math.round(r * factor)} ${Math.round(g * factor)} ${Math.round(b * factor)}`;

      const root = document.documentElement;
      root.style.setProperty("--accent-500", rgb);
      root.style.setProperty("--accent-600", rgb);
      root.style.setProperty("--accent-700", rgb);

      if (lum < 75) {
        if (maxC - minC <= 35) {
          root.style.setProperty("--accent-dark-fill", "79 70 229");
          root.style.setProperty("--accent-dark-hover", "99 102 241");
          root.style.setProperty("--accent-dark-text", "129 140 248");
        } else {
          root.style.setProperty("--accent-dark-fill", mixWhite(0.35));
          root.style.setProperty("--accent-dark-hover", mixWhite(0.48));
          root.style.setProperty("--accent-dark-text", mixWhite(0.65));
        }
      } else if (lum < 155) {
        root.style.setProperty("--accent-dark-fill", rgb);
        root.style.setProperty("--accent-dark-hover", mixWhite(0.18));
        root.style.setProperty("--accent-dark-text", mixWhite(0.52));
      } else {
        root.style.setProperty("--accent-dark-fill", scaleRgb(0.78));
        root.style.setProperty("--accent-dark-hover", scaleRgb(0.66));
        root.style.setProperty("--accent-dark-text", rgb);
      }

      root.setAttribute("data-accent", "custom");
    }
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
          localStorage.setItem("app_company_name", conf.company_name);
        }
        if (conf?.logo_url !== undefined) {
          localStorage.setItem("app_logo_url", conf.logo_url);
        }
        if (conf?.primary_color) {
          localStorage.setItem("app_primary_color", conf.primary_color);
          applyBrandColor(conf.primary_color);
        }
        if (typeof conf?.notification_email === "string") {
          setNotificationEmail(conf.notification_email);
        }
        if (
          conf?.approval_alert_mode === "instant" ||
          conf?.approval_alert_mode === "daily" ||
          conf?.approval_alert_mode === "none"
        ) {
          setApprovalEmailPref(conf.approval_alert_mode);
        }
        if (typeof conf?.low_stock_alerts_enabled === "boolean") {
          setLowStockAlerts(conf.low_stock_alerts_enabled);
        }
        if (typeof conf?.weekly_digest_enabled === "boolean") {
          setWeeklyDigest(conf.weekly_digest_enabled);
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
          localStorage.setItem("app_company_name", updates.company_name);
          document.title = `${updates.company_name} — Corporate Supply Management`;
        }
        if (updates.primary_color) {
          localStorage.setItem("app_primary_color", updates.primary_color);
          applyBrandColor(updates.primary_color);
        }
        if (updates.logo_url !== undefined) {
          localStorage.setItem("app_logo_url", updates.logo_url);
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

  // Download System JSON Backup
  const handleExportBackup = async () => {
    try {
      const [prodRes, catRes, configRes, auditRes] = await Promise.all([
        fetch("/api/admin/products"),
        fetch("/api/admin/categories"),
        fetch("/api/admin/store-config"),
        fetch("/api/admin/audit-logs?limit=100"),
      ]);

      const [productsData, categoriesData, configData, auditData] = await Promise.all([
        prodRes.json(),
        catRes.json(),
        configRes.json(),
        auditRes.json(),
      ]);

      const backupPayload = {
        exportedAt: new Date().toISOString(),
        version: "1.0",
        environment: "Phase 1 - In-Memory Mock",
        storeConfig: configData?.config || config,
        products: productsData?.products || [],
        categories: categoriesData?.categories || [],
        recentAuditLogs: auditData?.logs || [],
      };

      const blob = new Blob([JSON.stringify(backupPayload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `office-store-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setSystemFeedback("Backup successfully downloaded!");
      setTimeout(() => setSystemFeedback(null), 4000);
    } catch (err) {
      console.error("Failed to generate backup", err);
      setSystemFeedback("Backup generation failed.");
      setTimeout(() => setSystemFeedback(null), 4000);
    }
  };

  // Restore System JSON Backup
  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const backup = JSON.parse(text);

      if (!backup.storeConfig && !backup.products) {
        setSystemFeedback("Invalid backup format: missing configuration or catalog data.");
        setTimeout(() => setSystemFeedback(null), 4000);
        return;
      }

      if (backup.storeConfig) {
        await fetch("/api/admin/store-config", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(backup.storeConfig),
        });
      }

      setSystemFeedback("System snapshot restored successfully! Configuration refreshed.");
      fetchConfig();
    } catch (err) {
      console.error("Failed to restore backup", err);
      setSystemFeedback("Failed to restore backup file.");
    } finally {
      setTimeout(() => setSystemFeedback(null), 4000);
      e.target.value = "";
    }
  };

  // Reset Demo Seed Data
  const handleResetDemoData = async () => {
    if (!window.confirm("Are you sure you want to reset all mock data to the original seed state? Your recent custom additions will be refreshed.")) {
      return;
    }

    setIsResetting(true);
    try {
      const res = await fetch("/api/admin/seed", { method: "POST" });
      if (res.ok) {
        setSystemFeedback("Database reset and re-seeded successfully!");
        fetchConfig();
      } else {
        setSystemFeedback("Reset failed.");
      }
    } catch {
      setSystemFeedback("Reset failed.");
    } finally {
      setIsResetting(false);
      setTimeout(() => setSystemFeedback(null), 4000);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white flex items-center gap-2.5">
            <span>Settings & Preferences</span>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              {isDeveloper ? "Developer Console" : "Manager Preferences"}
            </span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isDeveloper
              ? "Configure display themes, order approval thresholds, email alerts, and data maintenance."
              : "Configure display themes, order approval thresholds, and email alerts."}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {saveStatus === "success" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-300 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Settings saved!
            </span>
          )}
          {saveStatus === "error" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 dark:bg-rose-950/60 dark:text-rose-300 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800">
              <AlertTriangle className="w-3.5 h-3.5" />
              Save failed.
            </span>
          )}

          <button
            type="button"
            data-testid="settings-refresh-btn"
            onClick={fetchConfig}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-900/80 p-1.5 rounded-xl border border-slate-200 dark:border-slate-800 w-fit">
        <button
          type="button"
          data-testid="tab-appearance"
          onClick={() => setActiveTab("appearance")}
          className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
            activeTab === "appearance"
              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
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
              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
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
              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          <Bell className="w-3.5 h-3.5" />
          <span>Notifications</span>
        </button>
        {/* System & Maintenance — strictly restricted to Developer Site */}
        {isDeveloper && (
          <button
            type="button"
            data-testid="tab-system"
            onClick={() => setActiveTab("system")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === "system"
                ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Database className="w-3.5 h-3.5 text-indigo-500" />
            <span>System & Maintenance</span>
            <span className="text-[9px] uppercase tracking-wider font-extrabold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
              Dev Only
            </span>
          </button>
        )}
      </div>

      {/* Global Feedback Banner */}
      {systemFeedback && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <Sparkles className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{systemFeedback}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: APPEARANCE & THEMES                                               */}
      {/* ========================================================================= */}
      {activeTab === "appearance" && (
        <div className="space-y-6">
          {/* Theme Selector Card */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Sun className="w-4 h-4 text-amber-500" />
                Display Theme Mode
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Select your preferred visual style. Switches between light mode, dark mode, or auto-sync with your OS.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Light Mode Option */}
              <button
                type="button"
                data-testid="theme-light-btn"
                onClick={() => handleThemeChange("light")}
                className={`relative flex flex-col items-start p-4 rounded-xl border-2 text-left transition-all ${
                  theme === "light"
                    ? "border-indigo-600 bg-indigo-50/40 dark:bg-indigo-950/20 ring-1 ring-indigo-500"
                    : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900"
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center text-amber-600 dark:text-amber-400 mb-3">
                  <Sun className="w-4 h-4" />
                </div>
                <span className="font-bold text-sm text-slate-900 dark:text-white">Light Mode</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Crisp daylight appearance with light slate cards and dark typography.
                </span>
                {theme === "light" && (
                  <span className="absolute top-3 right-3 w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center">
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
                    ? "border-indigo-600 bg-indigo-50/40 dark:bg-indigo-950/20 ring-1 ring-indigo-500"
                    : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900"
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-indigo-100 dark:bg-indigo-900/40 flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-3">
                  <Moon className="w-4 h-4" />
                </div>
                <span className="font-bold text-sm text-slate-900 dark:text-white">Dark Mode</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Deep slate & charcoal styling designed to eliminate eye fatigue in low-light.
                </span>
                {theme === "dark" && (
                  <span className="absolute top-3 right-3 w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </button>

              {/* System Option */}
              <button
                type="button"
                data-testid="theme-system-btn"
                onClick={() => handleThemeChange("system")}
                className={`relative flex flex-col items-start p-4 rounded-xl border-2 text-left transition-all ${
                  theme === "system"
                    ? "border-indigo-600 bg-indigo-50/40 dark:bg-indigo-950/20 ring-1 ring-indigo-500"
                    : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900"
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 mb-3">
                  <Monitor className="w-4 h-4" />
                </div>
                <span className="font-bold text-sm text-slate-900 dark:text-white">System Auto</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Automatically syncs with your computer's day/night system settings.
                </span>
                {theme === "system" && (
                  <span className="absolute top-3 right-3 w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Display Density Switch */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-400" />
                Compact View Density
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Reduces row padding and margins in tables to display more items on larger screens.
              </p>
            </div>

            <button
              type="button"
              onClick={handleCompactToggle}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                compactDensity ? "bg-indigo-600" : "bg-slate-200 dark:bg-slate-700"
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
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-6">
          {isLoading ? (
            <div className="space-y-3">
              <div className="h-44 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
            </div>
          ) : config ? (
            <DynamicRuleBuilder currentConfig={config} onSave={handleSaveConfig} />
          ) : (
            <p className="text-xs text-slate-400">No configuration found.</p>
          )}

          {isSaving && (
            <div className="flex items-center gap-2 mt-4 text-xs text-slate-500 dark:text-slate-400">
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
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 space-y-6">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Bell className="w-4 h-4 text-indigo-500" />
                Manager & Approver Notification Preferences
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Configure when and how department managers receive requisition approval notifications.
              </p>
            </div>

            {/* Notification Recipient Email Input */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-indigo-500" />
                  Approver & Alert Recipient Email
                </label>
                {notificationFeedback && (
                  <span
                    className={`text-[11px] font-semibold flex items-center gap-1 ${
                      notificationFeedback.type === "success"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {notificationFeedback.type === "success" ? (
                      <Check className="w-3 h-3 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                    )}
                    {notificationFeedback.message}
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type="email"
                    data-testid="notification-email-input"
                    value={notificationEmail}
                    onChange={(e) => {
                      setNotificationEmail(e.target.value);
                      setNotificationFeedback(null);
                    }}
                    placeholder="e.g. approver@company.com"
                    className="w-full text-xs px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
                  />
                </div>
                <button
                  type="button"
                  data-testid="save-notification-email-btn"
                  disabled={isSavingNotifications}
                  onClick={handleSaveNotificationEmail}
                  className="px-3.5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold transition shadow-sm flex items-center justify-center gap-1.5 shrink-0"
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
                  disabled={isSendingTestAlert}
                  onClick={handleSendTestAlert}
                  className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold transition flex items-center justify-center gap-1.5 shrink-0"
                >
                  {isSendingTestAlert ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                  ) : (
                    <Send className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  Send Test Ping
                </button>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Purchase requisition alerts, manager approvals, and automated threshold warnings will be routed to this mailbox.
              </p>
            </div>

            {/* Radio options for Approval emails */}
            <div className="space-y-2.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                Purchase Order Requisition Alerts
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { id: "instant", label: "Instant Email", desc: "Alert immediately when order exceeds threshold" },
                  { id: "daily", label: "Daily Digest", desc: "Batch requisitions into a 9:00 AM morning email" },
                  { id: "none", label: "Muted", desc: "Only view in Approvals portal without emails" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleApprovalEmailChange(opt.id as any)}
                    className={`p-3 rounded-xl border text-left transition ${
                      approvalEmailPref === opt.id
                        ? "border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/30 text-indigo-900 dark:text-indigo-200"
                        : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">{opt.label}</span>
                      {approvalEmailPref === opt.id && <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Toggle row: Low Stock */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-slate-900 dark:text-white block">
                  Inventory Low-Stock Warning
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Notify store administrators as soon as an item has 5 or fewer items remaining.
                </span>
              </div>
              <button
                type="button"
                onClick={handleLowStockToggle}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  lowStockAlerts ? "bg-indigo-600" : "bg-slate-200 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`toggle-knob pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                    lowStockAlerts ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            {/* Toggle row: Weekly digest */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-slate-900 dark:text-white block">
                  Weekly Department Spend Summary
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Send automated Monday morning expense and requisition breakdown to department leads.
                </span>
              </div>
              <button
                type="button"
                onClick={handleWeeklyDigestToggle}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  weeklyDigest ? "bg-indigo-600" : "bg-slate-200 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`toggle-knob pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                    weeklyDigest ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: SYSTEM & MAINTENANCE (DEVELOPER SITE ONLY)                         */}
      {/* ========================================================================= */}
      {activeTab === "system" && isDeveloper && (
        <div className="space-y-6">
          {/* Developer Site Notice */}
          <div className="p-3.5 bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/80 rounded-xl text-xs text-indigo-900 dark:text-indigo-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4" />
              </div>
              <div>
                <span className="font-bold block">Developer Console Restricted</span>
                <span className="text-[11px] text-indigo-700 dark:text-indigo-300">
                  This section is exclusive to the Developer / Admin panel. It controls raw database operations, environment configurations, and JSON backups.
                </span>
              </div>
            </div>
            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-indigo-200/70 dark:bg-indigo-900 text-indigo-800 dark:text-indigo-200 shrink-0">
              Developer Site Only
            </span>
          </div>

          {/* Environment Status Card */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-500" />
              Runtime & Deployment State
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700">
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Database Mode</span>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  In-Memory Mock Store
                </span>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700">
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Active Currency</span>
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  INR — Indian Rupees (₹)
                </span>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700">
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Auth Engine</span>
                <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                  Role Cookie Persona Matrix
                </span>
              </div>
            </div>
          </div>

          {/* Backup & Export Data */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Download className="w-4 h-4 text-indigo-500" />
                Export System Snapshot (JSON)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-xl">
                Download a complete, offline JSON archive containing all products, categories, current store configuration, and recent audit logs.
              </p>
            </div>

            <button
              type="button"
              data-testid="export-backup-btn"
              onClick={handleExportBackup}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-indigo-500 transition shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Backup
            </button>
          </div>

          {/* Restore & Import Data */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Upload className="w-4 h-4 text-indigo-500" />
                Restore System Snapshot (JSON)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-xl">
                Upload a previously saved JSON snapshot archive (e.g. from Downloads) to quickly reload your store configuration, rules, and branding settings.
              </p>
            </div>

            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition cursor-pointer shrink-0">
              <Upload className="w-3.5 h-3.5" />
              <span>Choose Snapshot JSON</span>
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                data-testid="import-backup-input"
                onChange={handleImportBackup}
              />
            </label>
          </div>

          {/* Danger Zone: Reset Mock Seed State */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-rose-200 dark:border-rose-900/60 shadow-sm p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-rose-700 dark:text-rose-400 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                Reset Store to Clean Seed State
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-xl">
                Re-seeds the in-memory database with the default products, categories, sample orders, and original audit logs.
              </p>
            </div>

            <button
              type="button"
              data-testid="reset-seed-data-btn"
              onClick={handleResetDemoData}
              disabled={isResetting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50 shrink-0"
            >
              {isResetting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Resetting…</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reset Demo Data</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Access Denied Fallback for Non-Developer accessing Tab 4 */}
      {activeTab === "system" && !isDeveloper && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-8 text-center max-w-lg mx-auto my-6 space-y-3">
          <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 mx-auto">
            <Shield className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Developer Site Only</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            The System & Maintenance section is restricted to the Developer / Admin panel. Switch to Dave Administrator in the sidebar to access system backups and database maintenance.
          </p>
          <button
            type="button"
            onClick={() => setActiveTab("appearance")}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-indigo-500 transition"
          >
            Return to Appearance
          </button>
        </div>
      )}
    </div>
  );
}
