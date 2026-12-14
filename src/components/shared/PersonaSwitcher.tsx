"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  ChevronDown,
  LogOut,
  Shield,
  Store,
  User as UserIcon,
  LogIn,
  UserPlus,
  X,
  Users,
} from "lucide-react";

interface PersonaSwitcherProps {
  variant?: "light" | "dark" | "navbar";
  collapsed?: boolean;
}

interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  departmentId: string | null;
  authProvider: "session";
}

interface SavedAccount {
  id: string;
  name: string;
  email: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  departmentId: string | null;
  authProvider: "session";
  isActive: boolean;
}

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("") || "U"
  );
}

function notifyAuthSessionChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("auth-session-changed"));
  }
}

function clearCartStorageKeys(clearAll: boolean, targetUserId?: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (clearAll) {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith("office_store_cart_")) {
          localStorage.removeItem(key);
        }
      }
      return;
    }
    if (targetUserId) {
      localStorage.removeItem(`office_store_cart_${targetUserId}`);
    }
  } catch {
    // Ignore restricted storage access
  }
}

export function PersonaSwitcher({ variant = "light", collapsed = false }: PersonaSwitcherProps) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setUser(data.authenticated ? data.user : null);
        setSavedAccounts(Array.isArray(data.accounts) ? data.accounts : []);
      })
      .catch(() => {
        if (active) {
          setUser(null);
          setSavedAccounts([]);
        }
      })
      .finally(() => {
        if (active) setIsLoaded(true);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const handleLogout = async (clearAll = false) => {
    setIsBusy(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(clearAll ? { all: true } : {}),
      });
    } finally {
      clearCartStorageKeys(clearAll, user?.id ?? null);
      notifyAuthSessionChanged();
      window.location.assign("/login");
    }
  };

  const handleSwitchAccount = async (account: SavedAccount) => {
    if (account.isActive || isBusy) return;
    setIsBusy(true);
    try {
      const res = await fetch("/api/auth/switch-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: account.id }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const role = data?.user?.role || account.role;
        setIsOpen(false);
        clearCartStorageKeys(false, user?.id ?? null);
        notifyAuthSessionChanged();
        window.location.assign(role === "ADMIN" || role === "MANAGER" ? "/admin" : "/");
      } else {
        setSavedAccounts((prev) => prev.filter((a) => a.id !== account.id));
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemoveSavedAccount = async (e: React.MouseEvent, accountId: string) => {
    e.stopPropagation();
    if (isBusy) return;
    setIsBusy(true);
    try {
      const res = await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: accountId }),
      });
      if (res.ok) {
        clearCartStorageKeys(false, accountId);
        setSavedAccounts((prev) => prev.filter((a) => a.id !== accountId));
        notifyAuthSessionChanged();
      }
    } finally {
      setIsBusy(false);
    }
  };

  const isDark = variant === "dark";
  const isNavbar = variant === "navbar";

  if (!isLoaded) {
    return (
      <div
        className={`h-9 rounded-lg animate-pulse ${
          collapsed ? "w-9" : isNavbar ? "w-9 sm:w-36" : "w-36"
        } ${
          isDark
            ? "bg-slate-800"
            : isNavbar
              ? "bg-ui-nav-surface"
              : "bg-ui-subtle"
        }`}
      />
    );
  }

  if (!user) {
    return (
      <Link
        href="/login"
        aria-label="Sign In"
        className={`inline-flex items-center justify-center gap-2 ${
          isNavbar ? "px-2.5 sm:px-3" : "px-3"
        } py-2 rounded-lg text-xs font-semibold transition ${
          isDark || isNavbar
            ? "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink"
            : "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink"
        }`}
      >
        <LogIn className="w-3.5 h-3.5" />
        {!collapsed && <span className={isNavbar ? "hidden sm:inline" : ""}>Sign In</span>}
      </Link>
    );
  }

  const initials = getInitials(user.name);
  const otherAccounts = savedAccounts.filter((a) => a.id !== user.id);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="account-switcher-trigger"
        onClick={() => setIsOpen((o) => !o)}
        aria-label={`${user.name} (${user.role})`}
        aria-expanded={isOpen}
        className={`flex items-center gap-2 sm:gap-2.5 rounded-xl border transition ${
          collapsed
            ? "p-1.5 justify-center w-full"
            : isNavbar
              ? "p-1.5 sm:px-3 sm:py-1.5"
              : "px-3 py-1.5"
        } ${
          isDark
            ? "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
            : isNavbar
              ? "bg-ui-nav-surface border-ui-nav-surface-border text-ui-nav-ink hover:opacity-90"
              : "bg-ui-card border-ui-border text-ui-body hover:bg-ui-subtle"
        }`}
        title={`${user.name} (${user.role})`}
      >
        <span className="w-7 h-7 rounded-lg bg-ui-accent text-ui-accent-ink text-xs font-bold flex items-center justify-center shrink-0">
          {initials}
        </span>

        {!collapsed && (
          <>
            <div className={`text-left min-w-0 ${isNavbar ? "hidden sm:block" : ""}`}>
              <p className="text-xs font-semibold truncate max-w-[120px]">{user.name}</p>
              <p className="text-[10px] opacity-70 uppercase tracking-wider font-bold">
                {user.role}
              </p>
            </div>
            <ChevronDown className={`w-3.5 h-3.5 opacity-60 shrink-0 ${isNavbar ? "hidden sm:block" : ""}`} />
          </>
        )}
      </button>

      {isOpen && (
        <div
          className={`z-50 rounded-xl border shadow-xl p-2 space-y-1.5 max-h-[min(75vh,calc(100vh-5.5rem))] overflow-y-auto ${
            isDark
              ? "dark absolute left-0 bottom-full mb-2 w-[min(17.5rem,calc(100vw-2.5rem))] sm:w-72 bg-slate-900 border-slate-700 text-slate-200"
              : "fixed inset-x-3 top-[4.25rem] sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-72 bg-ui-card border-ui-border text-ui-ink"
          }`}
        >
          <div className={`px-2.5 py-2 border-b ${isDark ? "border-slate-800" : "border-ui-divider"}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <UserIcon className={`w-3.5 h-3.5 shrink-0 ${isDark ? "text-indigo-400" : "text-ui-accent-soft-ink"}`} />
                <p className="text-xs font-bold truncate">{user.name}</p>
              </div>
              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ui-badge-success shrink-0">
                Active
              </span>
            </div>
            <p className="text-[11px] opacity-70 truncate mt-0.5">{user.email}</p>
          </div>

          {(user.role === "ADMIN" || user.role === "MANAGER") && (
            <Link
              href="/admin"
              onClick={() => setIsOpen(false)}
              className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition ${
                isDark ? "hover:bg-slate-800" : "hover:bg-ui-subtle"
              }`}
            >
              <Shield className={`w-3.5 h-3.5 ${isDark ? "text-indigo-400" : "text-ui-accent-soft-ink"}`} />
              <span>Admin Portal</span>
            </Link>
          )}

          <Link
            href="/"
            onClick={() => setIsOpen(false)}
            className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition ${
              isDark ? "hover:bg-slate-800" : "hover:bg-ui-subtle"
            }`}
          >
            <Store className="w-3.5 h-3.5 text-emerald-500" />
            <span>Storefront Catalog</span>
          </Link>

          {/* Multi-Account Switcher Section */}
          <div className={`pt-1.5 border-t space-y-1 ${isDark ? "border-slate-800" : "border-ui-divider"}`}>
            <div className="px-2.5 py-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider opacity-60">
              <span className="flex items-center gap-1.5">
                <Users className="w-3 h-3" />
                Switch Account ({Math.max(1, savedAccounts.length)})
              </span>
            </div>

            {otherAccounts.map((acc) => (
              <div
                key={acc.id}
                className={`flex items-center gap-1 rounded-lg transition pr-1 ${
                  isDark ? "hover:bg-slate-800" : "hover:bg-ui-subtle"
                }`}
              >
                <button
                  type="button"
                  disabled={isBusy}
                  data-testid={`switch-account-${acc.id}`}
                  onClick={() => handleSwitchAccount(acc)}
                  className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 text-left disabled:opacity-50"
                >
                  <span
                    className={`w-6 h-6 rounded-md text-[10px] font-bold flex items-center justify-center shrink-0 ${
                      isDark
                        ? "bg-indigo-500/20 text-indigo-300"
                        : "bg-ui-accent-soft text-ui-accent-soft-ink border border-ui-accent-soft-border"
                    }`}
                  >
                    {getInitials(acc.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold truncate">{acc.name}</span>
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                          isDark
                            ? "bg-indigo-500/20 text-indigo-300"
                            : "bg-ui-accent-soft text-ui-accent-soft-ink"
                        }`}
                      >
                        {acc.role}
                      </span>
                    </div>
                    <p className="text-[10px] opacity-75 truncate">{acc.email}</p>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={(e) => handleRemoveSavedAccount(e, acc.id)}
                  title={`Sign out ${acc.name}`}
                  aria-label={`Sign out ${acc.name}`}
                  className="p-1 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 transition shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}

            <Link
              href="/login?add_account=1"
              data-testid="add-account-link"
              onClick={() => setIsOpen(false)}
              className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold transition ${
                isDark
                  ? "text-indigo-400 hover:bg-indigo-950/50"
                  : "text-ui-accent-soft-ink hover:bg-ui-accent-soft"
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add another account</span>
            </Link>
          </div>

          <div className={`pt-1 border-t space-y-0.5 ${isDark ? "border-slate-800" : "border-ui-divider"}`}>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleLogout(false)}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>

            {savedAccounts.length > 1 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleLogout(true)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-ui-muted hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition"
              >
                <LogOut className="w-3 h-3" />
                <span>Sign Out All Accounts</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
