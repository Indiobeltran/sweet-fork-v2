import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { syncRecentSquareInvoices } from "@/lib/admin/square-integration";

export const dynamic = "force-dynamic";

function isAuthorizedCronRequest(request: Request): boolean {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return false;
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  const receivedBuf = Buffer.from(token, "utf8");
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, receivedBuf);
}

export async function POST(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await syncRecentSquareInvoices();

  return NextResponse.json(
    {
      flaggedCount: result.flaggedOrderIds?.length ?? 0,
      message: result.message,
      ok: result.ok,
      syncedCount: result.syncedCount,
      unmatchedCount: result.unmatchedInvoices?.length ?? 0,
      updatedCount: result.updatedOrderIds.length,
    },
    { status: result.ok ? 200 : 502 },
  );
}
