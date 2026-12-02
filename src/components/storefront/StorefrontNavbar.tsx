"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCart } from "@/lib/cart-context";
import { CartDrawer } from "@/components/storefront/CartDrawer";
import { ShoppingBag, Briefcase } from "lucide-react";
import { PersonaSwitcher } from "@/components/shared/PersonaSwitcher";
import { useBranding } from "@/hooks/useBranding";
import { sanitizeSafeUrl } from "@/lib/security/url";

export const StorefrontNavbar: React.FC = () => {
  const pathname = usePathname();
  const { totalItemCount, isDrawerOpen, openDrawer, closeDrawer } = useCart();
  const { companyName, logoUrl } = useBranding();
  const safeLogoUrl = sanitizeSafeUrl(logoUrl, { allowDataImage: true });
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [safeLogoUrl]);

  const navLinks = [
    { href: "/", label: "Catalog" },
    { href: "/cart", label: "Cart" },
    { href: "/orders", label: "My Orders" },
  ];

  return (
    <>
      <header className="sticky top-0 z-40 bg-ui-nav border-b border-ui-nav-border shadow-sm transition-colors duration-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Logo & Store Name */}
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2.5 font-black text-ui-nav-ink text-lg">
              <div className="w-9 h-9 bg-ui-nav-surface border border-ui-nav-surface-border rounded-lg flex items-center justify-center text-ui-nav-ink overflow-hidden shrink-0">
                {safeLogoUrl && !logoError ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={safeLogoUrl}
                    alt={companyName}
                    className="w-full h-full object-contain p-1"
                    onError={() => setLogoError(true)}
                  />
                ) : (
                  <Briefcase className="w-5 h-5" />
                )}
              </div>
              <div className="flex flex-col min-w-0">
                <span className="leading-tight truncate">{companyName}</span>
                <span className="text-[10px] text-ui-nav-muted font-medium tracking-wide">
                  Corporate Supplies
                </span>
              </div>
            </Link>

            {/* Navigation links */}
            <nav className="hidden md:flex items-center gap-1">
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
          <div className="flex items-center gap-3">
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
          </div>
        </div>
      </header>

      {/* Cart Drawer */}
      <CartDrawer isOpen={isDrawerOpen} onClose={closeDrawer} />
    </>
  );
};
