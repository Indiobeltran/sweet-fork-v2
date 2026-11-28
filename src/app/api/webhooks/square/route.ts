import { NextResponse } from "next/server";

import {
  getSquareConfig,
  processSquareWebhookPayload,
  verifySquareWebhookSignature,
} from "@/lib/admin/square-integration";

export const runtime = "nodejs";

function resolveWebhookNotificationUrl(request: Request, configuredUrl: string | null): string {
  if (configuredUrl) {
    return configuredUrl;
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.trim() || "https";
  if (forwardedHost) {
    const parsed = new URL(request.url);
    return `${forwardedProto}://${forwardedHost}${parsed.pathname}${parsed.search}`;
  }

  return request.url;
}

export async function POST(request: Request) {
  const config = getSquareConfig();

  if (!config.webhookSignatureKey) {
    return NextResponse.json(
      { error: "Square webhook verification is not configured.", ok: false },
      { status: 503 },
    );
  }

  const signatureHeader = request.headers.get("x-square-hmacsha256-signature");
  const rawBody = await request.text();
  const primaryUrl = resolveWebhookNotificationUrl(request, config.webhookNotificationUrl);

  const isPrimaryValid = verifySquareWebhookSignature({
    notificationUrl: primaryUrl,
    rawBody,
    signatureHeader,
    signatureKey: config.webhookSignatureKey,
  });

  const isFallbackValid =
    !isPrimaryValid &&
    !config.webhookNotificationUrl &&
    primaryUrl !== request.url &&
    verifySquareWebhookSignature({
      notificationUrl: request.url,
      rawBody,
      signatureHeader,
      signatureKey: config.webhookSignatureKey,
    });

  if (!isPrimaryValid && !isFallbackValid) {
    return NextResponse.json(
      { error: "Invalid Square webhook signature.", ok: false },
      { status: 401 },
    );
  }

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { error: "Malformed JSON webhook body.", ok: false },
      { status: 400 },
    );
  }

  if (!parsedPayload || typeof parsedPayload !== "object" || Array.isArray(parsedPayload)) {
    return NextResponse.json(
      { error: "Malformed JSON webhook body.", ok: false },
      { status: 400 },
    );
  }

  try {
    const result = await processSquareWebhookPayload(parsedPayload);
    return NextResponse.json(
      {
        eventType: result.eventType,
        handled: result.handled,
        ok: true,
      },
      { status: 200 },
    );
  } catch {
    return NextResponse.json(
      { error: "Unable to process Square webhook event.", ok: false },
      { status: 500 },
    );
  }
}
