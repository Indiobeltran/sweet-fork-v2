"use server";

import { randomUUID } from "node:crypto";

import { after } from "next/server";
import { z } from "zod";

import { revalidateMarketingSite } from "@/lib/admin/action-helpers";
import { askAiForJson } from "@/lib/ai/provider";
import { checkAssistantLimits } from "@/lib/assistant/limits";
import { isPreviewServerAction } from "@/lib/assistant/preview";
import type { ApplyResult, AssistantInput, ProposeResult } from "@/lib/assistant/types";
import { requireAdmin } from "@/lib/auth";
import { postForkyEvent } from "@/lib/forky/webhook";
import { parsePhotoAttachment } from "@/lib/photo-assistant/core";
import { PREVIEW_DRY_RUN_MESSAGE } from "@/lib/preview-guard";
import {
  buildSiteAssistantUserMessage,
  parseStoredChanges,
  SITE_ASSISTANT_REPLY_SCHEMA,
  SITE_ASSISTANT_SYSTEM_PROMPT,
  validateSiteProposal,
  type ProposedChange,
} from "@/lib/site-assistant/core";
import { loadSiteCatalog, writeSiteChanges } from "@/lib/site-assistant/server";
import { createAdminClient } from "@/lib/supabase/admin";

const TRY_AGAIN = "That didn't go through. Try again in a minute.";
const PRICE_WARNING = "This changes a price on your website. Prices in Square and on orders stay the same.";
const DRIFTED = "Something on that page changed since. Please ask again.";

const requestSchema = z.object({ text: z.string().trim().min(3).max(1000) });
const idSchema = z.object({ confirm: z.boolean().optional(), id: z.string().uuid() });

function toForkyChanges(changes: ProposedChange[]) {
  return changes.map(({ after, before, fieldId, label, price }) => ({ after, before, field_id: fieldId, label, price }));
}

export async function proposeSiteChangeAction(input: AssistantInput): Promise<ProposeResult> {
  const admin = await requireAdmin();
  const parsed = requestSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, message: "Tell me a little more about what to change." };
  }

  const limits = await checkAssistantLimits(admin.id);

  if (!limits.ok) {
    return { ok: false, message: limits.message };
  }

  let catalog;
  try {
    catalog = await loadSiteCatalog();
  } catch {
    return { ok: false, message: TRY_AGAIN };
  }

  const ai = await askAiForJson({
    schema: SITE_ASSISTANT_REPLY_SCHEMA,
    system: SITE_ASSISTANT_SYSTEM_PROMPT,
    user: buildSiteAssistantUserMessage(catalog, parsed.data.text),
  });
  const proposal = ai.ok ? validateSiteProposal(ai.data, catalog) : null;
  const isTest = await isPreviewServerAction();
  const kind = !proposal
    ? null
    : proposal.tier === "code"
      ? "handoff"
      : proposal.changes.length > 0
        ? "changes"
        : "question";
  const id = randomUUID();
  const { error } = await createAdminClient()
    .from("site_change_log")
    .insert({
      changes: proposal?.changes ?? [],
      id,
      input_tokens: ai.inputTokens,
      is_test: isTest,
      model: ai.ok ? ai.model : null,
      output_tokens: ai.outputTokens,
      price_change: proposal?.changes.some((change) => change.price) ?? false,
      request_text: parsed.data.text,
      request_via: "typed",
      requested_by: admin.id,
      status: kind === "changes" ? "proposed" : kind === "handoff" ? "awaiting_brandon" : kind ? "rejected" : "failed",
      summary: proposal?.summary || proposal?.reply || null,
      tier: proposal?.tier ?? "content",
    });

  if (error) {
    console.error("[site-assistant] log insert failed", error.code);
    return { ok: false, message: TRY_AGAIN };
  }

  if (!ai.ok && ai.reason === "not_configured") {
    return { ok: false, message: "The helper isn't set up yet. Ask Brandon to add the AI key." };
  }

  if (!ai.ok) {
    return { ok: false, message: "The helper is slow right now. Your words are still here, tap again." };
  }

  if (!proposal || !kind) {
    return { ok: false, message: "I couldn't work that out safely. Try saying it another way." };
  }

  if (kind === "handoff") {
    after(() =>
      postForkyEvent("site_change.code_request", randomUUID(), {
        id,
        is_test: isTest,
        request_text: parsed.data.text,
        summary: proposal.summary,
      }),
    );
  }

  return {
    changes: proposal.changes.map(({ after: next, before, label, page }) => ({ after: next, before, label, page })),
    confirmMessage: proposal.changes.some((change) => change.price) ? PRICE_WARNING : null,
    id,
    kind,
    ok: true,
    reply: proposal.reply,
    summary: proposal.summary,
  };
}

async function loadLogRow(id: string) {
  const { data } = await createAdminClient()
    .from("site_change_log")
    .select("id, status, changes, price_change, is_test, request_text, summary, attachments")
    .eq("id", id)
    .maybeSingle();
  // Photo rows have their own approve/undo (photo-actions.ts).
  return data && !parsePhotoAttachment(data.attachments) ? data : null;
}

export async function approveSiteChangeAction(input: { confirm?: boolean; id: string }): Promise<ApplyResult> {
  const admin = await requireAdmin();
  const parsed = idSchema.safeParse(input);
  const row = parsed.success ? await loadLogRow(parsed.data.id) : null;

  if (!parsed.success || !row || row.status !== "proposed") {
    return { ok: false, message: "This change is no longer waiting. Ask again if you still need it." };
  }

  if (row.price_change && !parsed.data.confirm) {
    return { ok: false, message: "Please tick the price box first." };
  }

  const changes = parseStoredChanges(row.changes);
  const db = createAdminClient();
  const now = new Date().toISOString();
  // Claim the row first so a double tap cannot apply twice.
  const { data: claimed } = await db
    .from("site_change_log")
    .update({ approved_at: now, approved_by: admin.id, status: "approved" })
    .eq("id", row.id)
    .eq("status", "proposed")
    .select("id")
    .maybeSingle();

  if (!claimed) {
    return { ok: false, message: "This change is no longer waiting. Ask again if you still need it." };
  }

  if (await isPreviewServerAction()) {
    return { ok: true, dryRun: true, message: PREVIEW_DRY_RUN_MESSAGE };
  }

  const setStatus = (status: "failed" | "published" | "rejected") =>
    db
      .from("site_change_log")
      .update(status === "published" ? { published_at: now, status } : { status })
      .eq("id", row.id);
  let applied = false;

  try {
    applied = await writeSiteChanges(changes, "apply");
  } catch (error) {
    console.error("[site-assistant] apply failed", error instanceof Error ? error.message : "unknown");
    await setStatus("failed");
    return { ok: false, message: TRY_AGAIN };
  }

  if (!applied) {
    await setStatus("rejected");
    return { ok: false, message: DRIFTED };
  }

  await setStatus("published");
  revalidateMarketingSite();

  if (row.price_change) {
    after(() =>
      postForkyEvent("site_change.price_changed", randomUUID(), {
        changes: toForkyChanges(changes.filter((change) => change.price)),
        id: row.id,
        is_test: row.is_test,
        request_text: row.request_text,
        summary: row.summary,
      }),
    );
  }

  return { ok: true, dryRun: false, message: "Done! Your site is updated." };
}

export async function undoSiteChangeAction(input: { id: string }): Promise<ApplyResult> {
  const admin = await requireAdmin();
  const parsed = idSchema.safeParse(input);
  const row = parsed.success ? await loadLogRow(parsed.data.id) : null;

  if (await isPreviewServerAction()) {
    return { ok: true, dryRun: true, message: PREVIEW_DRY_RUN_MESSAGE };
  }

  const log = createAdminClient().from("site_change_log");
  const { data: claimed } = row
    ? await log
        .update({ rolled_back_at: new Date().toISOString(), rolled_back_by: admin.id, status: "rolled_back" })
        .eq("id", row.id)
        .eq("status", "published")
        .select("id")
        .maybeSingle()
    : { data: null };

  if (!row || !claimed) {
    return { ok: false, message: "There's nothing to undo here." };
  }

  const restore = () =>
    createAdminClient()
      .from("site_change_log")
      .update({ rolled_back_at: null, rolled_back_by: null, status: "published" })
      .eq("id", row.id);

  try {
    if (!(await writeSiteChanges(parseStoredChanges(row.changes), "undo"))) {
      await restore();
      return { ok: false, message: "That part of the site changed again since, so I left it alone." };
    }
  } catch (error) {
    console.error("[site-assistant] undo failed", error instanceof Error ? error.message : "unknown");
    await restore();
    return { ok: false, message: TRY_AGAIN };
  }

  revalidateMarketingSite();

  return { ok: true, dryRun: false, message: "Undone. Your site is back to how it was." };
}

export async function discardSiteChangeAction(input: { id: string }): Promise<void> {
  await requireAdmin();
  const parsed = idSchema.safeParse(input);

  if (parsed.success) {
    await createAdminClient()
      .from("site_change_log")
      .update({ status: "rejected" })
      .eq("id", parsed.data.id)
      .eq("status", "proposed");
  }
}
