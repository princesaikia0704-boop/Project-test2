/**
 * Shared Transactional Email Delivery Helper (Node.js Runtime).
 * Uses Resend when RESEND_API_KEY is configured; skips cleanly in mock/unconfigured mode
 * and never logs or exposes API credentials.
 */

import { Resend } from "resend";
import { isMockKey, isServiceMocked } from "@/lib/mock/utils";

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface SendEmailResult {
  ok: boolean;
  skipped?: boolean;
  channel: "resend" | "log";
  messageId?: string;
  error?: string;
  statusCode?: number;
}

const DEFAULT_FROM_ADDRESS = "Office Store <onboarding@resend.dev>";

export function getEmailFromAddress(): string {
  const configured = process.env.EMAIL_FROM?.trim();
  if (!configured || configured.toLowerCase().includes(".local")) {
    return DEFAULT_FROM_ADDRESS;
  }
  return configured;
}

export async function sendNotificationEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const to = input.to.trim();
  if (!to) {
    return {
      ok: false,
      channel: "log",
      error: "Recipient email address is required",
      statusCode: 400,
    };
  }

  if (isServiceMocked("resend")) {
    return {
      ok: true,
      skipped: true,
      channel: "log",
    };
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey || isMockKey(apiKey)) {
    return {
      ok: false,
      channel: "resend",
      error: "RESEND_API_KEY is not configured for production email delivery",
      statusCode: 503,
    };
  }

  try {
    const resend = new Resend(apiKey);
    const response = await resend.emails.send({
      from: getEmailFromAddress(),
      to,
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
    });

    if (response?.error) {
      return {
        ok: false,
        channel: "resend",
        error: response.error.message || "Email provider rejected the message",
        statusCode:
          typeof (response.error as { statusCode?: number }).statusCode === "number"
            ? (response.error as { statusCode?: number }).statusCode
            : 502,
      };
    }

    return {
      ok: true,
      skipped: false,
      channel: "resend",
      messageId: response?.data?.id,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to send email";
    return {
      ok: false,
      channel: "resend",
      error: message,
      statusCode: 502,
    };
  }
}
