"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { askAiForJson } from "@/lib/ai/provider";
import { checkAssistantLimits } from "@/lib/assistant/limits";
import { isPreviewServerAction } from "@/lib/assistant/preview";
import type { ApplyResult, AssistantInput, ProposeResult } from "@/lib/assistant/types";
import { requireAdmin } from "@/lib/auth";
import { getBusinessDateKey } from "@/lib/business-time";
import { postForkyEvent } from "@/lib/forky/webhook";
import {
  buildDetailWrites,
  buildOrderAssistantUserMessage,
  CONFIRM_MESSAGE,
  formatDetailValue,
  ORDER_ASSISTANT_REPLY_SCHEMA,
  ORDER_ASSISTANT_SYSTEM_PROMPT,
  parseStoredWrites,
  validateDetailProposal,
  type DetailChange,
  type EntityType,
} from "@/lib/order-assistant/core";
import { catalogFor, loadDetailEntity, runDetailWrites } from "@/lib/order-assistant/server";
import { PREVIEW_DRY_RUN_MESSAGE } from "@/lib/preview-guard";
import { createAdminClient } from "@/lib/supabase/admin";

const TRY_AGAIN = "That didn't go through. Try again in a minute.";
const NOT_WAITING = "This change is no longer waiting. Ask again if you still need it.";
const DRIFTED = "Those details changed since. Please ask again.";

const requestSchema = z.object({ text: z.string().trim().min(3).max(1000) });
const targetSchema = z.object({ id: z.string().uuid(), type: z.enum(["inquiry", "order"]) });
const idSchema = z.object({ confirm: z.boolean().optional(), id: z.string().uuid() });

function revalidateEntity(type: string, id: string) {
  revalidatePath("/admin");
  revalidatePath(type === "order" ? "/admin/orders" : "/admin/inquiries");
  revalidatePath(type === "order" ? `/admin/orders/${id}` : `/admin/inquiries/${id}`);
  revalidatePath("/admin/calendar");
}

/** Bound per card: `proposeDetailChangeAction.bind(null, type, id)`. */
export async function proposeDetailChangeAction(
  type: EntityType,
  entityId: string,
  input: AssistantInput,
): Promise<ProposeResult> {
  const admin = await requireAdmin();
  const target = targetSchema.safeParse({ id: entityId, type });
  const parsed = requestSchema.safeParse(input);

  if (!target.success) {
    return { ok: false, message: "I couldn't find that order." };
  }

  if (!parsed.success) {
    return { ok: false, message: "Tell me a little more about what changed." };
  }

  const limits = await checkAssistantLimits(admin.id);

  if (!limits.ok) {
    return { ok: false, message: limits.message };
  }

  let entity;
  try {
    entity = await loadDetailEntity(target.data.type, target.data.id);
  } catch {
    return { ok: false, message: TRY_AGAIN };
  }

  if (!entity) {
    return { ok: false, message: "I couldn't find that order." };
  }

  const note = parsed.data.text;
  const catalog = catalogFor(entity);
  const ai = await askAiForJson({
    schema: ORDER_ASSISTANT_REPLY_SCHEMA,
    system: ORDER_ASSISTANT_SYSTEM_PROMPT,
    user: buildOrderAssistantUserMessage({
      catalog,
      customerName: entity.customerName,
      note,
      today: getBusinessDateKey(),
      type: entity.type,
    }),
  });
  const proposal = ai.ok ? validateDetailProposal(ai.data, catalog, note) : null;
  const writes = proposal
    ? buildDetailWrites({
        catalog,
        changes: proposal.changes,
        linkedInquiry: entity.linkedInquiry,
        now: new Date().toISOString(),
        row: entity.row,
        type: entity.type,
      })
    : [];
  const hasChanges = Boolean(proposal && writes.length > 0);
  const isTest = await isPreviewServerAction();
  const id = randomUUID();
  const { error } = await createAdminClient()
    .from("order_change_log")
    .insert({
      changes: proposal?.changes ?? [],
      confirm_reasons: proposal?.confirmReasons ?? [],
      entity_id: entity.row.id,
      entity_type: entity.type,
      id,
      input_tokens: ai.inputTokens,
      is_test: isTest,
      model: ai.ok ? ai.model : null,
      output_tokens: ai.outputTokens,
      request_text: note,
      request_via: "typed",
      requested_by: admin.id,
      status: hasChanges ? "proposed" : proposal ? "rejected" : "failed",
      summary: proposal?.summary || proposal?.reply || null,
      writes,
    });

  if (error) {
    console.error("[order-assistant] log insert failed", error.code);
    return { ok: false, message: TRY_AGAIN };
  }

  if (!ai.ok && ai.reason === "not_configured") {
    return { ok: false, message: "The helper isn't set up yet. Ask Brandon to add the AI key." };
  }

  if (!ai.ok) {
    return { ok: false, message: "The helper is slow right now. Your words are still here, tap again." };
  }

  if (!proposal) {
    return { ok: false, message: "I couldn't work that out safely. Try saying it another way." };
  }

  return {
    changes: proposal.changes.map(({ after: next, before, fieldId, label }) => {
      const kind = catalog.find((field) => field.id === fieldId)?.kind ?? "text";
      const today = getBusinessDateKey();
      return { after: formatDetailValue(kind, next, today), before: formatDetailValue(kind, before, today), label };
    }),
    confirmMessage: proposal.confirmReasons.length > 0 ? CONFIRM_MESSAGE : null,
    id,
    kind: hasChanges ? "changes" : "question",
    ok: true,
    reply: proposal.reply,
    summary: proposal.summary,
  };
}

async function loadLogRow(id: string) {
  const { data } = await createAdminClient()
    .from("order_change_log")
    .select("id, status, entity_type, entity_id, changes, writes, confirm_reasons, is_test, request_text, summary")
    .eq("id", id)
    .maybeSingle();
  return data;
}

type LogRow = NonNullable<Awaited<ReturnType<typeof loadLogRow>>>;

function notifyForky(event: "order_change.applied" | "order_change.undone", row: LogRow, dryRun: boolean) {
  after(() =>
    postForkyEvent(event, randomUUID(), {
      changes: (row.changes as DetailChange[]).map(({ after: next, before, fieldId, label }) => ({
        after: next,
        before,
        field_id: fieldId,
        label,
      })),
      confirm_reasons: row.confirm_reasons,
      dry_run: dryRun,
      entity_id: row.entity_id,
      entity_type: row.entity_type,
      id: row.id,
      is_test: row.is_test,
      note: row.request_text,
      summary: row.summary,
    }).then((sent) => {
      if (sent) {
        return createAdminClient()
          .from("order_change_log")
          .update({ forky_notified_at: new Date().toISOString() })
          .eq("id", row.id)
          .then(() => undefined);
      }
    }),
  );
}

export async function approveDetailChangeAction(input: { confirm?: boolean; id: string }): Promise<ApplyResult> {
  const admin = await requireAdmin();
  const parsed = idSchema.safeParse(input);
  const row = parsed.success ? await loadLogRow(parsed.data.id) : null;

  if (!parsed.success || !row || row.status !== "proposed") {
    return { ok: false, message: NOT_WAITING };
  }

  if (row.confirm_reasons.length > 0 && !parsed.data.confirm) {
    return { ok: false, message: "Please tick the box first." };
  }

  const db = createAdminClient();
  const now = new Date().toISOString();
  // Claim the row first so a double tap cannot apply twice.
  const { data: claimed } = await db
    .from("order_change_log")
    .update({ approved_at: now, approved_by: admin.id, status: "approved" })
    .eq("id", row.id)
    .eq("status", "proposed")
    .select("id")
    .maybeSingle();

  if (!claimed) {
    return { ok: false, message: NOT_WAITING };
  }

  if (await isPreviewServerAction()) {
    notifyForky("order_change.applied", row, true);
    return { ok: true, dryRun: true, message: PREVIEW_DRY_RUN_MESSAGE };
  }

  const setStatus = (status: "applied" | "failed" | "rejected") =>
    db
      .from("order_change_log")
      .update(status === "applied" ? { applied_at: now, status } : { status })
      .eq("id", row.id);
  let applied = false;

  try {
    applied = await runDetailWrites(parseStoredWrites(row.writes), "apply");
  } catch (error) {
    console.error("[order-assistant] apply failed", error instanceof Error ? error.message : "unknown");
    await setStatus("failed");
    return { ok: false, message: TRY_AGAIN };
  }

  if (!applied) {
    await setStatus("rejected");
    return { ok: false, message: DRIFTED };
  }

  await setStatus("applied");
  revalidateEntity(row.entity_type, row.entity_id);
  notifyForky("order_change.applied", row, false);

  return { ok: true, dryRun: false, message: "Done! Details updated." };
}

export async function undoDetailChangeAction(input: { id: string }): Promise<ApplyResult> {
  const admin = await requireAdmin();
  const parsed = idSchema.safeParse(input);
  const row = parsed.success ? await loadLogRow(parsed.data.id) : null;

  if (await isPreviewServerAction()) {
    return { ok: true, dryRun: true, message: PREVIEW_DRY_RUN_MESSAGE };
  }

  const { data: claimed } = row
    ? await createAdminClient()
        .from("order_change_log")
        .update({ rolled_back_at: new Date().toISOString(), rolled_back_by: admin.id, status: "rolled_back" })
        .eq("id", row.id)
        .eq("status", "applied")
        .select("id")
        .maybeSingle()
    : { data: null };

  if (!row || !claimed) {
    return { ok: false, message: "There's nothing to undo here." };
  }

  const restore = () =>
    createAdminClient()
      .from("order_change_log")
      .update({ rolled_back_at: null, rolled_back_by: null, status: "applied" })
      .eq("id", row.id);

  try {
    if (!(await runDetailWrites(parseStoredWrites(row.writes), "undo"))) {
      await restore();
      return { ok: false, message: "Those details changed again since, so I left them alone." };
    }
  } catch (error) {
    console.error("[order-assistant] undo failed", error instanceof Error ? error.message : "unknown");
    await restore();
    return { ok: false, message: TRY_AGAIN };
  }

  revalidateEntity(row.entity_type, row.entity_id);
  notifyForky("order_change.undone", row, false);

  return { ok: true, dryRun: false, message: "Undone. Details are back to how they were." };
}

export async function discardDetailChangeAction(input: { id: string }): Promise<void> {
  await requireAdmin();
  const parsed = idSchema.safeParse(input);

  if (parsed.success) {
    await createAdminClient()
      .from("order_change_log")
      .update({ status: "rejected" })
      .eq("id", parsed.data.id)
      .eq("status", "proposed");
  }
}
