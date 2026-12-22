"use server";

import { createHash, randomUUID } from "node:crypto";

import { after } from "next/server";
import { z } from "zod";

import { revalidateMarketingSite } from "@/lib/admin/action-helpers";
import { askAiForJson } from "@/lib/ai/provider";
import { checkAssistantLimits, checkPhotoUploadLimit } from "@/lib/assistant/limits";
import { isPreviewServerAction } from "@/lib/assistant/preview";
import type { ApplyResult } from "@/lib/assistant/types";
import { requireAdmin } from "@/lib/auth";
import { postForkyEvent } from "@/lib/forky/webhook";
import {
  buildPhotoAssistantUserMessage,
  MAX_ASSISTANT_PHOTO_BYTES,
  parsePhotoAttachment,
  PHOTO_ASSISTANT_REPLY_SCHEMA,
  PHOTO_ASSISTANT_SYSTEM_PROMPT,
  PHOTO_UPLOADS_PER_HOUR,
  sniffImageType,
  validatePhotoProposal,
  type PhotoAttachment,
  type PhotoMime,
} from "@/lib/photo-assistant/core";
import { applyPhoto, loadPhotoContext, loadSlotAssignments, undoPhoto } from "@/lib/photo-assistant/server";
import { PREVIEW_DRY_RUN_MESSAGE } from "@/lib/preview-guard";
import { publicSitePaths } from "@/lib/site/marketing";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/types/supabase.generated";

const TRY_AGAIN = "That didn't go through. Try again in a minute.";
const NOT_WAITING = "This photo is no longer waiting. Ask again if you still need it.";
const SITE_PATHS = Array.from(new Set(["/", "/gallery", ...publicSitePaths]));

const noteSchema = z.string().trim().min(3).max(1000);
const idSchema = z.string().uuid();

export type PhotoProposeResult =
  | { ok: false; message: string }
  | { ok: true; id: string; kind: "question"; reply: string }
  | {
      ok: true;
      altText: string;
      beforeUrl: string | null;
      caption: string;
      categoryName: string | null;
      id: string;
      kind: "photo";
      replaces: boolean;
      summary: string;
      where: string;
    };

type CheckedPhoto = { bytes: Uint8Array; mime: PhotoMime; sha256: string };

/** Size and real type (from the bytes), never trusting the browser. */
async function readPhoto(value: FormDataEntryValue | null): Promise<CheckedPhoto | string> {
  if (!(value instanceof File) || value.size === 0) return "Please choose a photo first.";
  if (value.size > MAX_ASSISTANT_PHOTO_BYTES) return "That photo is too big. Try a different one.";
  const bytes = new Uint8Array(await value.arrayBuffer());
  const mime = sniffImageType(bytes);
  if (!mime) return "That file isn't a photo I can use. Try a JPG or PNG.";
  return { bytes, mime, sha256: createHash("sha256").update(bytes).digest("hex") };
}

export async function proposePhotoChangeAction(formData: FormData): Promise<PhotoProposeResult> {
  const admin = await requireAdmin();
  const note = noteSchema.safeParse(formData.get("text"));

  if (!note.success) {
    return { ok: false, message: "Tell me a little more about what to do with this photo." };
  }

  const photo = await readPhoto(formData.get("photo"));
  if (typeof photo === "string") return { ok: false, message: photo };

  const limits = await checkAssistantLimits(admin.id);
  if (!limits.ok) return { ok: false, message: limits.message };
  const photoLimit = await checkPhotoUploadLimit(admin.id, PHOTO_UPLOADS_PER_HOUR);
  if (!photoLimit.ok) return { ok: false, message: photoLimit.message };

  let context;
  try {
    context = await loadPhotoContext();
  } catch {
    return { ok: false, message: TRY_AGAIN };
  }

  const ai = await askAiForJson({
    images: [{ data: Buffer.from(photo.bytes).toString("base64"), mediaType: photo.mime }],
    schema: PHOTO_ASSISTANT_REPLY_SCHEMA,
    system: PHOTO_ASSISTANT_SYSTEM_PROMPT,
    user: buildPhotoAssistantUserMessage({ ...context, note: note.data }),
  });
  const proposal = ai.ok ? validatePhotoProposal(ai.data, context.targets, context.categories) : null;
  const target = proposal?.kind === "photo" ? context.targets.find((entry) => entry.key === proposal.plan.targetKey) : null;

  let slot: Awaited<ReturnType<typeof loadSlotAssignments>> = [];
  try {
    slot = target ? await loadSlotAssignments(target) : [];
  } catch {
    return { ok: false, message: TRY_AGAIN };
  }

  // The photo itself is not stored until Approve; only its fingerprint is kept.
  const attachment: Omit<PhotoAttachment, "plan"> & { plan: PhotoAttachment["plan"] | null } = {
    beforeAssetIds: slot.map((row) => row.asset_id),
    bytes: photo.bytes.length,
    kind: "photo",
    mime: photo.mime,
    plan: proposal?.kind === "photo" ? proposal.plan : null,
    sha256: photo.sha256,
  };
  const id = randomUUID();
  const isTest = await isPreviewServerAction();
  const { error } = await createAdminClient()
    .from("site_change_log")
    .insert({
      attachments: [attachment] as unknown as Json,
      id,
      input_tokens: ai.inputTokens,
      is_test: isTest,
      model: ai.ok ? ai.model : null,
      output_tokens: ai.outputTokens,
      request_text: note.data,
      request_via: "typed",
      requested_by: admin.id,
      status: proposal?.kind === "photo" ? "proposed" : proposal ? "rejected" : "failed",
      summary: proposal?.summary || proposal?.reply || null,
      tier: "content",
    });

  if (error) {
    console.error("[photo-assistant] log insert failed", error.code);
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

  if (proposal.kind === "question" || !target) {
    return { id, kind: "question", ok: true, reply: proposal.reply || "Where should this photo go?" };
  }

  return {
    altText: proposal.plan.altText,
    beforeUrl: target.action === "replace" ? (slot[0]?.public_url ?? null) : null,
    caption: proposal.plan.caption,
    categoryName: proposal.plan.categoryName,
    id,
    kind: "photo",
    ok: true,
    replaces: target.action === "replace",
    summary: proposal.summary,
    where: proposal.plan.targetLabel,
  };
}

async function loadPhotoRow(id: string) {
  const { data } = await createAdminClient()
    .from("site_change_log")
    .select("id, status, attachments, is_test, request_text, summary")
    .eq("id", id)
    .maybeSingle();
  const attachment = data ? parsePhotoAttachment(data.attachments) : null;
  return data && attachment ? { ...data, attachment } : null;
}

/** She sends the same photo again with Approve; it must match the one the AI saw. */
export async function approvePhotoChangeAction(formData: FormData): Promise<ApplyResult> {
  const admin = await requireAdmin();
  const id = idSchema.safeParse(formData.get("id"));
  const row = id.success ? await loadPhotoRow(id.data) : null;

  if (!row || row.status !== "proposed") {
    return { ok: false, message: NOT_WAITING };
  }

  const photo = await readPhoto(formData.get("photo"));
  if (typeof photo === "string" || photo.sha256 !== row.attachment.sha256) {
    return { ok: false, message: "That isn't the photo from the preview. Please start again." };
  }

  const { targets } = await loadPhotoContext().catch(() => ({ targets: [] as never[] }));
  const target = targets.find((entry) => entry.key === row.attachment.plan.targetKey);
  if (!target) return { ok: false, message: TRY_AGAIN };

  const db = createAdminClient();
  const now = new Date().toISOString();
  // Claim the row first so a double tap cannot upload twice.
  const { data: claimed } = await db
    .from("site_change_log")
    .update({ approved_at: now, approved_by: admin.id, status: "approved" })
    .eq("id", row.id)
    .eq("status", "proposed")
    .select("id")
    .maybeSingle();

  if (!claimed) return { ok: false, message: NOT_WAITING };

  // Deploy previews share the live database and storage: stop before uploading anything.
  if (await isPreviewServerAction()) {
    return { ok: true, dryRun: true, message: PREVIEW_DRY_RUN_MESSAGE };
  }

  let applied: PhotoAttachment["applied"] | null = null;
  try {
    applied = await applyPhoto({ attachment: row.attachment, bytes: photo.bytes, target, userId: admin.id });
  } catch (error) {
    console.error("[photo-assistant] apply failed", error instanceof Error ? error.message : "unknown");
    await db.from("site_change_log").update({ status: "failed" }).eq("id", row.id);
    return { ok: false, message: TRY_AGAIN };
  }

  if (!applied) {
    await db.from("site_change_log").update({ status: "rejected" }).eq("id", row.id);
    return { ok: false, message: "That spot on your site changed since. Please ask again." };
  }

  await db
    .from("site_change_log")
    .update({ attachments: [{ ...row.attachment, applied }] as unknown as Json, published_at: now, status: "published" })
    .eq("id", row.id);
  revalidateMarketingSite(SITE_PATHS);
  after(() =>
    postForkyEvent("site_change.photo_published", randomUUID(), {
      id: row.id,
      is_test: row.is_test,
      request_text: row.request_text,
      summary: row.summary,
      target: row.attachment.plan.targetKey,
    }),
  );

  return { ok: true, dryRun: false, message: "Done! Your photo is on the site." };
}

export async function undoPhotoChangeAction(input: { id: string }): Promise<ApplyResult> {
  const admin = await requireAdmin();
  const id = idSchema.safeParse(input?.id);
  const row = id.success ? await loadPhotoRow(id.data) : null;

  if (await isPreviewServerAction()) {
    return { ok: true, dryRun: true, message: PREVIEW_DRY_RUN_MESSAGE };
  }

  const applied = row?.attachment.applied;
  const log = () => createAdminClient().from("site_change_log");
  const { data: claimed } =
    row && applied
      ? await log()
          .update({ rolled_back_at: new Date().toISOString(), rolled_back_by: admin.id, status: "rolled_back" })
          .eq("id", row.id)
          .eq("status", "published")
          .select("id")
          .maybeSingle()
      : { data: null };

  if (!row || !applied || !claimed) {
    return { ok: false, message: "There's nothing to undo here." };
  }

  const restore = () => log().update({ rolled_back_at: null, rolled_back_by: null, status: "published" }).eq("id", row.id);

  try {
    if (!(await undoPhoto(applied))) {
      await restore();
      return { ok: false, message: "That photo is used somewhere else now. Remove it on the Media screen." };
    }
  } catch (error) {
    console.error("[photo-assistant] undo failed", error instanceof Error ? error.message : "unknown");
    await restore();
    return { ok: false, message: TRY_AGAIN };
  }

  revalidateMarketingSite(SITE_PATHS);
  return { ok: true, dryRun: false, message: "Undone. The photo is off your site." };
}

export async function discardPhotoChangeAction(input: { id: string }): Promise<void> {
  await requireAdmin();
  const id = idSchema.safeParse(input?.id);

  if (id.success) {
    await createAdminClient().from("site_change_log").update({ status: "rejected" }).eq("id", id.data).eq("status", "proposed");
  }
}
