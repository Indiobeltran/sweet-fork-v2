import "server-only";

import { randomUUID } from "node:crypto";

import { buildSeoPhotoSlug, buildSeoStoragePath } from "@/lib/admin/photo-seo";
import { toWebPhoto } from "@/lib/admin/web-photo";
import { getBusinessDateKey } from "@/lib/business-time";
import {
  buildPhotoTargets,
  type GalleryCategory,
  type PhotoAttachment,
  type PhotoTarget,
} from "@/lib/photo-assistant/core";
import { marketingMediaBucket, mediaPlacementDefinitions } from "@/lib/site/marketing";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TablesInsert } from "@/types/supabase.generated";

type SlotAssignment = { asset_id: string; display_order: number; id: string; public_url: string | null };

export async function loadPhotoContext(): Promise<{ categories: GalleryCategory[]; targets: PhotoTarget[] }> {
  const { data, error } = await createAdminClient()
    .from("gallery_categories")
    .select("id, name, slug")
    .eq("is_active", true)
    .order("display_order");
  if (error) throw new Error("categories failed");
  return { categories: data ?? [], targets: buildPhotoTargets(mediaPlacementDefinitions) };
}

/** Page assignments currently in a spot, first one first. */
export async function loadSlotAssignments(target: PhotoTarget): Promise<SlotAssignment[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("media_assignments")
    .select("id, display_order, media_asset_id")
    .eq("assignment_type", "page")
    .eq("page_key", target.pageKey)
    .eq("section_key", target.sectionKey)
    .eq("slot_key", target.slotKey)
    .order("display_order");
  if (error) throw new Error("slot failed");
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const { data: assets, error: assetError } = await db
    .from("media_assets")
    .select("id, public_url")
    .in("id", rows.map((row) => row.media_asset_id));
  if (assetError) throw new Error("slot assets failed");
  const urlById = new Map((assets ?? []).map((asset) => [asset.id, asset.public_url]));

  return rows.map((row) => ({
    asset_id: row.media_asset_id,
    display_order: row.display_order,
    id: row.id,
    public_url: urlById.get(row.media_asset_id) ?? null,
  }));
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * Uploads the approved photo and places it. Returns null when the spot changed
 * since the preview (nothing written). Cleans up after itself on failure.
 */
export async function applyPhoto(input: {
  attachment: PhotoAttachment;
  bytes: Uint8Array;
  target: PhotoTarget;
  userId: string;
}): Promise<NonNullable<PhotoAttachment["applied"]> | null> {
  const { attachment, target } = input;
  const db = createAdminClient();
  const slot = await loadSlotAssignments(target);

  if (!sameIds(slot.map((row) => row.asset_id), attachment.beforeAssetIds)) {
    return null;
  }

  const assetId = randomUUID();
  const photo = await toWebPhoto(input.bytes, attachment.mime);
  const seoText = attachment.plan.altText || attachment.plan.caption;
  const storagePath = buildSeoStoragePath({
    dateKey: getBusinessDateKey(),
    extension: photo.extension,
    id: randomUUID(),
    text: seoText,
  });
  const storage = db.storage.from(marketingMediaBucket);
  const { error: uploadError } = await storage.upload(storagePath, photo.bytes, {
    cacheControl: "3600",
    contentType: photo.mime,
    upsert: false,
  });
  if (uploadError) throw new Error("upload failed");

  const cleanup = async () => {
    await db.from("media_assets").delete().eq("id", assetId);
    await storage.remove([storagePath]);
  };

  try {
    const { error: assetError } = await db.from("media_assets").insert({
      alt_text: attachment.plan.altText,
      asset_kind: "image",
      bucket: marketingMediaBucket,
      caption: attachment.plan.caption || null,
      // sha256 of the photo she approved (before WebP conversion).
      checksum: attachment.sha256,
      file_size_bytes: photo.bytes.length,
      id: assetId,
      metadata: { addedBy: "site-assistant", isFeatured: false },
      mime_type: photo.mime,
      original_filename: `${buildSeoPhotoSlug(seoText)}${photo.extension}`,
      public_url: storage.getPublicUrl(storagePath).data.publicUrl,
      source_kind: "upload",
      storage_path: storagePath,
      uploaded_by_profile_id: input.userId,
    });
    if (assetError) throw new Error("asset insert failed");

    const inserts: TablesInsert<"media_assignments">[] = [];
    if (attachment.plan.categoryId) {
      inserts.push({ assignment_type: "gallery-category", media_asset_id: assetId, target_id: attachment.plan.categoryId });
    }
    // Replacing fills the spot; adding goes first in a gallery, but only when that
    // gallery is hand-picked. An empty one already shows every photo by category.
    if (target.action === "replace" || slot.length > 0) {
      inserts.push({
        assignment_type: "page",
        display_order: target.action === "replace" ? 0 : Math.min(...slot.map((row) => row.display_order)) - 1,
        media_asset_id: assetId,
        page_key: target.pageKey,
        section_key: target.sectionKey,
        slot_key: target.slotKey,
      });
    }

    const { data: added, error: addError } = inserts.length
      ? await db.from("media_assignments").insert(inserts).select("id")
      : { data: [], error: null };
    if (addError) throw new Error("assignment insert failed");

    let removedAssignments: Array<Record<string, unknown>> = [];
    if (target.action === "replace" && slot.length > 0) {
      const { data: removed, error: removeError } = await db
        .from("media_assignments")
        .delete()
        .in("id", slot.map((row) => row.id))
        .select("*");
      if (removeError) throw new Error("assignment delete failed");
      removedAssignments = removed ?? [];
    }

    return { addedAssignmentIds: (added ?? []).map((row) => row.id), assetId, removedAssignments, storagePath };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/**
 * Puts the old photo back and removes the new one. Returns false (nothing done)
 * if the new photo has been reused anywhere since.
 */
export async function undoPhoto(applied: NonNullable<PhotoAttachment["applied"]>): Promise<boolean> {
  const db = createAdminClient();
  const [{ data: assignments, error }, { count: inquiryUses, error: inquiryError }] = await Promise.all([
    db.from("media_assignments").select("id").eq("media_asset_id", applied.assetId),
    db.from("inquiry_assets").select("id", { count: "exact", head: true }).eq("media_asset_id", applied.assetId),
  ]);
  if (error || inquiryError) throw new Error("undo check failed");

  const ours = new Set(applied.addedAssignmentIds);
  if ((inquiryUses ?? 0) > 0 || (assignments ?? []).some((row) => !ours.has(row.id))) {
    return false;
  }

  if (applied.removedAssignments.length > 0) {
    const { error: restoreError } = await db
      .from("media_assignments")
      .upsert(applied.removedAssignments as TablesInsert<"media_assignments">[], { onConflict: "id" });
    if (restoreError) throw new Error("restore failed");
  }

  // Deleting the asset also removes the assignments we added (on delete cascade).
  const { error: deleteError } = await db.from("media_assets").delete().eq("id", applied.assetId);
  if (deleteError) throw new Error("asset delete failed");
  await db.storage.from(marketingMediaBucket).remove([applied.storagePath]);
  return true;
}
