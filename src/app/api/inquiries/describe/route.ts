import { NextResponse } from "next/server";

import { askAiForJson } from "@/lib/ai/provider";
import { getBusinessDateKey } from "@/lib/business-time";
import { isDescribeIntakeEnabled } from "@/lib/inquiries/describe-flag";
import {
  buildDescribeIntakeRequest,
  describeIntakeRequestSchema,
  parseDescribeIntake,
} from "@/lib/inquiries/describe-intake";
import { isAllowedInquiryRequestOrigin } from "@/lib/inquiries/request-origin";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 4_000;
const HOUR_MS = 60 * 60 * 1000;
const MAX_READS_PER_IP_PER_HOUR = 6;
const MAX_READS_PER_DAY = 60;

// shortcut: counts live in this function instance's memory, so a cold start resets them. Before
// production turns this on, move the daily and monthly (2,000,000 token) caps to one site_settings row.
const readsByIp = new Map<string, number[]>();
const readsByDay = new Map<string, number>();

function clientIp(request: Request) {
  return (
    request.headers.get("x-nf-client-connection-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anonymous"
  );
}

function takeRead(ip: string, today: string) {
  const now = Date.now();
  const recent = (readsByIp.get(ip) ?? []).filter((time) => now - time < HOUR_MS);
  const todayCount = readsByDay.get(today) ?? 0;

  if (recent.length >= MAX_READS_PER_IP_PER_HOUR || todayCount >= MAX_READS_PER_DAY) {
    return false;
  }

  readsByIp.set(ip, [...recent, now]);
  readsByDay.clear();
  readsByDay.set(today, todayCount + 1);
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
  if (!takeRead(clientIp(request), today)) {
    return unavailable(429);
  }

  const { note } = parsed.data;
  const describeRequest = buildDescribeIntakeRequest(note, today);
  // The public route has its own key (and billing alert). A blank key means "not configured", never the shared key.
  const result = await askAiForJson({
    ...describeRequest,
    gemini: { ...describeRequest.gemini, apiKey: process.env.GEMINI_INQUIRY_API_KEY ?? "" },
  });

  if (!result.ok) {
    console.warn("[describe-intake] read failed", result.reason);
    return unavailable(503);
  }

  const { fields, filledCount, dropped } = parseDescribeIntake(result.data, note, today);
  // Counts and reasons only: never the note or the values.
  console.info("[describe-intake] read", { filledCount, dropped, model: result.model, tokens: result.inputTokens + result.outputTokens });

  return NextResponse.json({ fields, filledCount, today });
}
