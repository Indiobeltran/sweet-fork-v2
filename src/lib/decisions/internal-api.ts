import "server-only";

import { NextResponse } from "next/server";

import { readBearerToken, secretsMatch } from "@/lib/decisions/core";

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 120;

// shortcut: per-instance memory, so limits reset on cold start and are not shared
// across function instances; move to a shared store if Forky traffic ever grows.
const requestLog = new Map<string, number[]>();

function isRateLimited(key: string, now = Date.now()) {
  const recent = (requestLog.get(key) ?? []).filter((time) => now - time < WINDOW_MS);
  recent.push(now);
  requestLog.set(key, recent);
  return recent.length > MAX_REQUESTS_PER_WINDOW;
}

const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

export function internalJson(body: unknown, status = 200) {
  return NextResponse.json(body, { headers: noStore, status });
}

// Returns a response to send back when the request must stop, otherwise null.
export function guardInternalRequest(request: Request) {
  const secret = process.env.FORKY_INTERNAL_SECRET;
  const token = readBearerToken(request.headers.get("authorization"));

  if (!secretsMatch(secret, token)) {
    return internalJson({ error: "Unauthorized" }, 401);
  }

  const client = request.headers.get("x-nf-client-connection-ip") ?? request.headers.get("x-forwarded-for") ?? "unknown";

  if (isRateLimited(client)) {
    return internalJson({ error: "Too many requests" }, 429);
  }

  return null;
}
