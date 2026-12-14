"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useMemo,
  useRef,
  useCallback,
} from "react";
import { Product } from "@/lib/db/schema";

export type StorefrontProduct = Omit<Product, "priceCents" | "lowStockThreshold"> & {
  priceCents?: number;
  lowStockThreshold?: number;
};

export interface CartItem {
  product: StorefrontProduct;
  quantity: number;
}

interface CartContextType {
  items: CartItem[];
  addToCart: (product: StorefrontProduct, quantity?: number) => void;
  updateQuantity: (productId: string, quantity: number) => void;
  removeFromCart: (productId: string) => void;
  clearCart: () => void;
  cartTotalCents: number;
  totalItemCount: number;
  isDepartmentUnassigned: boolean;
  isDrawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
}

interface CartState {
  ownerId: string | null;
  items: CartItem[];
  hydrated: boolean;
}

const CART_KEY_PREFIX = "office_store_cart_";

function stripCartProductPricing(product: StorefrontProduct): StorefrontProduct {
  const {
    priceCents: _priceCents,
    lowStockThreshold: _lowStockThreshold,
    ...safeProduct
  } = product;
  return safeProduct;
}

function getCartStorageKey(userId: string): string {
  return `${CART_KEY_PREFIX}${userId}`;
}

function isValidStoredCartItem(entry: unknown): entry is CartItem {
  if (!entry || typeof entry !== "object") return false;
  const candidate = entry as { product?: unknown; quantity?: unknown };
  if (!candidate.product || typeof candidate.product !== "object") return false;

  const product = candidate.product as Record<string, unknown>;
  if (typeof product.id !== "string" || product.id.trim().length === 0) return false;
  if (typeof product.name !== "string" || product.name.trim().length === 0) return false;
  if (
    product.priceCents !== undefined &&
    (typeof product.priceCents !== "number" ||
      !Number.isFinite(product.priceCents) ||
      product.priceCents < 0)
  ) {
    return false;
  }
  if (
    typeof product.stockQuantity !== "number" ||
    !Number.isInteger(product.stockQuantity) ||
    product.stockQuantity < 0
  ) {
    return false;
  }
  if (
    typeof candidate.quantity !== "number" ||
    !Number.isInteger(candidate.quantity) ||
    candidate.quantity <= 0
  ) {
    return false;
  }

  return true;
}

function parseStoredCart(raw: string | null): CartItem[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const validItems: CartItem[] = [];
    for (const entry of parsed) {
      if (!isValidStoredCartItem(entry)) continue;
      if (entry.product.stockQuantity <= 0) continue;
      validItems.push({
        product: stripCartProductPricing(entry.product),
        quantity: Math.min(entry.quantity, entry.product.stockQuantity),
      });
    }
    return validItems;
  } catch {
    return [];
  }
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cartState, setCartState] = useState<CartState>({
    ownerId: null,
    items: [],
    hydrated: false,
  });
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isDepartmentUnassigned, setIsDepartmentUnassigned] = useState(false);

  const activeUserIdRef = useRef<string | null>(null);
  const loadedKeyRef = useRef<string | null>(null);

  const transitionUser = useCallback((nextUserId: string | null) => {
    const previousUserId = activeUserIdRef.current;
    if (nextUserId === previousUserId) return;
    if (previousUserId && nextUserId !== previousUserId) {
      try {
        localStorage.removeItem(getCartStorageKey(previousUserId));
      } catch {
        // Ignore storage cleanup errors
      }
    }
    // Synchronously clear in-memory cart and loaded-key guard before switching userId
    // so previous user's items can never be persisted under the next user's key.
    loadedKeyRef.current = null;
    activeUserIdRef.current = nextUserId;
    setCartState({
      ownerId: nextUserId,
      items: [],
      hydrated: false,
    });
  }, []);

  const syncAuthSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) {
        setIsDepartmentUnassigned(false);
        transitionUser(null);
        return;
      }
      const data = await res.json().catch(() => null);
      const nextUserId =
        data?.authenticated && typeof data?.user?.id === "string" && data.user.id.trim().length > 0
          ? data.user.id.trim()
          : null;
      setIsDepartmentUnassigned(Boolean(nextUserId) && !data?.user?.departmentId);
      transitionUser(nextUserId);
    } catch {
      // Preserve current state on transient network failure
    }
  }, [transitionUser]);

  // Resolve authenticated user on mount and on session/focus/storage events
  useEffect(() => {
    void syncAuthSession();

    const handleSessionChanged = () => {
      void syncAuthSession();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void syncAuthSession();
      }
    };

    const handleStorage = (e: StorageEvent) => {
      const currentOwner = activeUserIdRef.current;
      if (e.key === null) {
        setCartState((prev) => ({ ...prev, items: [] }));
        return;
      }
      if (currentOwner && e.key === getCartStorageKey(currentOwner)) {
        setCartState((prev) =>
          prev.ownerId === currentOwner
            ? { ...prev, items: parseStoredCart(e.newValue), hydrated: true }
            : prev
        );
      }
    };

    window.addEventListener("auth-session-changed", handleSessionChanged);
    window.addEventListener("focus", handleSessionChanged);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("storage", handleStorage);

    return () => {
      window.removeEventListener("auth-session-changed", handleSessionChanged);
      window.removeEventListener("focus", handleSessionChanged);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, [syncAuthSession]);

  // Hydrate per-user cart from localStorage after userId transition
  useEffect(() => {
    const ownerId = cartState.ownerId;
    if (!ownerId) {
      loadedKeyRef.current = null;
      return;
    }
    if (cartState.hydrated) return;

    const key = getCartStorageKey(ownerId);
    let parsed: CartItem[] = [];
    try {
      parsed = parseStoredCart(localStorage.getItem(key));
    } catch {
      parsed = [];
    }

    loadedKeyRef.current = key;
    setCartState((prev) =>
      prev.ownerId === ownerId && !prev.hydrated
        ? { ownerId, items: parsed, hydrated: true }
        : prev
    );
  }, [cartState.ownerId, cartState.hydrated]);

  // Persist per-user cart to localStorage only after hydration for the active user
  useEffect(() => {
    if (!cartState.ownerId || !cartState.hydrated) return;
    const key = getCartStorageKey(cartState.ownerId);
    if (loadedKeyRef.current !== key) return;

    try {
      if (cartState.items.length === 0) {
        localStorage.removeItem(key);
      } else {
        const sanitized = cartState.items.map((item) => ({
          product: stripCartProductPricing(item.product),
          quantity: item.quantity,
        }));
        localStorage.setItem(key, JSON.stringify(sanitized));
      }
    } catch {
      // Ignore storage quota/access errors
    }
  }, [cartState]);

  const addToCart = (product: StorefrontProduct, quantity = 1) => {
    const safeProduct = stripCartProductPricing(product);
    setCartState((prev) => {
      const existing = prev.items.find((item) => item.product.id === safeProduct.id);
      if (existing) {
        const nextQty = Math.min(
          existing.quantity + quantity,
          safeProduct.stockQuantity
        );
        return {
          ...prev,
          items: prev.items.map((item) =>
            item.product.id === safeProduct.id
              ? { ...item, product: safeProduct, quantity: nextQty }
              : item
          ),
        };
      }
      return {
        ...prev,
        items: [
          ...prev.items,
          { product: safeProduct, quantity: Math.min(quantity, Math.max(1, safeProduct.stockQuantity)) },
        ],
      };
    });
    setIsDrawerOpen(true);
  };

  const updateQuantity = (productId: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(productId);
      return;
    }
    setCartState((prev) => ({
      ...prev,
      items: prev.items.map((item) => {
        if (item.product.id !== productId) return item;
        const boundedQty = Math.min(quantity, item.product.stockQuantity);
        return { ...item, quantity: boundedQty };
      }),
    }));
  };

  const removeFromCart = (productId: string) => {
    setCartState((prev) => ({
      ...prev,
      items: prev.items.filter((item) => item.product.id !== productId),
    }));
  };

  const clearCart = () => {
    const currentOwner = activeUserIdRef.current;
    if (currentOwner) {
      try {
        localStorage.removeItem(getCartStorageKey(currentOwner));
      } catch {
        // Ignore storage cleanup errors
      }
    }
    setCartState((prev) => ({
      ...prev,
      items: [],
    }));
  };

  const items = cartState.items;

  const cartTotalCents = useMemo(
    () => items.reduce((sum, item) => sum + (item.product.priceCents ?? 0) * item.quantity, 0),
    [items]
  );

  const totalItemCount = useMemo(
    () => items.reduce((sum, item) => sum + item.quantity, 0),
    [items]
  );

  return (
    <CartContext.Provider
      value={{
        items,
        addToCart,
        updateQuantity,
        removeFromCart,
        clearCart,
        cartTotalCents,
        totalItemCount,
        isDepartmentUnassigned,
        isDrawerOpen,
        openDrawer: () => setIsDrawerOpen(true),
        closeDrawer: () => setIsDrawerOpen(false),
        toggleDrawer: () => setIsDrawerOpen((prev) => !prev),
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within a CartProvider");
  return ctx;
}
