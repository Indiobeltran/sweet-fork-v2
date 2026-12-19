import "server-only";

import { formatBusinessDate } from "@/lib/business-time";
import {
  buildForkyWebhookPayload,
  parseDecisionOptions,
  sortOpenDecisions,
  toForkyEventName,
  type DecisionPayloadSource,
} from "@/lib/decisions/core";
import { isPreviewServerAction } from "@/lib/assistant/preview";
import { isSupabaseConfigured } from "@/lib/env";
import { postForkyEvent } from "@/lib/forky/webhook";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json, Tables } from "@/types/supabase.generated";

export type DecisionRow = Tables<"decisions">;

// Shape returned by answer_decision, undo_decision, create_correction, record_decision_answer.
export type DecisionMutationResult = {
  decision: DecisionRow;
  duplicate: boolean;
  event: string;
  event_id: string | null;
};

export function parseDecisionMutationResult(data: Json | null): DecisionMutationResult | null {
  if (!data || typeof data !== "object" || Array.isArray(data) || !data.decision) {
    return null;
  }

  return data as unknown as DecisionMutationResult;
}

const HISTORY_DAYS = 14;

// Preview test rows share the live database; keep them off Melissa's screens outside previews.
async function shouldHideTestRows() {
  return !(await isPreviewServerAction());
}

export async function expireStaleDecisions() {
  const admin = createAdminClient();
  const { error } = await admin.rpc("expire_stale_decisions");

  if (error) {
    console.error("[decisions] expire failed", error.message);
  }
}

export async function getOpenDecisionCount() {
  if (!isSupabaseConfigured()) {
    return 0;
  }

  // Counts without writing; expiry is applied on the Decisions screens themselves.
  const admin = createAdminClient();
  let query = admin
    .from("decisions")
    .select("id", { count: "exact", head: true })
    .eq("status", "open")
    .gt("expires_at", new Date().toISOString());
  if (await shouldHideTestRows()) query = query.eq("is_test", false);
  const { count, error } = await query;

  return error ? 0 : (count ?? 0);
}

export async function getOpenDecisions(limit?: number) {
  if (!isSupabaseConfigured()) {
    return [];
  }

  await expireStaleDecisions();

  const admin = createAdminClient();
  let query = admin.from("decisions").select("*").eq("status", "open");
  if (await shouldHideTestRows()) query = query.eq("is_test", false);
  const { data, error } = await query.limit(200);

  if (error) {
    console.error("[decisions] open list failed", error.message);
    return [];
  }

  const sorted = sortOpenDecisions(data ?? []);
  return typeof limit === "number" ? sorted.slice(0, limit) : sorted;
}

export async function getRecentDecisionHistory() {
  if (!isSupabaseConfigured()) {
    return [];
  }

  const since = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const admin = createAdminClient();
  let query = admin.from("decisions").select("*").eq("status", "answered").gte("answered_at", since);
  if (await shouldHideTestRows()) query = query.eq("is_test", false);
  const { data, error } = await query.order("answered_at", { ascending: false }).limit(60);

  if (error) {
    console.error("[decisions] history failed", error.message);
    return [];
  }

  return data ?? [];
}

export async function getDecisionById(id: string) {
  if (!isSupabaseConfigured()) {
    return null;
  }

  await expireStaleDecisions();

  const admin = createAdminClient();
  const { data, error } = await admin.from("decisions").select("*").eq("id", id).maybeSingle();

  if (error) {
    console.error("[decisions] detail failed", error.message);
    return null;
  }

  return data;
}

async function getAnsweredByRole(userId: string | null) {
  if (!userId) {
    return null;
  }

  const admin = createAdminClient();
  const { data } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
  return data?.role ?? null;
}

// Posts one signed event to Forky. Never throws: a failed webhook must never
// undo or block a saved answer. Forky can always poll the internal list.
export async function notifyForky(result: DecisionMutationResult) {
  if (result.duplicate || !result.event_id) {
    return;
  }

  const event = toForkyEventName(result.event, result.decision.kind);

  if (!event) {
    return;
  }

  const decision = result.decision as DecisionPayloadSource;
  const payload = buildForkyWebhookPayload({
    answeredByRole: await getAnsweredByRole(decision.answered_by),
    decision,
    event,
    eventId: result.event_id,
    sentAt: new Date(),
  });

  if (!(await postForkyEvent(event, result.event_id, payload))) {
    return;
  }

  const admin = createAdminClient();
  await admin
    .from("decisions")
    .update({ forky_notified_at: new Date().toISOString() })
    .eq("id", decision.id);
}

export function toDecisionCardData(row: DecisionRow) {
  return {
    allowNote: row.allow_note,
    answerLabel: row.answer_label,
    answerNote: row.answer_note,
    canChange: new Date(row.expires_at).getTime() > Date.now(),
    context: row.context,
    dateLabel: row.event_date
      ? formatBusinessDate(row.event_date, { day: "numeric", month: "short", weekday: "short" })
      : null,
    id: row.id,
    isTest: row.is_test,
    options: parseDecisionOptions(row.options),
    question: row.question,
    recordHref: row.order_id
      ? `/admin/orders/${row.order_id}`
      : row.inquiry_id
        ? `/admin/inquiries/${row.inquiry_id}`
        : null,
    recordLabel: row.order_id ? "Open order" : row.inquiry_id ? "Open inquiry" : null,
    status: row.status,
    title: row.title,
    urgency: row.urgency,
  };
}
