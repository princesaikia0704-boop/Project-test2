/**
 * Hook that extracts checkout logic from CartDrawer into a reusable unit.
 * Handles order submission, idempotency key generation, loading state,
 * and error messages.
 */
"use client";

import { useState, useRef } from "react";
import { generateIdempotencyKey } from "@/lib/utils";

export interface CheckoutItem {
  productId: string;
  quantity: number;
}

export interface UseCheckoutOptions {
  onSuccess?: (orderId: string | null) => void;
  onError?: (message: string) => void;
}

export interface UseCheckoutReturn {
  submitOrder: (items: CheckoutItem[], notes?: string | null) => Promise<string | null>;
  isSubmitting: boolean;
  errorMessage: string | null;
  clearError: () => void;
}

function createAttemptKey(): string {
  try {
    return generateIdempotencyKey();
  } catch {
    return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/**
 * Handles order submission to POST /api/orders.
 * Returns the new order ID on success, or null on failure.
 *
 * @param options.onSuccess - Callback invoked after a successful order
 * @param options.onError   - Callback invoked with the error message on failure
 */
export function useCheckout({
  onSuccess,
  onError,
}: UseCheckoutOptions = {}): UseCheckoutReturn {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const idempotencyKeyRef = useRef<{ signature: string; key: string } | null>(null);

  const clearError = () => setErrorMessage(null);

  const submitOrder = async (
    items: CheckoutItem[],
    notes?: string | null
  ): Promise<string | null> => {
    if (items.length === 0 || inFlightRef.current || isSubmitting) return null;

    inFlightRef.current = true;
    setIsSubmitting(true);
    setErrorMessage(null);

    const normalizedNotes =
      typeof notes === "string" && notes.trim().length > 0 ? notes.trim() : null;
    const signature = JSON.stringify({ items, notes: normalizedNotes });

    if (!idempotencyKeyRef.current || idempotencyKeyRef.current.signature !== signature) {
      idempotencyKeyRef.current = {
        signature,
        key: createAttemptKey(),
      };
    }

    const idempotencyKey = idempotencyKeyRef.current.key;

    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ items, notes: normalizedNotes }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.message || data.error || "Order submission failed");
      }

      const orderId: string | null = data.orderId ?? data.order?.id ?? data.id ?? null;
      idempotencyKeyRef.current = null;
      onSuccess?.(orderId);
      return orderId;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to process checkout";
      setErrorMessage(msg);
      onError?.(msg);
      return null;
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  return { submitOrder, isSubmitting, errorMessage, clearError };
}
