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
  Sparkles,
  UserPlus,
  Check,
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
  departmentId: string;
  authProvider: "clerk" | "session" | "demo";
}

interface SavedAccount {
  id: string;
  name: string;
  email: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  departmentId: string;
  authProvider: "session" | "demo";
  isActive: boolean;
}

const DEMO_PERSONAS = [
  { id: "user-alice-emp", name: "Alice Vance", role: "EMPLOYEE", department: "Engineering", targetPath: "/" },
  { id: "user-bob-emp", name: "Bob Miller", role: "EMPLOYEE", department: "Marketing", targetPath: "/" },
  { id: "user-carol-mgr", name: "Carol Chen", role: "MANAGER", department: "Engineering", targetPath: "/admin" },
  { id: "user-dave-adm", name: "Dave Vance", role: "ADMIN", department: "Operations", targetPath: "/admin" },
];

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

export function PersonaSwitcher({ variant = "light", collapsed = false }: PersonaSwitcherProps) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);
  const [demoModeEnabled, setDemoModeEnabled] = useState(false);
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
        setDemoModeEnabled(Boolean(data.demoModeEnabled));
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
        setSavedAccounts((prev) => prev.filter((a) => a.id !== accountId));
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleSwitchDemoPersona = async (persona: (typeof DEMO_PERSONAS)[number]) => {
    setIsBusy(true);
    try {
      const res = await fetch("/api/auth/demo-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personaId: persona.id }),
      });
      if (res.ok) {
        setIsOpen(false);
        window.location.assign(persona.targetPath);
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
          collapsed ? "w-9" : "w-36"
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
        className={`inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition ${
          isDark || isNavbar
            ? "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink"
            : "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink"
        }`}
      >
        <LogIn className="w-3.5 h-3.5" />
        {!collapsed && <span>Sign In</span>}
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
        className={`flex items-center gap-2.5 rounded-xl border transition ${
          collapsed ? "p-1.5 justify-center w-full" : "px-3 py-1.5"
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
            <div className="text-left min-w-0">
              <p className="text-xs font-semibold truncate max-w-[120px]">{user.name}</p>
              <p className="text-[10px] opacity-70 uppercase tracking-wider font-bold">
                {user.role}
              </p>
            </div>
            <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
          </>
        )}
      </button>

      {isOpen && (
        <div
          className={`absolute z-50 mt-2 w-72 rounded-xl border shadow-xl p-2 space-y-1.5 ${
            isDark
              ? "dark left-0 bottom-full mb-2 bg-slate-900 border-slate-700 text-slate-200"
              : "right-0 bg-ui-card border-ui-border text-ui-ink"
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

          {demoModeEnabled && (
            <div className={`pt-1.5 border-t space-y-1 ${isDark ? "border-slate-800" : "border-ui-divider"}`}>
              <div className="px-2.5 py-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                <Sparkles className="w-3 h-3" />
                <span>Demo Personas</span>
              </div>
              {DEMO_PERSONAS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleSwitchDemoPersona(p)}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left transition ${
                    user.id === p.id
                      ? isDark
                        ? "bg-indigo-600/20 text-indigo-300 font-semibold"
                        : "bg-ui-accent-soft text-ui-accent-soft-ink font-semibold"
                      : isDark
                        ? "hover:bg-slate-800"
                        : "hover:bg-ui-subtle"
                  }`}
                >
                  <span className="truncate flex items-center gap-1.5">
                    {user.id === p.id && <Check className="w-3 h-3" />}
                    {p.name}
                  </span>
                  <span className="text-[10px] font-bold opacity-75">{p.role}</span>
                </button>
              ))}
            </div>
          )}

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
