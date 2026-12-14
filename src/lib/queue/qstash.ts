/**
 * Corporate Office Store - Upstash QStash Queue Publisher & Webhook Receiver
 * Transparent fallback for background task dispatch and HMAC signature verification.
 */

import { Client, Receiver } from "@upstash/qstash";
import { NextRequest } from "next/server";
import { isMockKey, isServiceMocked } from "@/lib/mock/utils";

export interface QStashPublishOptions {
  url: string;
  body?: unknown;
  headers?: Record<string, string>;
  delay?: number;
}

export interface QStashRawPublishOptions {
  url: string;
  body?: string;
  headers?: Record<string, string>;
  delay?: number;
}

export interface IQStashClient {
  publishJSON(opts: QStashPublishOptions): Promise<{ messageId: string }>;
  publish(opts: QStashRawPublishOptions): Promise<{ messageId: string }>;
}

export class MockQStashClient implements IQStashClient {
  async publishJSON(_opts: QStashPublishOptions): Promise<{ messageId: string }> {
    return { messageId: `msg_mock_${Date.now()}_${Math.random().toString(36).substring(7)}` };
  }

  async publish(opts: QStashRawPublishOptions): Promise<{ messageId: string }> {
    return this.publishJSON(opts);
  }
}

declare global {
  // eslint-disable-next-line no-var
  var _qstashClient: IQStashClient | undefined;
  // eslint-disable-next-line no-var
  var _qstashReceiver: Receiver | undefined;
}

export function getQStashClient(): IQStashClient {
  if (isServiceMocked("qstash")) {
    if (!globalThis._qstashClient) {
      globalThis._qstashClient = new MockQStashClient();
    }
    return globalThis._qstashClient;
  }

  const token = process.env.QSTASH_TOKEN?.trim();
  if (!token || isMockKey(token)) {
    return {
      async publishJSON(): Promise<{ messageId: string }> {
        throw new Error("QSTASH_TOKEN is not configured for live QStash publishing");
      },
      async publish(): Promise<{ messageId: string }> {
        throw new Error("QSTASH_TOKEN is not configured for live QStash publishing");
      },
    };
  }

  return new Client({ token });
}

export function getQStashReceiver(): Receiver | null {
  if (isServiceMocked("qstash")) {
    return null;
  }

  const currentSigningKey = process.env.QSTASH_CURRENT_SIGNING_KEY?.trim();
  const nextSigningKey = process.env.QSTASH_NEXT_SIGNING_KEY?.trim();
  if (!currentSigningKey || isMockKey(currentSigningKey)) {
    return null;
  }

  if (!globalThis._qstashReceiver) {
    globalThis._qstashReceiver = new Receiver({
      currentSigningKey,
      nextSigningKey: nextSigningKey && !isMockKey(nextSigningKey) ? nextSigningKey : "",
    });
  }
  return globalThis._qstashReceiver;
}

export const qstash = getQStashClient();

export async function verifySignatureAppRouter(
  req: NextRequest | Request,
  rawBody?: string
): Promise<{ isValid: boolean; error?: string }> {
  const signature =
    req.headers.get("upstash-signature") ||
    req.headers.get("x-upstash-signature") ||
    ("rawSignature" in req ? (req as { rawSignature?: string }).rawSignature : undefined);

  // Rejection of missing or empty signature (T1-F06-02, T2-F06-01)
  if (!signature || signature.trim() === "") {
    return { isValid: false, error: "InvalidSignature" };
  }

  // Mock / Development Verification (STRICTLY prohibited in production)
  if (process.env.NODE_ENV !== "production" && isServiceMocked("qstash")) {
    if (signature === "mock_valid_signature") {
      return { isValid: true };
    }
    // Any other mock signature (e.g., 'invalid_signature', 'forged_signature_token') fails (T1-F06-03, T2-F06-02)
    return { isValid: false, error: "InvalidSignature" };
  }

  // Never honor mock signatures in production under any circumstances
  if (signature === "mock_valid_signature") {
    return { isValid: false, error: "InvalidSignature" };
  }

  // Live Cloud Verification: fail closed if signing keys are missing or mock
  const currentKey = process.env.QSTASH_CURRENT_SIGNING_KEY?.trim();
  const nextKey = process.env.QSTASH_NEXT_SIGNING_KEY?.trim();
  if (!currentKey || isMockKey(currentKey) || (nextKey !== undefined && isMockKey(nextKey))) {
    return { isValid: false, error: "InvalidSignature" };
  }

  const receiver = getQStashReceiver();
  if (!receiver) {
    return { isValid: false, error: "InvalidSignature" };
  }

  try {
    const body = rawBody ?? (await req.text());
    const isValid = await receiver.verify({
      signature,
      body,
      url: req.url,
    });
    return { isValid, error: isValid ? undefined : "InvalidSignature" };
  } catch {
    return { isValid: false, error: "InvalidSignature" };
  }
}
