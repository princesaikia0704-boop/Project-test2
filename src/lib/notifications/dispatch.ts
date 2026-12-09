/**
 * Notification Formatting, Preference Filtering & Dispatch Pipeline.
 * Shared between QStash webhook worker (/api/workers/notifications) and domain triggers.
 */

import { z } from "zod";
import { getStoreSettings } from "@/services/store-config.service";
import { qstash } from "@/lib/queue/qstash";
import { isServiceMocked } from "@/lib/mock/utils";
import { sendNotificationEmail } from "@/lib/notifications/email";
import { logSecurityEvent } from "@/lib/security/logger";

export const notificationPayloadSchema = z.object({
  type: z.enum([
    "ORDER_CREATED",
    "ORDER_APPROVED",
    "ORDER_REJECTED",
    "LOW_STOCK_ALERT",
    "APPROVAL_NEEDED",
  ]),
  orderId: z.string().trim().max(100).optional(),
  status: z.string().trim().max(50).optional(),
  userId: z.string().trim().max(100).optional(),
  productName: z.string().trim().max(255).optional(),
  remainingStock: z.number().int().min(0).optional(),
  orderNumber: z.string().trim().max(100).optional(),
  totalCents: z.number().int().min(0).optional(),
  rejectionReason: z.string().trim().max(1000).optional(),
  approverEmail: z.string().trim().email().max(255).optional(),
  recipient: z.string().trim().email().max(255).optional(),
});

export type NotificationPayload = z.infer<typeof notificationPayloadSchema>;

function formatAmount(totalCents?: number, currency = "INR"): string {
  if (typeof totalCents !== "number") return "";
  const wholeUnits = Math.round(totalCents / 100);
  const amount =
    currency === "INR"
      ? wholeUnits.toLocaleString("en-IN")
      : wholeUnits.toLocaleString("en-US");
  return currency === "INR" ? `₹${amount}` : `${currency} ${amount}`;
}

export function buildNotificationMessage(
  p: NotificationPayload,
  companyName = "Corporate Office Store",
  currency = "INR"
): { subject: string; body: string } {
  const orderRef = p.orderNumber ?? p.orderId ?? "N/A";
  const amountLabel = formatAmount(p.totalCents, currency);

  switch (p.type) {
    case "ORDER_CREATED":
      return {
        subject: `[${companyName}] Order #${orderRef} Submitted`,
        body: `Your order #${orderRef}${amountLabel ? ` (${amountLabel})` : ""} has been submitted${
          p.status === "APPROVED" ? " and automatically approved" : " and is awaiting approval"
        }.`,
      };
    case "ORDER_APPROVED":
      return {
        subject: `[${companyName}] Order #${orderRef} Approved`,
        body: `Your order #${orderRef} has been approved and will be fulfilled shortly.`,
      };
    case "ORDER_REJECTED":
      return {
        subject: `[${companyName}] Order #${orderRef} Rejected`,
        body: `Your order #${orderRef} has been rejected.${
          p.rejectionReason ? ` Reason: ${p.rejectionReason}` : ""
        }`,
      };
    case "LOW_STOCK_ALERT":
      return {
        subject: `[${companyName}] Low Stock Alert: ${p.productName ?? "Unknown Product"}`,
        body: `Product "${p.productName ?? "Unknown"}" is running low (${
          p.remainingStock ?? 0
        } units remaining). Please review inventory in the Admin Catalog.`,
      };
    case "APPROVAL_NEEDED":
      return {
        subject: `[${companyName}] Approval Required: Order #${orderRef}`,
        body: `Order #${orderRef}${amountLabel ? ` (${amountLabel})` : ""} exceeds the auto-approval threshold and requires manager/admin approval.`,
      };
  }
}

export interface ProcessNotificationResult {
  sent: boolean;
  skipped: boolean;
  channel: "resend" | "log";
  subject: string;
  recipient: string | null;
  messageId?: string;
  reason?: string;
}

export async function processNotificationPayload(
  payload: NotificationPayload
): Promise<ProcessNotificationResult> {
  const settings = await getStoreSettings();
  const companyName = settings?.companyName || "Corporate Office Store";
  const currency = settings?.currency || "INR";
  const template = buildNotificationMessage(payload, companyName, currency);

  // Respect stored notification preferences for manager/admin alert types
  if (payload.type === "APPROVAL_NEEDED" && settings?.approvalAlertMode !== "instant") {
    return {
      sent: false,
      skipped: true,
      channel: "log",
      subject: template.subject,
      recipient: null,
      reason: `Skipped because approval alerts are set to "${settings?.approvalAlertMode}"`,
    };
  }

  if (payload.type === "LOW_STOCK_ALERT" && settings?.lowStockAlertsEnabled === false) {
    return {
      sent: false,
      skipped: true,
      channel: "log",
      subject: template.subject,
      recipient: null,
      reason: "Skipped because low-stock alerts are disabled",
    };
  }

  const targetRecipient =
    payload.type === "APPROVAL_NEEDED" || payload.type === "LOW_STOCK_ALERT"
      ? payload.approverEmail || settings?.notificationEmail || payload.recipient || null
      : payload.recipient || payload.approverEmail || settings?.notificationEmail || null;

  if (!targetRecipient) {
    return {
      sent: false,
      skipped: true,
      channel: "log",
      subject: template.subject,
      recipient: null,
      reason: "No recipient email configured",
    };
  }

  const delivery = await sendNotificationEmail({
    to: targetRecipient,
    subject: template.subject,
    text: template.body,
  });

  if (!delivery.ok) {
    logSecurityEvent({
      event: "UNHANDLED_SERVER_ERROR",
      severity: "WARN",
      path: "/api/workers/notifications",
      reason: `Notification email failed (${payload.type}): ${delivery.error || "Unknown error"}`,
    });
    return {
      sent: false,
      skipped: false,
      channel: delivery.channel,
      subject: template.subject,
      recipient: targetRecipient,
      reason: delivery.error,
    };
  }

  return {
    sent: !delivery.skipped,
    skipped: Boolean(delivery.skipped),
    channel: delivery.channel,
    subject: template.subject,
    recipient: targetRecipient,
    messageId: delivery.messageId,
  };
}

function getPublicWorkerUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return null;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return `${parsed.origin}/api/workers/notifications`;
  } catch {
    return null;
  }
}

/**
 * Best-effort async notification trigger. Enqueues via QStash in deployed environments
 * and falls back cleanly to direct Resend delivery when QStash/public URL are unavailable.
 * Never throws into caller business transactions.
 */
export async function dispatchNotificationEvent(
  payload: NotificationPayload
): Promise<void> {
  if (process.env.NODE_ENV === "test") return;

  try {
    const workerUrl = getPublicWorkerUrl();
    if (workerUrl && !isServiceMocked("qstash")) {
      try {
        await qstash.publishJSON({
          url: workerUrl,
          body: payload,
        });
        return;
      } catch {
        // Fall through to direct delivery if QStash publish fails
      }
    }

    await processNotificationPayload(payload);
  } catch {
    // Non-blocking telemetry/notification guard
  }
}
