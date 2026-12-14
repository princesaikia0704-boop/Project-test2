/**
 * Corporate Office Store - Notification Dispatch Worker
 * Unconditional fail-closed QStash HMAC verification + strict Zod payload validation.
 */

import { NextRequest, NextResponse } from "next/server";
import { verifySignatureAppRouter } from "@/lib/queue/qstash";
import { logSecurityEvent } from "@/lib/security/logger";
import { extractTrustedClientIp } from "@/lib/security/rate-limit";
import {
  notificationPayloadSchema,
  processNotificationPayload,
} from "@/lib/notifications/dispatch";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const clientIp = extractTrustedClientIp(req);

  try {
    const rawBody = await req.text();

    // Unconditional QStash signature verification (fail-closed)
    const { isValid, error } = await verifySignatureAppRouter(req, rawBody);
    if (!isValid) {
      logSecurityEvent({
        event: "AUTH_SESSION_INVALID",
        severity: "HIGH",
        ip: clientIp,
        path: "/api/workers/notifications",
        method: "POST",
        reason: error ?? "QStash signature verification failed",
      });
      return NextResponse.json(
        { error: "InvalidSignature", message: "Signature verification failed" },
        { status: 401 }
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { error: "BadRequest", message: "Invalid JSON payload" },
        { status: 400 }
      );
    }

    const parsed = notificationPayloadSchema.safeParse(rawJson);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "InvalidNotification",
          message: parsed.error.issues[0]?.message || "Invalid notification payload",
        },
        { status: 400 }
      );
    }

    const result = await processNotificationPayload(parsed.data);

    if (!result.sent && !result.skipped) {
      return NextResponse.json(
        {
          error: "NotificationDeliveryFailed",
          message: result.reason || "Failed to deliver notification email",
          sent: false,
          skipped: false,
          dispatched: false,
          channel: result.channel,
          type: parsed.data.type,
          subject: result.subject,
          ...(result.recipient ? { recipient: result.recipient } : {}),
          ...(result.reason ? { reason: result.reason } : {}),
        },
        { status: 502 }
      );
    }

    return NextResponse.json(
      {
        sent: result.sent,
        skipped: result.skipped,
        dispatched: true,
        channel: result.channel,
        type: parsed.data.type,
        subject: result.subject,
        ...(result.recipient ? { recipient: result.recipient } : {}),
        ...(result.messageId ? { messageId: result.messageId } : {}),
        ...(result.reason ? { reason: result.reason } : {}),
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    logSecurityEvent({
      event: "UNHANDLED_SERVER_ERROR",
      severity: "HIGH",
      ip: clientIp,
      path: "/api/workers/notifications",
      method: "POST",
      reason: error instanceof Error ? error.message : "Notification worker failure",
    });
    return NextResponse.json(
      {
        error: "InternalServerError",
        message: "An unexpected error occurred during notification dispatch",
        sent: false,
      },
      { status: 500 }
    );
  }
}
