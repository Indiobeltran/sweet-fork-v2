import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

export const ASSISTANT_REQUESTS_PER_HOUR = 30;
const DEFAULT_MONTHLY_TOKEN_BUDGET = 3_000_000;

// Every assistant logs its Claude calls (requested_by, input/output tokens) in one of these.
const USAGE_TABLES = ["site_change_log", "order_change_log"] as const;

export type AssistantLimitResult = { ok: true } | { ok: false; message: string };

function getMonthlyTokenBudget() {
  const value = Number(process.env.ASSISTANT_MONTHLY_TOKEN_BUDGET);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_MONTHLY_TOKEN_BUDGET;
}

export function startOfUtcMonth(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Checked before every Claude call: 30 requests/hour per person and a shared monthly token budget. */
export async function checkAssistantLimits(userId: string, now = new Date()): Promise<AssistantLimitResult> {
  const admin = createAdminClient();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const monthStart = startOfUtcMonth(now).toISOString();
  let recentCount = 0;
  let monthTokens = 0;

  for (const table of USAGE_TABLES) {
    const [recent, month] = await Promise.all([
      admin.from(table).select("id", { count: "exact", head: true }).eq("requested_by", userId).gte("created_at", hourAgo),
      // shortcut: sums in app code; switch to an SQL sum if monthly rows pass a few thousand.
      admin.from(table).select("input_tokens, output_tokens").gte("created_at", monthStart).limit(5000),
    ]);

    if (recent.error || month.error) {
      console.error("[assistant] limit check failed", table);
      return { ok: false, message: "Something went wrong. Try again in a minute." };
    }

    recentCount += recent.count ?? 0;
    monthTokens += (month.data ?? []).reduce(
      (sum, row) => sum + (row.input_tokens ?? 0) + (row.output_tokens ?? 0),
      0,
    );
  }

  if (recentCount >= ASSISTANT_REQUESTS_PER_HOUR) {
    return { ok: false, message: "That's a lot of changes this hour. Try again a bit later." };
  }

  if (monthTokens >= getMonthlyTokenBudget()) {
    return { ok: false, message: "The helper is resting until next month. Brandon can raise the limit." };
  }

  return { ok: true };
}

/** Photo requests (each one sends an image to Claude) per person per hour. */
export async function checkPhotoUploadLimit(userId: string, perHour: number, now = new Date()): Promise<AssistantLimitResult> {
  const { count, error } = await createAdminClient()
    .from("site_change_log")
    .select("id", { count: "exact", head: true })
    .eq("requested_by", userId)
    .gte("created_at", new Date(now.getTime() - 60 * 60 * 1000).toISOString())
    .contains("attachments", [{ kind: "photo" }]);

  if (error) {
    console.error("[assistant] photo limit check failed");
    return { ok: false, message: "Something went wrong. Try again in a minute." };
  }

  return (count ?? 0) >= perHour
    ? { ok: false, message: `That's ${perHour} photos this hour. Try again a bit later.` }
    : { ok: true };
}
