import "server-only";

import { formatBusinessDate } from "@/lib/business-time";
import {
  buildForkyWebhookPayload,
  parseDecisionOptions,
  signForkyWebhookBody,
  sortOpenDecisions,
  toForkyEventName,
  type DecisionPayloadSource,
} from "@/lib/decisions/core";
import { isSupabaseConfigured } from "@/lib/env";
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
const WEBHOOK_TIMEOUT_MS = 5_000;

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
  const { count, error } = await admin
    .from("decisions")
    .select("id", { count: "exact", head: true })
    .eq("status", "open")
    .gt("expires_at", new Date().toISOString());

  return error ? 0 : (count ?? 0);
}

export async function getOpenDecisions(limit?: number) {
  if (!isSupabaseConfigured()) {
    return [];
  }

  await expireStaleDecisions();

  const admin = createAdminClient();
  const { data, error } = await admin.from("decisions").select("*").eq("status", "open").limit(200);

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
  const { data, error } = await admin
    .from("decisions")
    .select("*")
    .eq("status", "answered")
    .gte("answered_at", since)
    .order("answered_at", { ascending: false })
    .limit(60);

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
  const url = process.env.FORKY_WEBHOOK_URL?.trim();
  const secret = process.env.FORKY_WEBHOOK_SECRET?.trim();

  if (result.duplicate || !result.event_id) {
    return;
  }

  const event = toForkyEventName(result.event, result.decision.kind);

  if (!event) {
    return;
  }

  if (!url || !secret) {
    console.info("[decisions] Forky webhook not configured; skipping", event);
    return;
  }

  try {
    const decision = result.decision as DecisionPayloadSource;
    const rawBody = JSON.stringify(
      buildForkyWebhookPayload({
        answeredByRole: await getAnsweredByRole(decision.answered_by),
        decision,
        event,
        eventId: result.event_id,
        sentAt: new Date(),
      }),
    );

    const response = await fetch(url, {
      body: rawBody,
      headers: {
        "Content-Type": "application/json",
        "X-Forky-Event": event,
        "X-Forky-Event-Id": result.event_id,
        "X-Hub-Signature-256": signForkyWebhookBody(rawBody, secret),
      },
      method: "POST",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.error("[decisions] Forky webhook failed", event, response.status);
      return;
    }

    const admin = createAdminClient();
    await admin
      .from("decisions")
      .update({ forky_notified_at: new Date().toISOString() })
      .eq("id", decision.id);
  } catch (error) {
    console.error("[decisions] Forky webhook error", event, error instanceof Error ? error.name : "unknown");
  }
}

export function toDecisionCardData(row: DecisionRow) {
  return {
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
