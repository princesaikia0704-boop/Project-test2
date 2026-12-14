"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCart } from "@/lib/cart-context";
import { CartDrawer } from "@/components/storefront/CartDrawer";
import { ShoppingBag, Briefcase, Menu, X } from "lucide-react";
import { PersonaSwitcher } from "@/components/shared/PersonaSwitcher";
import { useBranding } from "@/hooks/useBranding";
import { sanitizeSafeUrl } from "@/lib/security/url";

export const StorefrontNavbar: React.FC = () => {
  const pathname = usePathname();
  const { totalItemCount, isDrawerOpen, openDrawer, closeDrawer } = useCart();
  const { companyName, logoUrl } = useBranding();
  const safeLogoUrl = sanitizeSafeUrl(logoUrl, { allowDataImage: true });
  const [logoError, setLogoError] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [safeLogoUrl]);

  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [pathname]);

  const navLinks = [
    { href: "/", label: "Catalog" },
    { href: "/cart", label: "Cart" },
    { href: "/orders", label: "My Orders" },
  ];

  return (
    <>
      <header className="sticky top-0 z-40 bg-ui-nav border-b border-ui-nav-border shadow-sm transition-colors duration-200">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2">
          {/* Logo & Store Name */}
          <div className="flex items-center gap-3 sm:gap-6 min-w-0 flex-1 md:flex-initial">
            <Link href="/" className="flex items-center gap-2 sm:gap-2.5 font-black text-ui-nav-ink text-base sm:text-lg min-w-0">
              <div className="w-8 h-8 sm:w-9 sm:h-9 bg-ui-nav-surface border border-ui-nav-surface-border rounded-lg flex items-center justify-center text-ui-nav-ink overflow-hidden shrink-0">
                {safeLogoUrl && !logoError ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={safeLogoUrl}
                    alt={companyName}
                    className="w-full h-full object-contain p-1"
                    onError={() => setLogoError(true)}
                  />
                ) : (
                  <Briefcase className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
              </div>
              <div className="flex flex-col min-w-0">
                <span className="leading-tight truncate">{companyName}</span>
                <span className="hidden sm:block text-[10px] text-ui-nav-muted font-medium tracking-wide">
                  Corporate Supplies
                </span>
              </div>
            </Link>

            {/* Desktop Navigation links */}
            <nav className="hidden md:flex items-center gap-1" aria-label="Primary Navigation">
              {navLinks.map((link) => {
                const isActive = pathname === link.href;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${isActive
                        ? "bg-ui-nav-surface text-ui-nav-ink border border-ui-nav-surface-border"
                        : "text-ui-nav-muted hover:text-ui-nav-ink hover:bg-ui-nav-surface/70"
                      }`}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Right Header Elements */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Unified persona switcher */}
            <PersonaSwitcher variant="navbar" />

            {/* Cart Button */}
            <button
              type="button"
              data-testid="cart-trigger-btn"
              onClick={openDrawer}
              className="relative p-2 rounded-lg bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink transition shadow-sm"
              aria-label="Open Cart"
            >
              <ShoppingBag className="w-5 h-5" />
              {totalItemCount > 0 && (
                <span
                  data-testid="cart-badge-count"
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-ui-accent-highlight text-white rounded-full text-[11px] font-bold flex items-center justify-center border-2 border-ui-nav shadow-sm"
                >
                  {totalItemCount}
                </span>
              )}
            </button>

            {/* Mobile Menu Toggle (< 768px) */}
            <button
              type="button"
              data-testid="mobile-nav-toggle"
              onClick={() => setIsMobileMenuOpen((prev) => !prev)}
              className="md:hidden p-2 rounded-lg bg-ui-nav-surface border border-ui-nav-surface-border text-ui-nav-ink hover:opacity-90 transition"
              aria-label={isMobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={isMobileMenuOpen}
            >
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Menu (< 768px) */}
        {isMobileMenuOpen && (
          <nav
            data-testid="mobile-nav-menu"
            aria-label="Mobile Navigation"
            className="md:hidden border-t border-ui-nav-border bg-ui-nav px-4 py-3 space-y-1 max-h-[calc(100vh-4rem)] overflow-y-auto"
          >
            {navLinks.map((link) => {
              const isActive = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className={`block px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    isActive
                      ? "bg-ui-nav-surface text-ui-nav-ink border border-ui-nav-surface-border"
                      : "text-ui-nav-muted hover:text-ui-nav-ink hover:bg-ui-nav-surface/70"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        )}
      </header>

      {/* Cart Drawer */}
      <CartDrawer isOpen={isDrawerOpen} onClose={closeDrawer} />
    </>
  );
};
