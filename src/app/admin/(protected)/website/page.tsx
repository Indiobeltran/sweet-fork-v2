import { ChangeMySiteLink } from "@/components/admin/assistant/change-my-site-link";
import {
  StudioWebsiteWorkspace,
  type BentoFrameSlot,
  type WebsiteShowcasePageModel,
  type WebsiteViewKey,
} from "@/components/admin/studio-website-workspace";
import { getSyncedGbpReviewsData } from "@/lib/admin/gbp-reviews";
import {
  getFaqAdminData,
  getMediaLibraryData,
  getPricingAdminData,
  getProductAdminData,
  getTestimonialAdminData,
} from "@/lib/admin/site-management";
import { requireAdmin } from "@/lib/auth";
import { productPageContent } from "@/lib/content/site-content";
import { defaultPricingBaseline } from "@/lib/pricing";
import {
  getHomePageData,
  getManagedContentSections,
  getPublicProductPageData,
} from "@/lib/site/marketing";
import { getNormalizedProductCategoryName, getProductGalleryCategoryNames } from "@/lib/site/product-media";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatCurrency } from "@/lib/utils";
import type { Json } from "@/types/supabase.generated";

export const metadata = {
  title: "Website Studio",
};

const PRODUCT_SHOWCASE_SLUGS = [
  "custom-cakes",
  "wedding-cakes",
  "cupcakes",
  "sugar-cookies",
  "macarons",
  "diy-kits",
] as const;

function getFirstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }
  return value ?? "";
}

function isRecord(value: Json | null | undefined): value is Record<string, Json> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export default async function AdminWebsiteStudioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin();
  const params = await searchParams;

  const rawView = getFirstParam(params.view);
  const initialView: WebsiteViewKey =
    rawView === "reviews" || rawView === "faqs" ? rawView : "showcase";
  const initialPageSlug = getFirstParam(params.page) || "home";
  const notice = getFirstParam(params.notice) || null;

  const admin = createAdminClient();

  const [
    mediaData,
    contentSections,
    homeData,
    products,
    pricingProducts,
    gbpData,
    testimonials,
    faqs,
    productPageModels,
    { data: bookingSettingRow },
    { data: customerRows },
  ] = await Promise.all([
    getMediaLibraryData(),
    getManagedContentSections(),
    getHomePageData(),
    getProductAdminData(),
    getPricingAdminData(),
    getSyncedGbpReviewsData(),
    getTestimonialAdminData(),
    getFaqAdminData(),
    Promise.all(PRODUCT_SHOWCASE_SLUGS.map((slug) => getPublicProductPageData(slug))),
    admin
      .from("site_settings")
      .select("value_json")
      .eq("setting_key", "booking.notice")
      .maybeSingle(),
    admin
      .from("customers")
      .select("id, full_name, email")
      .order("full_name", { ascending: true }),
  ]);

  const assetPreviewById = new Map(
    mediaData.websiteAssets.map((asset) => [asset.id, asset.previewUrl]),
  );

  const explicitByPlacement = new Map<string, typeof mediaData.websiteAssets>();
  for (const asset of mediaData.websiteAssets) {
    for (const pageAssignment of asset.pageAssignments) {
      const list = explicitByPlacement.get(pageAssignment.placementKey) ?? [];
      list.push(asset);
      explicitByPlacement.set(pageAssignment.placementKey, list);
    }
  }
  explicitByPlacement.forEach((list, key) => {
    list.sort((a, b) => {
      const orderA = a.pageAssignments.find((pa) => pa.placementKey === key)?.displayOrder ?? 999;
      const orderB = b.pageAssignments.find((pa) => pa.placementKey === key)?.displayOrder ?? 999;
      return orderA - orderB;
    });
  });

  // Build Home Page Model
  const homeHeroSection = contentSections.find((s) => s.definition.key === "home.hero");
  const bookingRecord = isRecord(bookingSettingRow?.value_json)
    ? bookingSettingRow!.value_json
    : null;
  const bookingEnabled =
    bookingRecord && typeof bookingRecord.enabled === "boolean" ? bookingRecord.enabled : false;
  const bookingMessage =
    bookingRecord && typeof bookingRecord.message === "string" && bookingRecord.message.trim()
      ? bookingRecord.message.trim()
      : "Most custom orders need at least 2 weeks notice. Wedding cakes usually need 4 to 6 weeks.";
  const bookingTitle =
    bookingRecord && typeof bookingRecord.title === "string" && bookingRecord.title.trim()
      ? bookingRecord.title.trim()
      : "Booking calendar update";
  const bookingToneRaw =
    bookingRecord && typeof bookingRecord.tone === "string" ? bookingRecord.tone : "limited";
  const bookingTone =
    bookingToneRaw === "info" || bookingToneRaw === "limited" || bookingToneRaw === "closed"
      ? bookingToneRaw
      : "limited";

  const customCakePricing = pricingProducts.find((p) => p.productType === "custom-cake");
  const customCakeBaseMin =
    customCakePricing?.prices.find((p) => p.kind === "base")?.minimumAmount ??
    defaultPricingBaseline["custom-cake"].base[0];

  const explicitHomeHero = explicitByPlacement.get("home.hero")?.[0] ?? null;
  const explicitHomeGallery = explicitByPlacement.get("home.gallery") ?? [];

  const homeHeroFrame: BentoFrameSlot = {
    alt: explicitHomeHero?.altText || homeData.heroImage?.alt || "Homepage hero cake",
    assetId: explicitHomeHero?.id ?? homeData.heroImage?.id ?? null,
    imageUrl: explicitHomeHero?.previewUrl ?? homeData.heroImage?.imageUrl ?? null,
    isExplicit: Boolean(explicitHomeHero),
    label: "Hero Frame",
    placementKey: "home.hero",
    slotIndex: 0,
    title: explicitHomeHero?.caption || homeData.heroImage?.title || "Homepage Hero",
  };

  const homeShowcaseFrames: BentoFrameSlot[] = Array.from({ length: 4 }, (_, index) => {
    const explicitAsset = explicitHomeGallery[index] ?? null;
    const liveItem = homeData.galleryItems[index] ?? null;
    return {
      alt: explicitAsset?.altText || liveItem?.alt || `Homepage showcase ${index + 1}`,
      assetId: explicitAsset?.id ?? liveItem?.id ?? null,
      imageUrl:
        explicitAsset?.previewUrl ??
        (liveItem?.id ? assetPreviewById.get(liveItem.id) : null) ??
        liveItem?.imageUrl ??
        null,
      isExplicit: Boolean(explicitAsset),
      label: `Showcase Frame ${index + 1}`,
      placementKey: "home.gallery",
      slotIndex: index,
      title: explicitAsset?.caption || liveItem?.title || `Showcase ${index + 1}`,
    };
  });

  const homePageModel: WebsiteShowcasePageModel = {
    availabilityNote: bookingMessage,
    bookingNoticeEnabled: bookingEnabled,
    bookingNoticeTitle: bookingTitle,
    bookingNoticeTone: bookingTone,
    categoryId: null,
    headline: homeHeroSection?.value.heading ?? homeData.hero.heading,
    heroFrame: homeHeroFrame,
    intro: homeHeroSection?.value.body ?? homeData.hero.body,
    label: "Home",
    livePath: "/",
    minLeadTimeDays: 14,
    productId: null,
    showcaseFrames: homeShowcaseFrames,
    slug: "home",
    startingPrice: customCakeBaseMin,
    startingPriceLabel: `${formatCurrency(customCakeBaseMin)}+`,
  };

  // Build Product Page Models
  const productPages: WebsiteShowcasePageModel[] = PRODUCT_SHOWCASE_SLUGS.map((slug, idx) => {
    const staticFallback = productPageContent[slug]!;
    const resolvedPublicPage = productPageModels[idx];
    const productRow = products.find((p) => p.slug === slug) ?? null;
    const pricingRow = productRow
      ? pricingProducts.find((p) => p.id === productRow.id) ?? null
      : null;
    const baseMin =
      pricingRow?.prices.find((p) => p.kind === "base")?.minimumAmount ??
      (productRow ? defaultPricingBaseline[productRow.product_type].base[0] : 80);

    const targetCategoryNames = getProductGalleryCategoryNames(slug).map(
      getNormalizedProductCategoryName,
    );
    const matchingCategory =
      mediaData.categories.find((cat) =>
        targetCategoryNames.includes(getNormalizedProductCategoryName(cat.name)),
      ) ?? null;

    const heroPlacementKey = `product.hero.${slug}`;
    const galleryPlacementKey = `product.gallery.${slug}`;
    const explicitHero = explicitByPlacement.get(heroPlacementKey)?.[0] ?? null;
    const explicitShowcase = explicitByPlacement.get(galleryPlacementKey) ?? [];

    const liveHero = resolvedPublicPage?.content.heroImage;
    const liveShowcase = resolvedPublicPage?.showcaseItems ?? [];

    const heroFrame: BentoFrameSlot = {
      alt: explicitHero?.altText || liveHero?.alt || staticFallback.heroImage.alt,
      assetId: explicitHero?.id ?? liveHero?.id ?? null,
      imageUrl:
        explicitHero?.previewUrl ??
        (liveHero?.id ? assetPreviewById.get(liveHero.id) : null) ??
        liveHero?.src ??
        null,
      isExplicit: Boolean(explicitHero),
      label: "Hero Frame",
      placementKey: heroPlacementKey,
      slotIndex: 0,
      title:
        explicitHero?.caption ||
        resolvedPublicPage?.content.shortTitle ||
        staticFallback.shortTitle,
    };

    const showcaseFrames: BentoFrameSlot[] = Array.from({ length: 4 }, (_, slotIndex) => {
      const explicitAsset = explicitShowcase[slotIndex] ?? null;
      const backfilled = liveShowcase[slotIndex] ?? null;

      return {
        alt:
          explicitAsset?.altText ||
          backfilled?.alt ||
          `${staticFallback.shortTitle} example ${slotIndex + 1}`,
        assetId: explicitAsset?.id ?? backfilled?.id ?? null,
        imageUrl:
          explicitAsset?.previewUrl ??
          (backfilled?.id ? assetPreviewById.get(backfilled.id) : null) ??
          backfilled?.imageUrl ??
          null,
        isExplicit: Boolean(explicitAsset),
        label: `Showcase Frame ${slotIndex + 1}`,
        placementKey: galleryPlacementKey,
        slotIndex,
        title:
          explicitAsset?.caption ||
          backfilled?.title ||
          `${staticFallback.shortTitle} ${slotIndex + 1}`,
      };
    });

    return {
      availabilityNote:
        resolvedPublicPage?.content.availabilityNote ?? staticFallback.availabilityNote,
      categoryId: matchingCategory?.id ?? null,
      headline: resolvedPublicPage?.content.title ?? staticFallback.title,
      heroFrame,
      intro:
        resolvedPublicPage?.content.intro ??
        productRow?.short_description ??
        staticFallback.intro,
      label: productRow?.name ?? staticFallback.shortTitle,
      livePath: `/${slug}`,
      minLeadTimeDays: productRow?.min_lead_time_days ?? 14,
      productId: productRow?.id ?? null,
      showcaseFrames,
      slug,
      startingPrice: baseMin,
      startingPriceLabel:
        resolvedPublicPage?.content.startingPriceLabel ?? `${formatCurrency(baseMin)}+`,
    };
  });

  const customersList = ((customerRows ?? []) as Array<{
    email: string | null;
    full_name: string;
    id: string;
  }>).map((row) => ({
    email: row.email,
    fullName: row.full_name,
    id: row.id,
  }));

  const customerNameById = new Map(customersList.map((c) => [c.id, c.fullName]));

  return (
    <>
      <ChangeMySiteLink />
      <StudioWebsiteWorkspace
      categories={mediaData.categories.map((cat) => ({
        id: cat.id,
        name: cat.name,
        slug: cat.slug,
      }))}
      customers={customersList}
      faqs={faqs.map((faq) => ({
        answer: faq.answer,
        categoryKey: faq.category_key,
        displayOrder: faq.display_order,
        id: faq.id,
        isPublished: faq.is_published,
        question: faq.question,
      }))}
      gbpConfigured={gbpData.configured}
      gbpLastSyncedAt={gbpData.lastSyncedAt}
      gbpReviewRequestUrl={gbpData.reviewRequestUrl ?? ""}
      gbpReviews={gbpData.reviews}
      initialPageSlug={initialPageSlug}
      initialView={initialView}
      notice={notice}
      pages={[homePageModel, ...productPages]}
      testimonials={testimonials.map((t) => ({
        attributionName: t.attribution_name,
        attributionRole: t.attribution_role,
        customerId: t.customer_id,
        customerName: t.customer_id ? customerNameById.get(t.customer_id) ?? null : null,
        id: t.id,
        isFeatured: t.is_featured,
        isPublished: t.is_published,
        quote: t.quote,
        sourceLabel: t.source_label,
      }))}
      websiteAssets={mediaData.websiteAssets}
    />
    </>
  );
}
