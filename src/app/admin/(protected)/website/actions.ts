"use server";

import { buildFallbackAltText, buildSeoStoragePath } from "@/lib/admin/photo-seo";
import { toWebPhoto } from "@/lib/admin/web-photo";
import { requireAdmin } from "@/lib/auth";
import { getBusinessDateKey } from "@/lib/business-time";
import {
  getSafeRedirectTarget,
  parseBoolean,
  parseInteger,
  parseNumber,
  parseOptionalString,
  parseRequiredString,
  redirectWithNotice,
  revalidateMarketingSite,
  revalidatePaths,
} from "@/lib/admin/action-helpers";
import {
  getMediaUploadFileExtension,
  validateMediaUploadFile,
} from "@/lib/admin/media-upload-validation";
import {
  importGoogleReviewsJson,
  saveGbpReviewCuratedState,
  saveGbpReviewRequestUrl,
  syncGoogleBusinessReviews,
} from "@/lib/admin/gbp-reviews";
import {
  contentSectionDefinitions,
  marketingMediaBucket,
  mediaPlacementDefinitions,
  publicSitePaths,
} from "@/lib/site/marketing";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import type { Json, TablesInsert, TablesUpdate } from "@/types/supabase.generated";

const websiteRedirectPath = "/admin/website";
const managedPublicPaths = Array.from(new Set(["/", "/gallery", "/pricing", "/faq", ...publicSitePaths]));

function getWebsiteRedirectTarget(value: FormDataEntryValue | null) {
  return getSafeRedirectTarget(value, websiteRedirectPath, websiteRedirectPath);
}

function redirectWithParams(
  redirectTarget: string,
  notice: string,
  extra: Record<string, string> = {},
): never {
  const url = new URL(redirectTarget, "http://localhost");
  url.searchParams.set("notice", notice);
  Object.entries(extra).forEach(([key, val]) => {
    if (val) {
      url.searchParams.set(key, val);
    }
  });

  redirect(`${url.pathname}${url.search}`);
}

function isRecord(value: Json | null | undefined): value is Record<string, Json> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function ensureMarketingBucket() {
  const admin = createAdminClient();
  const { data: bucket } = await admin.storage.getBucket(marketingMediaBucket);

  if (!bucket) {
    const { error } = await admin.storage.createBucket(marketingMediaBucket, {
      allowedMimeTypes: ["image/*"],
      public: true,
    });
    if (error) {
      throw error;
    }
    return;
  }

  if (!bucket.public) {
    const { error } = await admin.storage.updateBucket(marketingMediaBucket, {
      allowedMimeTypes: bucket.allowed_mime_types ?? ["image/*"],
      fileSizeLimit: bucket.file_size_limit ?? null,
      public: true,
    });
    if (error) {
      throw error;
    }
  }
}

async function writeSlotAssignment({
  mediaAssetId,
  pageSlug,
  placementKey,
  slotIndex,
}: {
  mediaAssetId: string;
  pageSlug: string;
  placementKey: string;
  slotIndex: number;
}) {
  const placement = mediaPlacementDefinitions.find((item) => item.key === placementKey);
  if (!placement) {
    throw new Error(`Unknown media placement key: ${placementKey}`);
  }

  const admin = createAdminClient();
  const isHeroSlot = placement.sectionKey === "hero";

  if (isHeroSlot) {
    const { error: deleteError } = await admin
      .from("media_assignments")
      .delete()
      .eq("assignment_type", "page")
      .eq("page_key", placement.pageKey)
      .eq("section_key", placement.sectionKey)
      .eq("slot_key", placement.slotKey);

    if (deleteError) {
      throw deleteError;
    }

    const { error: insertError } = await admin.from("media_assignments").insert({
      assignment_type: "page",
      display_order: 10,
      media_asset_id: mediaAssetId,
      page_key: placement.pageKey,
      section_key: placement.sectionKey,
      slot_key: placement.slotKey,
    });

    if (insertError) {
      throw insertError;
    }

    if (pageSlug && pageSlug !== "home") {
      const offeringDef = mediaPlacementDefinitions.find(
        (item) => item.key === `home.offering.${pageSlug}`,
      );
      if (offeringDef) {
        const { data: existingOffering } = await admin
          .from("media_assignments")
          .select("id")
          .eq("assignment_type", "page")
          .eq("page_key", offeringDef.pageKey)
          .eq("section_key", offeringDef.sectionKey)
          .eq("slot_key", offeringDef.slotKey)
          .limit(1);

        if (!existingOffering || existingOffering.length === 0) {
          await admin.from("media_assignments").insert({
            assignment_type: "page",
            display_order: 10,
            media_asset_id: mediaAssetId,
            page_key: offeringDef.pageKey,
            section_key: offeringDef.sectionKey,
            slot_key: offeringDef.slotKey,
          });
        }
      }
    }

    return;
  }

  const boundedIndex = Math.max(0, Math.min(11, slotIndex));
  const { data: existingRows, error: fetchError } = await admin
    .from("media_assignments")
    .select("id, media_asset_id, display_order")
    .eq("assignment_type", "page")
    .eq("page_key", placement.pageKey)
    .eq("section_key", placement.sectionKey)
    .eq("slot_key", placement.slotKey)
    .order("display_order", { ascending: true });

  if (fetchError) {
    throw fetchError;
  }

  const orderedIds = (existingRows ?? []).map((row) => row.media_asset_id);
  const withoutChosen = orderedIds.filter((id) => id !== mediaAssetId);
  const insertAt = Math.min(boundedIndex, withoutChosen.length);
  withoutChosen.splice(insertAt, 0, mediaAssetId);

  const { error: clearError } = await admin
    .from("media_assignments")
    .delete()
    .eq("assignment_type", "page")
    .eq("page_key", placement.pageKey)
    .eq("section_key", placement.sectionKey)
    .eq("slot_key", placement.slotKey);

  if (clearError) {
    throw clearError;
  }

  const nextRows: TablesInsert<"media_assignments">[] = withoutChosen.map((assetId, idx) => ({
    assignment_type: "page",
    display_order: (idx + 1) * 10,
    media_asset_id: assetId,
    page_key: placement.pageKey,
    section_key: placement.sectionKey,
    slot_key: placement.slotKey,
  }));

  if (nextRows.length > 0) {
    const { error: insertError } = await admin.from("media_assignments").insert(nextRows);
    if (insertError) {
      throw insertError;
    }
  }
}

export async function assignWebsiteBentoSlot(formData: FormData) {
  await requireAdmin();

  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));
  const pageSlug = parseRequiredString(formData.get("pageSlug")) || "home";
  const placementKey = parseRequiredString(formData.get("placementKey"));
  const mediaAssetId = parseRequiredString(formData.get("mediaAssetId"));
  const slotIndex = parseInteger(formData.get("slotIndex"), 0);

  if (!placementKey || !mediaAssetId) {
    redirectWithParams(redirectTarget, "slot-error", { page: pageSlug });
  }

  try {
    await writeSlotAssignment({
      mediaAssetId,
      pageSlug,
      placementKey,
      slotIndex,
    });
  } catch (error) {
    console.error("Unable to assign Bento media slot.", error);
    redirectWithParams(redirectTarget, "save-error", { page: pageSlug });
  }

  revalidatePaths([websiteRedirectPath, "/admin/media"]);
  revalidateMarketingSite(managedPublicPaths);
  redirectWithParams(redirectTarget, "slot-updated", { page: pageSlug });
}

export async function uploadAndAssignWebsiteSlot(formData: FormData) {
  const adminProfile = await requireAdmin();

  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));
  const pageSlug = parseRequiredString(formData.get("pageSlug")) || "home";
  const placementKey = parseRequiredString(formData.get("placementKey"));
  const slotIndex = parseInteger(formData.get("slotIndex"), 0);
  const categoryId = parseOptionalString(formData.get("categoryId"));
  const caption = parseOptionalString(formData.get("caption"));
  const altText = parseOptionalString(formData.get("altText"));
  const fileValue = formData.get("image");

  if (!(fileValue instanceof File) || !placementKey) {
    redirectWithParams(redirectTarget, "media-error", { page: pageSlug });
  }

  const validation = validateMediaUploadFile(fileValue);
  if (!validation.ok) {
    if (validation.code === "size") {
      redirectWithParams(redirectTarget, "media-too-large", { page: pageSlug });
    }
    if (validation.code === "extension") {
      redirectWithParams(redirectTarget, "media-extension-error", {
        fileType: getMediaUploadFileExtension(fileValue.name),
        page: pageSlug,
      });
    }
    redirectWithParams(redirectTarget, "media-error", { page: pageSlug });
  }

  const admin = createAdminClient();
  const mediaAssetId = crypto.randomUUID();
  const placementLabel = mediaPlacementDefinitions.find((item) => item.key === placementKey)?.label ?? null;
  const resolvedAltText = altText ?? buildFallbackAltText({ caption, placementLabel });
  const photo = await toWebPhoto(Buffer.from(await fileValue.arrayBuffer()), fileValue.type);
  const storagePath = buildSeoStoragePath({
    dateKey: getBusinessDateKey(),
    extension: photo.extension,
    id: mediaAssetId,
    text: altText ?? caption ?? resolvedAltText,
  });

  try {
    await ensureMarketingBucket();

    const { error: uploadError } = await admin.storage
      .from(marketingMediaBucket)
      .upload(storagePath, photo.bytes, {
        cacheControl: "3600",
        contentType: photo.mime,
        upsert: false,
      });

    if (uploadError) {
      throw uploadError;
    }

    const publicUrl = admin.storage.from(marketingMediaBucket).getPublicUrl(storagePath).data
      .publicUrl;

    const payload: TablesInsert<"media_assets"> = {
      alt_text: resolvedAltText,
      asset_kind: "image",
      bucket: marketingMediaBucket,
      caption,
      file_size_bytes: photo.bytes.length,
      id: mediaAssetId,
      metadata: { isFeatured: pageSlug === "home" },
      mime_type: photo.mime,
      original_filename: fileValue.name,
      public_url: publicUrl,
      source_kind: "upload",
      storage_path: storagePath,
      uploaded_by_profile_id: adminProfile.id,
    };

    const { error: insertError } = await admin.from("media_assets").insert(payload);
    if (insertError) {
      throw insertError;
    }

    if (categoryId) {
      await admin.from("media_assignments").insert({
        assignment_type: "gallery-category",
        display_order: 10,
        media_asset_id: mediaAssetId,
        target_id: categoryId,
      });
    }

    await writeSlotAssignment({
      mediaAssetId,
      pageSlug,
      placementKey,
      slotIndex,
    });
  } catch (error) {
    console.error("Unable to upload and assign website slot photo.", error);
    await admin.storage.from(marketingMediaBucket).remove([storagePath]);
    await admin.from("media_assets").delete().eq("id", mediaAssetId);
    redirectWithParams(redirectTarget, "media-error", { page: pageSlug });
  }

  revalidatePaths([websiteRedirectPath, "/admin/media"]);
  revalidateMarketingSite(managedPublicPaths);
  redirectWithParams(redirectTarget, "photo-uploaded", { page: pageSlug });
}

export async function saveWebsitePageCopy(formData: FormData) {
  await requireAdmin();

  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));
  const pageSlug = parseRequiredString(formData.get("pageSlug")) || "home";
  const headline = parseRequiredString(formData.get("headline"));
  const intro = parseRequiredString(formData.get("intro"));
  const availabilityNote = parseRequiredString(formData.get("availabilityNote"));
  const startingPriceNumber = parseNumber(formData.get("startingPrice"));
  const minLeadTimeDays = Math.max(0, parseInteger(formData.get("minLeadTimeDays"), 14));
  const bookingNoticeEnabled = parseBoolean(formData.get("bookingNoticeEnabled"));
  const bookingNoticeTitle =
    parseOptionalString(formData.get("bookingNoticeTitle")) ?? "Booking calendar update";
  const bookingNoticeToneRaw = parseOptionalString(formData.get("bookingNoticeTone")) ?? "limited";
  const bookingNoticeTone =
    bookingNoticeToneRaw === "info" ||
    bookingNoticeToneRaw === "limited" ||
    bookingNoticeToneRaw === "closed"
      ? bookingNoticeToneRaw
      : "limited";

  if (headline.length < 4 || intro.length < 8) {
    redirectWithParams(redirectTarget, "copy-error", { page: pageSlug });
  }

  const admin = createAdminClient();

  try {
    if (pageSlug === "home") {
      const heroDefinition = contentSectionDefinitions.find((item) => item.key === "home.hero");
      if (!heroDefinition) {
        throw new Error("Missing home.hero definition.");
      }

      const { data: existingHeroBlock } = await admin
        .from("content_blocks")
        .select("*")
        .eq("page_key", heroDefinition.pageKey)
        .eq("section_key", heroDefinition.sectionKey)
        .eq("block_key", heroDefinition.blockKey)
        .maybeSingle();

      const contentPayload: TablesInsert<"content_blocks"> = {
        block_key: heroDefinition.blockKey,
        block_type: heroDefinition.blockType,
        body: intro,
        display_order: existingHeroBlock?.display_order ?? 0,
        eyebrow: existingHeroBlock?.eyebrow ?? heroDefinition.fallback.eyebrow,
        heading: headline,
        is_active: existingHeroBlock?.is_active ?? true,
        items_json: existingHeroBlock?.items_json ?? heroDefinition.fallback.items,
        label: heroDefinition.title,
        page_key: heroDefinition.pageKey,
        section_key: heroDefinition.sectionKey,
        settings_json: existingHeroBlock?.settings_json ?? heroDefinition.fallback.settings,
      };

      const { error: heroError } = await admin
        .from("content_blocks")
        .upsert(contentPayload, { onConflict: "page_key,section_key,block_key" });

      if (heroError) {
        throw heroError;
      }

      const noticePayload: TablesInsert<"site_settings"> = {
        category_key: "booking",
        description: "Sitewide lead-time and availability banner managed from Website Studio.",
        is_public: false,
        label: "Booking notice",
        setting_key: "booking.notice",
        value_json: {
          enabled: bookingNoticeEnabled,
          message: availabilityNote,
          title: bookingNoticeTitle,
          tone: bookingNoticeTone,
        },
      };

      const { error: noticeError } = await admin
        .from("site_settings")
        .upsert(noticePayload, { onConflict: "setting_key" });

      if (noticeError) {
        throw noticeError;
      }

      if (startingPriceNumber !== null && startingPriceNumber > 0) {
        const { data: customCakeProduct } = await admin
          .from("products")
          .select("id")
          .eq("slug", "custom-cakes")
          .maybeSingle();

        if (customCakeProduct?.id) {
          await updateProductBasePriceAndRule(admin, customCakeProduct.id, startingPriceNumber);
        }
      }
    } else {
      const productId = parseOptionalString(formData.get("productId"));
      const formattedStartingLabel =
        startingPriceNumber !== null && startingPriceNumber > 0
          ? `$${Math.round(startingPriceNumber)}+`
          : parseOptionalString(formData.get("startingPriceLabel")) ?? undefined;

      if (productId) {
        const productUpdate: TablesUpdate<"products"> = {
          min_lead_time_days: minLeadTimeDays,
          short_description: intro,
        };
        const { error: prodError } = await admin
          .from("products")
          .update(productUpdate)
          .eq("id", productId);

        if (prodError) {
          throw prodError;
        }

        if (startingPriceNumber !== null && startingPriceNumber > 0) {
          await updateProductBasePriceAndRule(admin, productId, startingPriceNumber);
        }
      }

      const { data: existingCopyRow } = await admin
        .from("site_settings")
        .select("value_json")
        .eq("setting_key", "website.page-copy")
        .maybeSingle();

      const existingRoot = isRecord(existingCopyRow?.value_json)
        ? existingCopyRow!.value_json
        : {};
      const existingPages = isRecord(existingRoot.pages) ? existingRoot.pages : {};

      const nextPages: Record<string, Json> = {
        ...existingPages,
        [pageSlug]: {
          availabilityNote,
          headline,
          intro,
          leadTime: `${minLeadTimeDays} days minimum notice`,
          ...(formattedStartingLabel ? { startingPriceLabel: formattedStartingLabel } : {}),
        },
      };

      const { error: copyError } = await admin.from("site_settings").upsert(
        {
          category_key: "marketing",
          description: "Per-page showcase copy, availability notice, and starting price overrides.",
          is_public: true,
          label: "Website showcase page copy",
          setting_key: "website.page-copy",
          value_json: { pages: nextPages },
        },
        { onConflict: "setting_key" },
      );

      if (copyError) {
        throw copyError;
      }
    }
  } catch (error) {
    console.error("Unable to save website showcase copy.", error);
    redirectWithParams(redirectTarget, "save-error", { page: pageSlug });
  }

  revalidatePaths([
    websiteRedirectPath,
    "/admin/products",
    "/admin/pricing",
    "/admin/content",
    "/admin/settings",
  ]);
  revalidateMarketingSite(managedPublicPaths);
  redirectWithParams(redirectTarget, "copy-saved", { page: pageSlug });
}

async function updateProductBasePriceAndRule(
  admin: ReturnType<typeof createAdminClient>,
  productId: string,
  startingAmount: number,
) {
  const { data: priceRows } = await admin
    .from("product_prices")
    .select("id, maximum_amount, minimum_amount")
    .eq("product_id", productId)
    .eq("price_kind", "base")
    .eq("is_active", true)
    .order("effective_from", { ascending: false })
    .limit(1);

  const existingBase = priceRows?.[0];
  if (existingBase) {
    const nextMax =
      existingBase.maximum_amount !== null && existingBase.maximum_amount >= startingAmount
        ? existingBase.maximum_amount
        : startingAmount;
    const { error } = await admin
      .from("product_prices")
      .update({
        maximum_amount: nextMax,
        minimum_amount: startingAmount,
      })
      .eq("id", existingBase.id);

    if (error) {
      throw error;
    }
  } else {
    const { error } = await admin.from("product_prices").insert({
      is_active: true,
      label: "Base range",
      maximum_amount: startingAmount,
      minimum_amount: startingAmount,
      price_kind: "base",
      product_id: productId,
    });
    if (error) {
      throw error;
    }
  }

  const { data: baseRules } = await admin
    .from("pricing_rules")
    .select("id, adjustment_max")
    .eq("product_id", productId)
    .eq("rule_type", "base")
    .eq("is_active", true)
    .limit(1);

  if (baseRules && baseRules.length > 0) {
    const rule = baseRules[0]!;
    const nextRuleMax =
      rule.adjustment_max !== null && rule.adjustment_max >= startingAmount
        ? rule.adjustment_max
        : startingAmount;
    await admin
      .from("pricing_rules")
      .update({
        adjustment_max: nextRuleMax,
        adjustment_min: startingAmount,
      })
      .eq("id", rule.id);
  }
}

export async function syncGbpReviewsAction(formData: FormData) {
  await requireAdmin();
  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));

  try {
    await syncGoogleBusinessReviews();
  } catch (error) {
    console.error("Unable to sync Google Business Profile reviews.", error);
    redirectWithParams(redirectTarget, "gbp-sync-error", { view: "reviews" });
  }

  revalidatePaths(["/admin", websiteRedirectPath, "/admin/studio", "/admin/testimonials"]);
  revalidateMarketingSite(["/"]);
  redirectWithParams(redirectTarget, "gbp-synced", { view: "reviews" });
}

export async function importGbpReviewsAction(formData: FormData) {
  await requireAdmin();
  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));
  const rawJson = parseRequiredString(formData.get("rawJson"));

  if (!rawJson) {
    redirectWithParams(redirectTarget, "gbp-import-error", { view: "reviews" });
  }

  try {
    await importGoogleReviewsJson(rawJson);
  } catch (error) {
    console.error("Unable to import Google Business Profile JSON.", error);
    redirectWithParams(redirectTarget, "gbp-import-error", { view: "reviews" });
  }

  revalidatePaths(["/admin", websiteRedirectPath, "/admin/studio", "/admin/testimonials"]);
  revalidateMarketingSite(["/"]);
  redirectWithParams(redirectTarget, "gbp-imported", { view: "reviews" });
}

export async function curateGbpReviewAction(formData: FormData) {
  await requireAdmin();
  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));
  const reviewId = parseRequiredString(formData.get("reviewId"));
  const carouselExcerpt = parseRequiredString(formData.get("carouselExcerpt"));
  const customerIdRaw = parseOptionalString(formData.get("customerId"));
  const customerNameRaw = parseOptionalString(formData.get("customerName"));
  const intent = parseOptionalString(formData.get("intent")) ?? "save";

  if (!reviewId || carouselExcerpt.length < 8) {
    redirectWithParams(redirectTarget, "review-error", { view: "reviews" });
  }

  const publishAction =
    intent === "publish" ? "publish" : intent === "unpublish" ? "unpublish" : "save";

  try {
    await saveGbpReviewCuratedState({
      carouselExcerpt,
      customerId: customerIdRaw,
      customerName: customerNameRaw,
      publishAction,
      reviewId,
    });
  } catch (error) {
    console.error("Unable to update curated Google review.", error);
    redirectWithParams(redirectTarget, "save-error", { view: "reviews" });
  }

  revalidatePaths(["/admin", websiteRedirectPath, "/admin/studio", "/admin/testimonials", "/"]);
  redirectWithParams(
    redirectTarget,
    publishAction === "publish"
      ? "review-published"
      : publishAction === "unpublish"
        ? "review-unpublished"
        : "review-saved",
    { view: "reviews" },
  );
}

export async function saveReviewRequestLinkAction(formData: FormData) {
  await requireAdmin();
  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));
  const reviewRequestUrl = parseOptionalString(formData.get("reviewRequestUrl"));

  try {
    await saveGbpReviewRequestUrl(reviewRequestUrl);
  } catch (error) {
    console.error("Unable to save Google review request URL.", error);
    redirectWithParams(redirectTarget, "save-error", { view: "reviews" });
  }

  revalidatePaths([websiteRedirectPath, "/admin/studio"]);
  redirectWithParams(redirectTarget, "review-link-saved", { view: "reviews" });
}

export async function saveWebsiteTestimonialAction(formData: FormData) {
  await requireAdmin();
  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));
  const testimonialId = parseOptionalString(formData.get("testimonialId"));
  const attributionName = parseRequiredString(formData.get("attributionName"));
  const attributionRole = parseOptionalString(formData.get("attributionRole"));
  const quote = parseRequiredString(formData.get("quote"));
  const customerId = parseOptionalString(formData.get("customerId"));
  const intent = parseOptionalString(formData.get("intent"));
  const currentPublished = parseBoolean(formData.get("isPublished"));

  const isPublished =
    intent === "publish"
      ? true
      : intent === "unpublish"
        ? false
        : currentPublished;

  if (attributionName.length < 2 || quote.length < 10) {
    redirectWithParams(redirectTarget, "review-error", { view: "reviews" });
  }

  const supabase = createAdminClient();

  if (testimonialId) {
    const { error } = await supabase
      .from("testimonials")
      .update({
        attribution_name: attributionName,
        attribution_role: attributionRole,
        customer_id: customerId,
        is_published: isPublished,
        quote,
      })
      .eq("id", testimonialId);

    if (error) {
      console.error("Unable to update testimonial.", error);
      redirectWithParams(redirectTarget, "save-error", { view: "reviews" });
    }
  } else {
    const { error } = await supabase.from("testimonials").insert({
      attribution_name: attributionName,
      attribution_role: attributionRole ?? "Sweet Fork Client",
      customer_id: customerId,
      display_order: 10,
      is_featured: true,
      is_published: true,
      quote,
      source_label: "Studio Curated",
    });

    if (error) {
      console.error("Unable to create testimonial.", error);
      redirectWithParams(redirectTarget, "save-error", { view: "reviews" });
    }
  }

  revalidatePaths([websiteRedirectPath, "/admin/studio", "/admin/testimonials", "/"]);
  redirectWithParams(redirectTarget, "review-saved", { view: "reviews" });
}

export async function saveWebsiteFaqAction(formData: FormData) {
  await requireAdmin();
  const redirectTarget = getWebsiteRedirectTarget(formData.get("redirectTo"));
  const faqId = parseOptionalString(formData.get("faqId"));
  const question = parseRequiredString(formData.get("question"));
  const answer = parseRequiredString(formData.get("answer"));
  const categoryKey = parseRequiredString(formData.get("categoryKey")) || "ordering";
  const displayOrder = parseInteger(formData.get("displayOrder"), 10);
  const isPublished = parseBoolean(formData.get("isPublished"));

  if (question.length < 4 || answer.length < 8) {
    redirectWithParams(redirectTarget, "faq-error", { view: "faqs" });
  }

  const supabase = createAdminClient();

  if (faqId) {
    const { error } = await supabase
      .from("faq_items")
      .update({
        answer,
        category_key: categoryKey,
        display_order: displayOrder,
        is_published: isPublished,
        question,
      })
      .eq("id", faqId);

    if (error) {
      console.error("Unable to update FAQ item.", error);
      redirectWithParams(redirectTarget, "save-error", { view: "faqs" });
    }
  } else {
    const { error } = await supabase.from("faq_items").insert({
      answer,
      category_key: categoryKey,
      display_order: displayOrder,
      is_published: true,
      question,
    });

    if (error) {
      console.error("Unable to create FAQ item.", error);
      redirectWithParams(redirectTarget, "save-error", { view: "faqs" });
    }
  }

  revalidatePaths([websiteRedirectPath, "/admin/faqs", "/faq"]);
  redirectWithNotice(`${websiteRedirectPath}?view=faqs`, "faq-saved");
}
