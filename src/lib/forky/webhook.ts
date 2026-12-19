import "server-only";

import { signForkyWebhookBody } from "@/lib/decisions/core";

const WEBHOOK_TIMEOUT_MS = 5000;

/**
 * POSTs one signed event to FORKY_WEBHOOK_URL. Never throws; returns true on a 2xx.
 * Forky dedupes on X-Forky-Event-Id, so a retry is safe.
 */
export async function postForkyEvent(event: string, eventId: string, payload: Record<string, unknown>) {
  const url = process.env.FORKY_WEBHOOK_URL?.trim();
  const secret = process.env.FORKY_WEBHOOK_SECRET?.trim();

  if (!url || !secret) {
    console.info("[forky] webhook not configured; skipping", event);
    return false;
  }

  try {
    const rawBody = JSON.stringify({ event, event_id: eventId, sent_at: new Date().toISOString(), ...payload });
    const response = await fetch(url, {
      body: rawBody,
      headers: {
        "Content-Type": "application/json",
        "X-Forky-Event": event,
        "X-Forky-Event-Id": eventId,
        "X-Hub-Signature-256": signForkyWebhookBody(rawBody, secret),
      },
      method: "POST",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.error("[forky] webhook failed", event, response.status);
      return false;
    }

    return true;
  } catch (error) {
    console.error("[forky] webhook error", event, error instanceof Error ? error.name : "unknown");
    return false;
  }
}
