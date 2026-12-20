// Durable limits for "Describe your order": one site_settings row counts today's reads and this
// month's tokens, so a cold start can't reset them. No Supabase or Next imports (the client is passed
// in), so the node test runner can load it.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../../types/supabase.generated";

export const DESCRIBE_USAGE_KEY = "inquiry.describe_usage";
export const MAX_READS_PER_DAY = 60;
export const MAX_TOKENS_PER_MONTH = 2_000_000;
const MAX_ATTEMPTS = 4;

export type DescribeUsage = { day: string; reads: number; month: string; tokens: number };
export type UsageResult = "ok" | "limit" | "error";

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** The stored counts for `today` (YYYY-MM-DD, business time): a new day or month starts at zero. */
export function currentUsage(stored: unknown, today: string): DescribeUsage {
  const value = typeof stored === "object" && stored !== null && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const month = today.slice(0, 7);

  return {
    day: today,
    reads: value.day === today ? count(value.reads) : 0,
    month,
    tokens: value.month === month ? count(value.tokens) : 0,
  };
}

export const isUsageSpent = (usage: DescribeUsage) =>
  usage.reads >= MAX_READS_PER_DAY || usage.tokens >= MAX_TOKENS_PER_MONTH;

/**
 * Applies `change` to the counter row with a compare-and-swap on updated_at, retrying when another
 * read got there first. `change` returns null to refuse (a limit). Any read or write error is "error",
 * which the caller treats as "use the form".
 */
async function changeUsage(
  client: SupabaseClient<Database>,
  today: string,
  change: (usage: DescribeUsage) => DescribeUsage | null,
): Promise<UsageResult> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const { data, error } = await client
      .from("site_settings")
      .select("value_json, updated_at")
      .eq("setting_key", DESCRIBE_USAGE_KEY)
      .maybeSingle();
    if (error) return "error";

    const next = change(currentUsage(data?.value_json, today));
    if (!next) return "limit";

    if (!data) {
      const { error: insertError } = await client.from("site_settings").insert({
        setting_key: DESCRIBE_USAGE_KEY,
        category_key: "inquiry",
        label: "Describe your order usage",
        description: "Counts reads so the daily and monthly limits hold. Updated automatically.",
        value_json: next,
        is_public: false,
      });
      if (!insertError) return "ok";
      if (insertError.code === "23505") continue; // another read created it first
      return "error";
    }

    const { data: updated, error: updateError } = await client
      .from("site_settings")
      .update({ value_json: next, updated_at: new Date().toISOString() })
      .eq("setting_key", DESCRIBE_USAGE_KEY)
      .eq("updated_at", data.updated_at)
      .select("id");
    if (updateError) return "error";
    if (updated && updated.length > 0) return "ok";
  }

  return "error";
}

/** Counts one read, or refuses when today's reads or this month's tokens are spent. */
export const reserveDescribeRead = (client: SupabaseClient<Database>, today: string) =>
  changeUsage(client, today, (usage) => (isUsageSpent(usage) ? null : { ...usage, reads: usage.reads + 1 }));

/** Adds a finished read's tokens to this month's total. */
export const recordDescribeTokens = (client: SupabaseClient<Database>, today: string, tokens: number) =>
  changeUsage(client, today, (usage) => ({ ...usage, tokens: usage.tokens + count(tokens) }));
