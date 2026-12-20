import { NextResponse } from "next/server";

import { askAiForJson } from "@/lib/ai/provider";
import { getBusinessDateKey } from "@/lib/business-time";
import { isDescribeIntakeEnabled } from "@/lib/inquiries/describe-flag";
import {
  buildDescribeIntakeRequest,
  describeIntakeRequestSchema,
  parseDescribeIntake,
} from "@/lib/inquiries/describe-intake";
import { recordDescribeTokens, reserveDescribeRead } from "@/lib/inquiries/describe-usage";
import { isAllowedInquiryRequestOrigin } from "@/lib/inquiries/request-origin";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 4_000;
const HOUR_MS = 60 * 60 * 1000;
const MAX_READS_PER_IP_PER_HOUR = 6;

// shortcut: the per-IP count lives in this function instance's memory, so a cold start resets it. The
// daily read limit and the monthly token cap are durable (describe-usage.ts) and bound the cost anyway.
const readsByIp = new Map<string, number[]>();

function clientIp(request: Request) {
  return (
    request.headers.get("x-nf-client-connection-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anonymous"
  );
}

function takeIpRead(ip: string) {
  const now = Date.now();
  const recent = (readsByIp.get(ip) ?? []).filter((time) => now - time < HOUR_MS);

  if (recent.length >= MAX_READS_PER_IP_PER_HOUR) {
    return false;
  }

  readsByIp.set(ip, [...recent, now]);
  return true;
}

const unavailable = (status: number) => NextResponse.json({ error: "unavailable" }, { status });

export async function POST(request: Request) {
  if (!isAllowedInquiryRequestOrigin({ originHeader: request.headers.get("origin"), requestUrl: request.url })) {
    return unavailable(403);
  }

  if (!(await isDescribeIntakeEnabled())) {
    return unavailable(404);
  }

  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_REQUEST_BYTES) {
    return unavailable(413);
  }

  let parsed;
  try {
    parsed = describeIntakeRequestSchema.safeParse(JSON.parse(body));
  } catch {
    return unavailable(400);
  }
  if (!parsed.success) {
    return unavailable(400);
  }

  const today = getBusinessDateKey();
  if (!takeIpRead(clientIp(request))) {
    return unavailable(429);
  }

  // A counter that can't be read or written means no read: the page falls back to the form.
  const admin = createAdminClient();
  const reserved = await reserveDescribeRead(admin, today).catch(() => "error" as const);
  if (reserved !== "ok") {
    if (reserved === "error") console.warn("[describe-intake] usage counter unavailable");
    return unavailable(reserved === "limit" ? 429 : 503);
  }

  const { note } = parsed.data;
  const describeRequest = buildDescribeIntakeRequest(note, today);
  // The public route has its own key (and billing alert). A blank key means "not configured", never the shared key.
  const result = await askAiForJson({
    ...describeRequest,
    gemini: { ...describeRequest.gemini, apiKey: process.env.GEMINI_INQUIRY_API_KEY ?? "" },
  });

  const tokens = result.inputTokens + result.outputTokens;
  if (tokens > 0 && (await recordDescribeTokens(admin, today, tokens).catch(() => "error" as const)) !== "ok") {
    // The read already happened; the customer still gets it. Only this read's tokens go uncounted.
    console.warn("[describe-intake] could not record tokens");
  }

  if (!result.ok) {
    console.warn("[describe-intake] read failed", result.reason);
    return unavailable(503);
  }

  const { fields, filledCount, dropped } = parseDescribeIntake(result.data, note, today);
  // Counts and reasons only: never the note or the values.
  console.info("[describe-intake] read", { filledCount, dropped, model: result.model, tokens });

  return NextResponse.json({ fields, filledCount, today });
}
