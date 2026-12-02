"use client";

import { useState, useEffect } from "react";
import { sanitizeSafeUrl } from "@/lib/security/url";

export interface LiveDepartmentBudget {
  id: string;
  departmentId: string;
  departmentName: string;
  totalCents: number;
  remainingCents: number;
  periodStart: string;
  periodEnd: string;
}

export interface LiveStoreConfig {
  companyName: string;
  logoUrl: string;
  autoApproveLimitCents: number | null;
  currency: string;
  budgets: LiveDepartmentBudget[];
  isLoaded: boolean;
}

function sanitizeCompanyName(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "Office Store";
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80);
  return cleaned || "Office Store";
}

/**
 * Fetches live store branding, dynamic approval thresholds, and role-scoped department budgets
 * from /api/admin/store-config without hardcoding static UI values.
 */
export function useStoreConfig(): LiveStoreConfig {
  const [companyName, setCompanyName] = useState<string>("Office Store");
  const [logoUrl, setLogoUrl] = useState<string>("");
  const [autoApproveLimitCents, setAutoApproveLimitCents] = useState<number | null>(null);
  const [currency, setCurrency] = useState<string>("INR");
  const [budgets, setBudgets] = useState<LiveDepartmentBudget[]>([]);
  const [isLoaded, setIsLoaded] = useState<boolean>(false);

  useEffect(() => {
    let active = true;

    const syncFromStorage = () => {
      try {
        const savedName = localStorage.getItem("app_company_name");
        if (savedName) {
          setCompanyName(sanitizeCompanyName(savedName));
        }
        const savedLogo = localStorage.getItem("app_logo_url");
        if (savedLogo) {
          setLogoUrl(sanitizeSafeUrl(savedLogo, { allowDataImage: true }) || "");
        } else {
          setLogoUrl("");
        }
      } catch {
        // Ignore restricted storage access
      }
    };

    syncFromStorage();

    fetch("/api/admin/store-config")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const conf = data.config;

        if (conf?.company_name) {
          const cleanName = sanitizeCompanyName(conf.company_name);
          setCompanyName(cleanName);
          try {
            localStorage.setItem("app_company_name", cleanName);
          } catch {}
        }

        if (conf?.logo_url !== undefined) {
          const safeLogo = sanitizeSafeUrl(conf.logo_url, { allowDataImage: true }) || "";
          setLogoUrl(safeLogo);
          try {
            localStorage.setItem("app_logo_url", safeLogo);
          } catch {}
        }

        if (typeof conf?.auto_approve_limit_cents === "number") {
          setAutoApproveLimitCents(conf.auto_approve_limit_cents);
        }

        if (typeof data.settings?.currency === "string" && data.settings.currency.trim()) {
          setCurrency(data.settings.currency.trim());
        }

        if (Array.isArray(data.budgets)) {
          setBudgets(data.budgets);
        }
      })
      .catch(() => {
        // Keep cached defaults if offline/unauthenticated
      })
      .finally(() => {
        if (active) setIsLoaded(true);
      });

    window.addEventListener("storage", syncFromStorage);
    return () => {
      active = false;
      window.removeEventListener("storage", syncFromStorage);
    };
  }, []);

  return { companyName, logoUrl, autoApproveLimitCents, currency, budgets, isLoaded };
}
