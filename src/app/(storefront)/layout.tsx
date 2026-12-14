import React from "react";
import { CartProvider } from "@/lib/cart-context";
import { StorefrontNavbar } from "@/components/storefront/StorefrontNavbar";

export default function StorefrontLayout({ children }: { children: React.ReactNode }) {
  return (
    <CartProvider>
      <div className="min-h-screen ui-canvas-bg text-ui-ink flex flex-col font-sans transition-colors duration-200">
        <StorefrontNavbar />
        <main className="flex-1 max-w-7xl w-full min-w-0 mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
          {children}
        </main>
        <footer className="border-t border-ui-border bg-ui-card py-6 px-4 text-center text-xs text-ui-muted">
          <p>© 2026 Office Store — Corporate Supply Management System</p>
        </footer>
      </div>
    </CartProvider>
  );
}
