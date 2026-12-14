"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Package,
  ClipboardCheck,
  Settings,
  ScrollText,
  Users,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
} from "lucide-react";
import { PersonaSwitcher } from "@/components/shared/PersonaSwitcher";
import { useBranding } from "@/hooks/useBranding";
import { sanitizeSafeUrl } from "@/lib/security/url";

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
  adminOnly?: boolean;
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const { companyName, logoUrl } = useBranding();
  const safeLogoUrl = sanitizeSafeUrl(logoUrl, { allowDataImage: true });
  const [logoError, setLogoError] = useState(false);
  const [authState, setAuthState] = useState<"checking" | "authorized" | "unauthorized">("checking");
  const [userRole, setUserRole] = useState<"ADMIN" | "MANAGER" | null>(null);

  useEffect(() => {
    setLogoError(false);
  }, [safeLogoUrl]);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Close mobile drawer on Escape key
  useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen]);

  // Verify admin/manager authorization before mounting privileged controls
  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        const role = data?.user?.role;
        if (data?.authenticated && (role === "ADMIN" || role === "MANAGER")) {
          setUserRole(role);
          setAuthState("authorized");
        } else {
          setUserRole(null);
          setAuthState("unauthorized");
          window.location.assign(`/login?redirect=${encodeURIComponent(pathname || "/admin")}`);
        }
      })
      .catch(() => {
        if (!active) return;
        setAuthState("unauthorized");
        window.location.assign("/login");
      });

    return () => {
      active = false;
    };
  }, [pathname]);

  // Fetch pending approvals count for badge
  useEffect(() => {
    if (authState !== "authorized") return;

    const fetchApprovals = async () => {
      try {
        const apprRes = await fetch("/api/admin/approvals");
        if (apprRes.ok) {
          const data = await apprRes.json();
          setPendingCount(data.count || 0);
        }
      } catch {
        // Silently fail polling
      }
    };

    fetchApprovals();
    const interval = setInterval(fetchApprovals, 30_000);
    return () => clearInterval(interval);
  }, [authState]);

  const allNavItems: NavItem[] = [
    {
      href: "/admin",
      label: "Dashboard",
      icon: <LayoutDashboard className="w-5 h-5" />,
    },
    {
      href: "/admin/catalog",
      label: "Catalog",
      icon: <Package className="w-5 h-5" />,
      adminOnly: true,
    },
    {
      href: "/admin/approvals",
      label: "Approvals",
      icon: <ClipboardCheck className="w-5 h-5" />,
      badge: pendingCount,
    },
    {
      href: "/admin/settings",
      label: "Settings",
      icon: <Settings className="w-5 h-5" />,
    },
    {
      href: "/admin/audit-logs",
      label: "Audit Logs",
      icon: <ScrollText className="w-5 h-5" />,
      adminOnly: true,
    },
    {
      href: "/admin/users",
      label: "Users",
      icon: <Users className="w-5 h-5" />,
      adminOnly: true,
    },
  ];

  const navItems = allNavItems.filter(
    (item) => !item.adminOnly || userRole === "ADMIN"
  );

  const isActive = (href: string) => {
    if (href === "/admin") return pathname === "/admin";
    return pathname.startsWith(href);
  };

  if (authState !== "authorized") {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center px-4 text-center text-sm font-medium">
        {authState === "checking" ? "Verifying administrator session..." : "Redirecting to sign in..."}
      </div>
    );
  }

  return (
    <div className="min-h-screen ui-canvas-bg text-ui-ink flex flex-col md:flex-row font-sans transition-colors duration-200">
      {/* Mobile Top Bar */}
      <header className="md:hidden sticky top-0 z-30 h-14 px-3 bg-ui-sidebar text-ui-sidebar-ink border-b border-ui-sidebar-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            data-testid="admin-mobile-menu-toggle"
            aria-expanded={mobileOpen}
            aria-label="Open navigation menu"
            onClick={() => setMobileOpen(true)}
            className="p-2 -ml-1 rounded-lg text-ui-sidebar-muted hover:text-ui-sidebar-ink hover:bg-white/10 transition shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="w-8 h-8 bg-white/10 rounded-lg flex items-center justify-center shrink-0 overflow-hidden">
            {safeLogoUrl && !logoError ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={safeLogoUrl}
                alt={companyName}
                className="w-full h-full object-contain p-1"
                onError={() => setLogoError(true)}
              />
            ) : (
              <Briefcase className="w-4 h-4 text-ui-sidebar-ink" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-black text-sm leading-tight truncate">{companyName}</span>
            <span className="text-[10px] text-ui-sidebar-muted font-medium tracking-wide truncate">
              {userRole === "MANAGER" ? "Manager Portal" : "Admin Panel"}
            </span>
          </div>
        </div>
      </header>

      {/* Mobile Drawer Backdrop */}
      {mobileOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
          className="md:hidden fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm"
        />
      )}

      {/* Sidebar (Slide-over drawer on < md, sticky collapsible sidebar on md+) */}
      <aside
        data-testid="admin-sidebar"
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-ui-sidebar text-ui-sidebar-ink border-r border-ui-sidebar-border flex flex-col transition-all duration-300 ${
          mobileOpen ? "translate-x-0 visible" : "-translate-x-full invisible md:visible"
        } md:translate-x-0 md:sticky md:top-0 md:h-screen md:shrink-0 ${
          collapsed ? "md:w-16" : "md:w-64"
        }`}
      >
        {/* Sidebar Header */}
        <div className="flex items-center justify-between gap-2 px-4 h-16 border-b border-ui-sidebar-border shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 bg-white/10 rounded-lg flex items-center justify-center shrink-0 overflow-hidden">
              {safeLogoUrl && !logoError ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={safeLogoUrl}
                  alt={companyName}
                  className="w-full h-full object-contain p-1"
                  onError={() => setLogoError(true)}
                />
              ) : (
                <Briefcase className="w-5 h-5 text-ui-sidebar-ink" />
              )}
            </div>
            <div className={`flex flex-col min-w-0 ${collapsed ? "md:hidden" : ""}`}>
              <span className="font-black text-sm leading-tight truncate">{companyName}</span>
              <span className="text-[10px] text-ui-sidebar-muted font-medium tracking-wide">
                {userRole === "MANAGER" ? "Manager Portal" : "Admin Panel"}
              </span>
            </div>
          </div>
          <button
            type="button"
            data-testid="admin-mobile-menu-close"
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
            className="md:hidden p-1.5 rounded-lg text-ui-sidebar-muted hover:text-ui-sidebar-ink hover:bg-white/10 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 py-4 space-y-1 px-2 overflow-y-auto">
          {navItems.map((item) => {
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                data-testid={`nav-${item.label.toLowerCase().replace(/\s/g, "-")}`}
                title={collapsed ? item.label : undefined}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors relative ${
                  active
                    ? "bg-ui-accent text-ui-accent-ink shadow-sm"
                    : "text-ui-sidebar-muted hover:text-ui-sidebar-ink hover:bg-white/10"
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className={`truncate ${collapsed ? "md:hidden" : ""}`}>{item.label}</span>
                {item.badge && item.badge > 0 ? (
                  <span
                    data-testid="pending-approvals-badge"
                    className={`${
                      collapsed
                        ? "md:absolute md:-top-1 md:-right-1 md:w-5 md:h-5 md:text-[10px] ml-auto px-2 py-0.5 text-[11px] md:px-0 md:py-0"
                        : "ml-auto px-2 py-0.5 text-[11px]"
                    } bg-amber-500 text-white font-bold rounded-full flex items-center justify-center`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        {/* Sidebar Footer — Persona Switcher + Collapse */}
        <div className="border-t border-ui-sidebar-border px-3 py-3 space-y-2 shrink-0">
          <PersonaSwitcher variant="dark" collapsed={collapsed && !mobileOpen} />
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            data-testid="sidebar-toggle"
            className="hidden md:flex w-full items-center justify-center gap-2 py-2 rounded-lg text-ui-sidebar-muted hover:text-ui-sidebar-ink hover:bg-white/10 transition text-xs"
          >
            {collapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <>
                <ChevronLeft className="w-4 h-4" />
                <span>Collapse</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
          {children}
        </div>
      </main>
    </div>
  );
}
