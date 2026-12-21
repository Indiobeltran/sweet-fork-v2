"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { askAiForJson } from "@/lib/ai/provider";
import { checkAssistantLimits } from "@/lib/assistant/limits";
import { isPreviewServerAction } from "@/lib/assistant/preview";
import { requireAdmin } from "@/lib/auth";
import {
  buildFeedbackShapeMessage,
  FEEDBACK_SHAPE_SCHEMA,
  FEEDBACK_SHAPE_SYSTEM_PROMPT,
  resolvedAtFor,
  shapeFeedbackRequestSchema,
  submitFeedbackRequestSchema,
  toFeedbackInsert,
  updateFeedbackRequestSchema,
  validateShapedFeedback,
  type FeedbackDraft,
  type SubmitFeedbackRequest,
} from "@/lib/feedback/core";
import { postForkyEvent } from "@/lib/forky/webhook";
import { createAdminClient } from "@/lib/supabase/admin";

const FEEDBACK_PATH = "/admin/feedback";
const TRY_AGAIN = "That didn't go through. Try again in a minute.";

export type ShapeFeedbackResult = { ok: true; draft: FeedbackDraft } | { ok: false; message: string };
export type SubmitFeedbackResult = { ok: true } | { ok: false; message: string };

/** Turns her brain dump into a draft. Nothing is saved; she can still send as-is. */
export async function shapeFeedbackAction(input: {
  answers?: string;
  draft?: { shapedSummary: string; title: string } | null;
  raw: string;
  sourcePath?: string | null;
}): Promise<ShapeFeedbackResult> {
  const admin = await requireAdmin();
  const parsed = shapeFeedbackRequestSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, message: "Say a little more first, then I can help." };
  }

  // shortcut: shaping calls are not logged, so they count toward the hourly cap and
  // monthly budget of the other assistants but add no usage of their own. Log them if
  // feedback volume ever becomes more than a handful a day.
  const limits = await checkAssistantLimits(admin.id);
  if (!limits.ok) return { ok: false, message: `${limits.message} You can still send it as-is.` };

  const ai = await askAiForJson({
    schema: FEEDBACK_SHAPE_SCHEMA,
    system: FEEDBACK_SHAPE_SYSTEM_PROMPT,
    user: buildFeedbackShapeMessage(parsed.data),
  });

  if (!ai.ok) {
    return {
      ok: false,
      message:
        ai.reason === "not_configured"
          ? "The helper isn't set up yet. You can still send it as-is."
          : "I couldn't shape that one. You can still send it as-is.",
    };
  }

  const draft = validateShapedFeedback(ai.data, parsed.data.sourcePath);
  return draft ? { ok: true, draft } : { ok: false, message: "I couldn't shape that one. You can still send it as-is." };
}

export async function submitFeedbackAction(input: SubmitFeedbackRequest): Promise<SubmitFeedbackResult> {
  const admin = await requireAdmin();
  const parsed = submitFeedbackRequestSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, message: "Say a little more first, then send it." };
  }

  const row = toFeedbackInsert(parsed.data);
  const id = randomUUID();
  const isTest = await isPreviewServerAction();
  const { data: saved, error } = await createAdminClient()
    .from("app_feedback")
    .insert({ ...row, id, is_test: isTest, submitted_by: admin.id })
    .select("created_at")
    .single();

  if (error || !saved) {
    console.error("[feedback] insert failed", error?.code);
    return { ok: false, message: TRY_AGAIN };
  }

  after(() =>
    postForkyEvent("feedback.submitted", id, {
      feedback: {
        ai_followups: row.ai_followups,
        category: row.category,
        created_at: saved.created_at,
        id,
        is_test: isTest,
        raw_input: row.raw_input,
        shaped_summary: row.shaped_summary,
        source_path: row.source_path,
        submitted_by: admin.fullName || admin.email,
        title: row.title,
      },
    }),
  );

  revalidatePath(FEEDBACK_PATH);
  return { ok: true };
}

/** Brandon's triage: status plus an optional reply note. Plain form post. */
export async function updateFeedbackAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const parsed = updateFeedbackRequestSchema.safeParse({
    brandonNote: formData.get("brandonNote"),
    id: formData.get("id"),
    status: formData.get("status"),
  });

  if (!parsed.success) return;

  const { error } = await createAdminClient()
    .from("app_feedback")
    .update({
      brandon_note: parsed.data.brandonNote,
      resolved_at: resolvedAtFor(parsed.data.status, new Date()),
      status: parsed.data.status,
    })
    .eq("id", parsed.data.id);

  if (error) console.error("[feedback] update failed", error.code);
  revalidatePath(FEEDBACK_PATH);
}
