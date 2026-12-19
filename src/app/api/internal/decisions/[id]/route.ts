import { z } from "zod";

import { friendlyDecisionError, patchDecisionRequestSchema } from "@/lib/decisions/core";
import { guardInternalRequest, internalJson } from "@/lib/decisions/internal-api";
import { expireStaleDecisions, notifyForky, parseDecisionMutationResult } from "@/lib/decisions/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TablesUpdate } from "@/types/supabase.generated";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

type RouteContext = { params: Promise<{ id: string }> };

// PATCH /api/internal/decisions/<id>
//   { "processed": true | false }                     mark Forky's handling
//   { "cancel": true }                                close an open question
//   { "answer": { "letter": "B", "note": null } }     record a mailto reply (answered_via = "email")
//   { "update": { ...question fields } }              edit an open question
export async function PATCH(request: Request, context: RouteContext) {
  const blocked = guardInternalRequest(request);
  if (blocked) return blocked;

  const { id } = await context.params;

  if (!z.string().uuid().safeParse(id).success) {
    return internalJson({ error: "Not found" }, 404);
  }

  const rawBody = await request.text();

  if (rawBody.length > MAX_BODY_BYTES) {
    return internalJson({ error: "Body too large" }, 413);
  }

  let json: unknown;

  try {
    json = JSON.parse(rawBody);
  } catch {
    return internalJson({ error: "Invalid JSON" }, 400);
  }

  const parsed = patchDecisionRequestSchema.safeParse(json);

  if (!parsed.success) {
    return internalJson({ error: "Invalid request", issues: parsed.error.flatten() }, 400);
  }

  const admin = createAdminClient();
  await expireStaleDecisions();

  const { data: existing, error: loadError } = await admin.from("decisions").select("*").eq("id", id).maybeSingle();

  if (loadError) {
    return internalJson({ error: "Could not load decision" }, 500);
  }

  if (!existing) {
    return internalJson({ error: "Not found" }, 404);
  }

  const body = parsed.data;

  if (body.answer) {
    const { data, error } = await admin.rpc("record_decision_answer", {
      p_actor: null,
      p_id: id,
      p_letter: body.answer.letter ?? null,
      p_note: body.answer.note ?? null,
      p_via: "email",
    });
    const result = parseDecisionMutationResult(data);

    if (error || !result) {
      return internalJson({ error: friendlyDecisionError(error?.message), reason: error?.message ?? "unknown" }, 409);
    }

    // Forky already knows about this answer, but other listeners rely on the event stream.
    await notifyForky(result);
    return internalJson({ decision: result.decision, duplicate: result.duplicate, event_id: result.event_id });
  }

  let update: TablesUpdate<"decisions"> = {};
  let event: "canceled" | "processed" | null = null;

  if (body.processed !== undefined) {
    if (existing.status !== "answered") {
      return internalJson({ error: "Only answered decisions can be marked processed" }, 409);
    }

    update = { processed_at: body.processed ? new Date().toISOString() : null };
    event = body.processed ? "processed" : null;
  } else if (body.cancel) {
    if (existing.status !== "open") {
      return internalJson({ decision: existing, unchanged: true });
    }

    update = { status: "canceled" };
    event = "canceled";
  } else if (body.update) {
    if (existing.status !== "open") {
      return internalJson({ error: "Only open questions can be edited" }, 409);
    }

    const { expires_at, ...fields } = body.update;
    update = expires_at ? { ...fields, expires_at } : fields;
  }

  const { data: updated, error } = await admin.from("decisions").update(update).eq("id", id).select("*").single();

  if (error) {
    console.error("[internal decisions] patch failed", error.code, error.message);
    return internalJson({ error: "Could not update decision" }, 500);
  }

  if (event) {
    await admin.from("decision_events").insert({ decision_id: id, event, via: "forky" });
  }

  return internalJson({ decision: updated });
}
