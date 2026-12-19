import "server-only";

import { cache } from "react";

import { applyPublicAllergenPolicy } from "@/lib/content/allergen-policy";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPublicDataClient } from "@/lib/supabase/public";
import { defaultPricingBaseline } from "@/lib/pricing";
import { resolveGalleryPlaceholderImageUrl } from "@/lib/site/placeholder-images";
import { getGalleryAltText, prettifyFileName } from "@/lib/site/gallery-text";
import {
  getNormalizedProductCategoryName,
  getProductGalleryCategoryNames,
  getSafeObjectPosition,
} from "@/lib/site/product-media";
import { formatCurrency } from "@/lib/utils";
import { isSupabaseBrowserConfigured, isSupabaseConfigured } from "@/lib/env";
import {
  footerNavigation,
  faqItems as staticFaqItems,
  galleryItems as staticGalleryItems,
  homeExperiencePillars,
  localServiceAreaCopy,
  pricingHighlights as staticPricingHighlights,
  pricingMatrix as staticPricingMatrix,
  primaryNavigation,
  processSteps as staticProcessSteps,
  productPageContent,
  secondaryNavigation,
  siteConfig,
  testimonials as staticTestimonials,
  websiteContentSections,
} from "@/lib/content/site-content";
import type { ProductPageContent, ProductType, GalleryItem } from "@/types/domain";
import type { Enums, Json, Tables } from "@/types/supabase.generated";

type SiteSettingKey =
  | "brand.identity"
  | "contact.primary"
  | "social.instagram"
  | "social.google"
  | "seo.defaults";

type ContentSectionKey =
  | "home.hero"
  | "weddings.highlight"
  | "home.process"
  | "home.offerings"
  | "home.gallery"
  | "home.testimonials"
  | "home.final-cta"
  | "how-to-order.page"
  | "about.story";

type SiteSettingFieldDefinition = {
  key: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  type: "email" | "text" | "textarea" | "url";
};

export type SiteSettingDefinition = {
  key: SiteSettingKey;
  categoryKey: string;
  description: string;
  fields: SiteSettingFieldDefinition[];
  label: string;
  public: boolean;
  fallback: Record<string, string>;
};

type ContentItemDefinition = Record<string, string>;

export type ContentSectionDefinition = {
  key: ContentSectionKey;
  title: string;
  description: string;
  pageKey: string;
  sectionKey: string;
  blockKey: string;
  blockType: Enums<"content_block_type">;
  fallback: {
    body: string;
    eyebrow: string;
    heading: string;
    items: ContentItemDefinition[];
    settings: Record<string, string>;
  };
};

export type MediaPlacementDefinition = {
  description: string;
  key: string;
  label: string;
  pageKey: string;
  sectionKey: string;
  slotKey: string;
};

type SiteSettingRow = Tables<"site_settings">;
type ContentBlockRow = Tables<"content_blocks">;
type MediaAssetRow = Tables<"media_assets">;
type MediaAssignmentRow = Tables<"media_assignments">;
type GalleryCategoryRow = Tables<"gallery_categories">;
type SupabaseDataClient = ReturnType<typeof createPublicDataClient>;
type ProductRow = Pick<
  Tables<"products">,
  | "display_order"
  | "id"
  | "is_active"
  | "long_description"
  | "name"
  | "product_type"
  | "requires_consultation"
  | "short_description"
  | "slug"
>;
type ProductPriceRow = Pick<
  Tables<"product_prices">,
  | "effective_from"
  | "effective_to"
  | "id"
  | "is_active"
  | "label"
  | "maximum_amount"
  | "minimum_amount"
  | "notes"
  | "price_kind"
  | "product_id"
  | "unit_label"
>;

export type ManagedSiteSetting = {
  definition: SiteSettingDefinition;
  rowId: string | null;
  value: Record<string, string>;
};

export type ManagedContentSection = {
  definition: ContentSectionDefinition;
  displayOrder: number;
  isActive: boolean;
  rowId: string | null;
  value: {
    body: string;
    eyebrow: string;
    heading: string;
    items: ContentItemDefinition[];
    settings: Record<string, string>;
  };
};

export type SiteShellData = {
  description: string;
  email: string;
  instagramHandle: string;
  instagramUrl: string;
  googleRating: string;
  googleReviewCount: string;
  googleReviewsUrl: string;
  location: string;
  name: string;
  phone: string;
  tagline: string;
};

export type HomePageData = {
  galleryItems: GalleryItem[];
  heroImage: GalleryItem | null;
  hero: ManagedContentSection["value"];
  offerings: Array<{
    eyebrow: string;
    image: GalleryItem | null;
    intro: string;
    name: string;
    shortTitle: string;
    slug: string;
  }>;
  process: ManagedContentSection["value"];
  testimonials: Array<{
    context: string;
    name: string;
    quote: string;
  }>;
  weddingHighlight: ManagedContentSection["value"];
  offeringsIntro: ManagedContentSection["value"];
  galleryIntro: ManagedContentSection["value"];
  testimonialsIntro: ManagedContentSection["value"];
  finalCta: ManagedContentSection["value"];
};

export type AboutPageData = ManagedContentSection["value"];

export type PublicFaqItem = {
  answer: string;
  question: string;
};

export type PricingMatrixItem = {
  slug?: string;
  leadTime: string;
  product: string;
  rule: string;
  startingAt: string;
};

export type PricingHighlightItem = {
  label: string;
  note: string;
  value: string;
};

export type PublicSiteLink = {
  href: string;
  label: string;
};

export type PublicBookingNotice = {
  message: string;
  title: string;
  tone: "closed" | "info" | "limited";
};

export type PublicSeoData = {
  defaultDescription: string;
  siteName: string;
  titleSuffix: string;
};

export type PublicSiteChromeData = {
  bookingNotice: PublicBookingNotice | null;
  footerLegalLinks: PublicSiteLink[];
  primaryNavigation: PublicSiteLink[];
  secondaryNavigation: PublicSiteLink[];
  site: SiteShellData;
};

export const marketingMediaBucket = "marketing";

export const mediaPlacementDefinitions: MediaPlacementDefinition[] = [
  {
    description: "Single hero image displayed at the top of the homepage.",
    key: "home.hero",
    label: "Homepage Hero",
    pageKey: "home",
    sectionKey: "hero",
    slotKey: "hero",
  },
  {
    description: "Featured preview images shown in the homepage gallery teaser section.",
    key: "home.gallery",
    label: "Homepage Gallery Teaser",
    pageKey: "home",
    sectionKey: "gallery",
    slotKey: "gallery",
  },
  {
    description: "Image shown on the Custom Cakes card in Signature Offerings.",
    key: "home.offering.custom-cakes",
    label: "Signature Offering - Custom Cakes",
    pageKey: "home",
    sectionKey: "offerings",
    slotKey: "custom-cakes",
  },
  {
    description: "Image shown on the Wedding Cakes card in Signature Offerings.",
    key: "home.offering.wedding-cakes",
    label: "Signature Offering - Wedding Cakes",
    pageKey: "home",
    sectionKey: "offerings",
    slotKey: "wedding-cakes",
  },
  {
    description: "Image shown on the Cupcakes card in Signature Offerings.",
    key: "home.offering.cupcakes",
    label: "Signature Offering - Cupcakes",
    pageKey: "home",
    sectionKey: "offerings",
    slotKey: "cupcakes",
  },
  {
    description: "Image shown on the Sugar Cookies card in Signature Offerings.",
    key: "home.offering.sugar-cookies",
    label: "Signature Offering - Sugar Cookies",
    pageKey: "home",
    sectionKey: "offerings",
    slotKey: "sugar-cookies",
  },
  {
    description: "Image shown on the Macarons card in Signature Offerings.",
    key: "home.offering.macarons",
    label: "Signature Offering - Macarons",
    pageKey: "home",
    sectionKey: "offerings",
    slotKey: "macarons",
  },
  {
    description: "Image shown on the DIY Kits card in Signature Offerings.",
    key: "home.offering.diy-kits",
    label: "Signature Offering - DIY Kits",
    pageKey: "home",
    sectionKey: "offerings",
    slotKey: "diy-kits",
  },
  {
    description: "Hero image shown at the top of the Custom Cakes product page.",
    key: "product.hero.custom-cakes",
    label: "Product Page Hero - Custom Cakes",
    pageKey: "product",
    sectionKey: "hero",
    slotKey: "custom-cakes",
  },
  {
    description: "Hero image shown at the top of the Wedding Cakes product page.",
    key: "product.hero.wedding-cakes",
    label: "Product Page Hero - Wedding Cakes",
    pageKey: "product",
    sectionKey: "hero",
    slotKey: "wedding-cakes",
  },
  {
    description: "Hero image shown at the top of the Cupcakes product page.",
    key: "product.hero.cupcakes",
    label: "Product Page Hero - Cupcakes",
    pageKey: "product",
    sectionKey: "hero",
    slotKey: "cupcakes",
  },
  {
    description: "Hero image shown at the top of the Sugar Cookies product page.",
    key: "product.hero.sugar-cookies",
    label: "Product Page Hero - Sugar Cookies",
    pageKey: "product",
    sectionKey: "hero",
    slotKey: "sugar-cookies",
  },
  {
    description: "Hero image shown at the top of the Macarons product page.",
    key: "product.hero.macarons",
    label: "Product Page Hero - Macarons",
    pageKey: "product",
    sectionKey: "hero",
    slotKey: "macarons",
  },
  {
    description: "Hero image shown at the top of the DIY Kits product page.",
    key: "product.hero.diy-kits",
    label: "Product Page Hero - DIY Kits",
    pageKey: "product",
    sectionKey: "hero",
    slotKey: "diy-kits",
  },
  {
    description: "Supporting example photos shown on the Custom Cakes product page.",
    key: "product.gallery.custom-cakes",
    label: "Product Page Examples - Custom Cakes",
    pageKey: "product",
    sectionKey: "gallery",
    slotKey: "custom-cakes",
  },
  {
    description: "Supporting example photos shown on the Wedding Cakes product page.",
    key: "product.gallery.wedding-cakes",
    label: "Product Page Examples - Wedding Cakes",
    pageKey: "product",
    sectionKey: "gallery",
    slotKey: "wedding-cakes",
  },
  {
    description: "Supporting example photos shown on the Cupcakes product page.",
    key: "product.gallery.cupcakes",
    label: "Product Page Examples - Cupcakes",
    pageKey: "product",
    sectionKey: "gallery",
    slotKey: "cupcakes",
  },
  {
    description: "Supporting example photos shown on the Sugar Cookies product page.",
    key: "product.gallery.sugar-cookies",
    label: "Product Page Examples - Sugar Cookies",
    pageKey: "product",
    sectionKey: "gallery",
    slotKey: "sugar-cookies",
  },
  {
    description: "Supporting example photos shown on the Macarons product page.",
    key: "product.gallery.macarons",
    label: "Product Page Examples - Macarons",
    pageKey: "product",
    sectionKey: "gallery",
    slotKey: "macarons",
  },
  {
    description: "Supporting example photos shown on the DIY Kits product page.",
    key: "product.gallery.diy-kits",
    label: "Product Page Examples - DIY Kits",
    pageKey: "product",
    sectionKey: "gallery",
    slotKey: "diy-kits",
  },
  {
    description: "Primary portfolio photos shown on the dedicated Gallery page.",
    key: "gallery.grid",
    label: "Gallery page grid",
    pageKey: "gallery",
    sectionKey: "grid",
    slotKey: "gallery",
  },
  {
    description: "Real photo of Melissa, the kitchen, or a behind-the-scenes baking moment for the About page founder callout. Do not use stock or AI people imagery.",
    key: "about.founder.photo",
    label: "About founder photo",
    pageKey: "about",
    sectionKey: "founder",
    slotKey: "photo",
  },
];

export const publicSitePaths = [
  "/",
  "/about",
  "/custom-cakes",
  "/cupcakes",
  "/diy-kits",
  "/faq",
  "/gallery",
  "/how-to-order",
  "/macarons",
  "/privacy",
  "/pricing",
  "/start-order",
  "/sugar-cookies",
  "/terms",
  "/wedding-cakes",
];

const productPagePaths = new Set(Object.keys(productPageContent).map((slug) => `/${slug}`));

export const bookingNoticeFallback: PublicBookingNotice = {
  message:
    "Most custom orders need at least 2 weeks notice. Wedding cakes usually need 4 to 6 weeks.",
  title: "Booking calendar update",
  tone: "limited",
};

export const siteSettingDefinitions: SiteSettingDefinition[] = [
  {
    key: "brand.identity",
    categoryKey: "brand",
    description: "Shown in the site header, footer, and core brand copy.",
    fields: [
      { key: "name", label: "Brand name", required: true, type: "text" },
      {
        key: "tagline",
        label: "Short tagline",
        placeholder: "Custom cakes and desserts made to order",
        required: true,
        type: "text",
      },
      {
        key: "description",
        label: "Brand description",
        required: true,
        type: "textarea",
      },
    ],
    label: "Brand identity",
    public: true,
    fallback: {
      description: siteConfig.description,
      name: siteConfig.name,
      tagline: "Custom cakes and desserts made to order",
    },
  },
  {
    key: "contact.primary",
    categoryKey: "contact",
    description: "Shared contact details used around the marketing site.",
    fields: [
      { key: "email", label: "Email", required: true, type: "email" },
      { key: "phone", label: "Phone", required: true, type: "text" },
      { key: "location", label: "Location", required: true, type: "text" },
    ],
    label: "Primary contact",
    public: true,
    fallback: {
      email: siteConfig.email,
      location: siteConfig.location,
      phone: siteConfig.phone,
    },
  },
  {
    key: "social.instagram",
    categoryKey: "social",
    description: "Instagram handle and link shown anywhere social proof is needed.",
    fields: [
      { key: "handle", label: "Instagram handle", required: true, type: "text" },
      { key: "url", label: "Instagram URL", required: true, type: "url" },
    ],
    label: "Instagram",
    public: true,
    fallback: {
      handle: siteConfig.instagram,
      url: `https://instagram.com/${siteConfig.instagram}`,
    },
  },
  {
    key: "social.google",
    categoryKey: "social",
    description: "Star rating, review count, and profile link shown beside reviews. Update these when the Google numbers change.",
    fields: [
      { key: "rating", label: "Star rating (for example 4.9)", required: true, type: "text" },
      { key: "reviewCount", label: "Number of Google reviews", required: true, type: "text" },
      { key: "url", label: "Google profile URL", required: true, type: "url" },
    ],
    label: "Google reviews",
    public: true,
    fallback: {
      rating: "4.9",
      reviewCount: "25",
      url: "https://www.google.com/maps/place/The+Sweet+Fork/@40.930985,-111.8740787,17z",
    },
  },
  {
    key: "seo.defaults",
    categoryKey: "seo",
    description: "Simple metadata defaults without turning this into a full SEO tool.",
    fields: [
      { key: "titleSuffix", label: "Title suffix", required: true, type: "text" },
      {
        key: "defaultDescription",
        label: "Default description",
        required: true,
        type: "textarea",
      },
    ],
    label: "SEO defaults",
    public: true,
    fallback: {
      defaultDescription:
        "Custom cakes, wedding cakes, cupcakes, macarons, and decorated cookies made to order in Centerville, Utah. Artisan quality, limited availability.",
      titleSuffix: siteConfig.name,
    },
  },
];

export const contentSectionDefinitions: ContentSectionDefinition[] = [
  {
    key: "home.hero",
    title: websiteContentSections.find((section) => section.key === "home.hero")?.title ?? "Homepage Hero",
    description:
      websiteContentSections.find((section) => section.key === "home.hero")?.description ??
      "Primary landing-page statement, supporting copy, and call-to-action text.",
    pageKey: "home",
    sectionKey: "hero",
    blockKey: "main",
    blockType: "hero",
    fallback: {
      body:
        "I take a limited number of orders each week. Every cake and dessert is made to order, start to finish, by me.",
      eyebrow: "Centerville, Utah",
      heading: "Custom cakes and desserts, baked from scratch.",
      items: homeExperiencePillars.map((item) => ({
        description: item.description,
        title: item.title,
      })),
      settings: {
        heroCardEyebrow: "The Sweet Fork",
        heroCardHeading: "Custom desserts baked from scratch for your celebration.",
        inquiryNote: "Inquiry takes 2–3 minutes. No commitment required.",
        primaryCtaHref: "/start-order",
        primaryCtaLabel: "Request a Quote",
        secondaryCtaHref: "/gallery",
        secondaryCtaLabel: "Explore the Gallery",
      },
    },
  },
  {
    key: "weddings.highlight",
    title:
      websiteContentSections.find((section) => section.key === "weddings.highlight")?.title ??
      "Wedding Highlight",
    description:
      websiteContentSections.find((section) => section.key === "weddings.highlight")
        ?.description ??
      "Editorial section that positions weddings clearly without overpowering celebrations.",
    pageKey: "home",
    sectionKey: "hero",
    blockKey: "weddings-highlight",
    blockType: "rich-text",
    fallback: {
      body:
        "I make wedding cakes on their own or with cupcakes, cookies, and macarons for the dessert table, all quoted together.",
      eyebrow: "Wedding cakes",
      heading: "Wedding cakes, with desserts to match.",
      items: [
        { text: "Limited weekly order calendar" },
        { text: "Companion desserts can be quoted together" },
        { text: "Delivery and setup are planned from the start" },
      ],
      settings: {},
    },
  },
  {
    key: "home.process",
    title:
      websiteContentSections.find((section) => section.key === "home.process")?.title ??
      "How It Works",
    description:
      websiteContentSections.find((section) => section.key === "home.process")?.description ??
      "Three-step process content shown before the final order CTA.",
    pageKey: "home",
    sectionKey: "process",
    blockKey: "steps",
    blockType: "feature-list",
    fallback: {
      body:
        "Three steps, and nothing is booked until you approve the quote.",
      eyebrow: "How it works",
      heading: "How ordering works.",
      items: staticProcessSteps.map((item) => ({
        description: item.description,
        step: item.step,
        title: item.title,
      })),
      settings: {
        ctaNote: "Takes 2–3 minutes. No commitment required.",
      },
    },
  },
  {
    key: "home.offerings",
    title: "Homepage Offerings Intro",
    description: "Heading and service-area line above the dessert cards.",
    pageKey: "home",
    sectionKey: "offerings",
    blockKey: "intro",
    blockType: "rich-text",
    fallback: {
      body: localServiceAreaCopy,
      eyebrow: "What I make",
      heading: "Cakes, cookies, and treats by custom order.",
      items: [],
      settings: {},
    },
  },
  {
    key: "home.gallery",
    title: "Homepage Gallery Intro",
    description: "Heading beside the homepage gallery preview.",
    pageKey: "home",
    sectionKey: "gallery",
    blockKey: "intro",
    blockType: "rich-text",
    fallback: {
      body: "A few recent orders. The full gallery has many more.",
      eyebrow: "Recent orders",
      heading: "Recent cakes and desserts from my kitchen.",
      items: [],
      settings: {},
    },
  },
  {
    key: "home.testimonials",
    title: "Homepage Reviews Intro",
    description: "Heading beside the homepage reviews.",
    pageKey: "home",
    sectionKey: "testimonials",
    blockKey: "intro",
    blockType: "rich-text",
    fallback: {
      body: "Reviews from customers who ordered cakes, cookies, and cupcakes.",
      eyebrow: "Reviews",
      heading: "What customers say.",
      items: [],
      settings: {},
    },
  },
  {
    key: "home.final-cta",
    title: "Homepage Closing Call to Action",
    description: "The last request-a-quote section on the homepage.",
    pageKey: "home",
    sectionKey: "final-cta",
    blockKey: "main",
    blockType: "rich-text",
    fallback: {
      body: "Send me your date and what you have in mind. I usually reply within 24 to 48 hours with a quote.",
      eyebrow: "Limited orders each week",
      heading: "Tell me about your event, and I'll send a quote if the date is available.",
      items: [],
      settings: {
        urgencyNote: "Wedding season and holiday dates book first.",
      },
    },
  },
  {
    key: "how-to-order.page",
    title: "How to Order Page",
    description: "Intro, the three ordering steps, and the closing call to action.",
    pageKey: "how-to-order",
    sectionKey: "page",
    blockKey: "main",
    blockType: "feature-list",
    fallback: {
      body: "Tell me about your celebration, I'll confirm availability and send a quote, then we'll finalize the details before pickup or delivery.",
      eyebrow: "How to order",
      heading: "How to order custom cakes and desserts.",
      items: staticProcessSteps.map((item, index) => ({
        description: item.description,
        detail: [
          "Event type, date, dessert needs, pickup or delivery, and inspiration if you have it",
          "Quote, invoice, timing confirmation, and any next details I need to move forward",
          "A 50% deposit secures the date, and final payment is due before pickup or delivery",
        ][index] ?? "",
        step: item.step,
        title: item.title,
      })),
      settings: {
        accent: "All custom orders need at least 2 weeks notice. Wedding cakes are best booked 4 to 6 weeks ahead.",
        ctaDescription: "The form keeps the details organized while I guide the custom parts.",
        ctaTitle: "Tell me about your event and I'll get you a quote.",
        quoteNote: "Every order is quoted for its date, guest count, design, and pickup or delivery.",
      },
    },
  },
  {
    key: "about.story",
    title:
      websiteContentSections.find((section) => section.key === "about.story")?.title ??
      "About Story",
    description:
      websiteContentSections.find((section) => section.key === "about.story")?.description ??
      "Founder-facing brand story and hospitality positioning.",
    pageKey: "about",
    sectionKey: "story",
    blockKey: "main",
    blockType: "rich-text",
    fallback: {
      body:
        "I'm a home baker in Centerville, Utah who believes handmade desserts should feel personal and beautifully made. The Sweet Fork is my small, intentional bakery serving families across Northern Utah.",
      eyebrow: "About",
      heading: "Hi, I'm Melissa — the baker behind The Sweet Fork.",
      items: [
        {
          text:
            "What began as a love of baking for the people around me has grown into a made-to-order bakery for custom cakes, macarons, cupcakes, and decorated sugar cookies — created for celebrations across Northern Utah.",
        },
        {
          text:
            "Every order is baked from scratch in my home kitchen with the kind of care you'd expect for your own family celebration. I keep my calendar intentionally small so each cake and dessert gets the attention it deserves.",
        },
        {
          text:
            "From birthday cakes and decorated sugar cookies to wedding tastings and macarons, my goal is to make the whole process feel personal, clear, and special — from your first inquiry through pickup or delivery.",
        },
      ],
      settings: {
        accent:
          "The Sweet Fork operates under Utah's Home Consumption and Homemade Food Act, baking for Centerville and the surrounding Davis, Salt Lake, and nearby Weber County communities.",
        studioEyebrow: "From Melissa's kitchen",
        studioQuote:
          "\"Baked from my home kitchen in Centerville, with the kind of care I'd want for my own family's celebration.\"",
      },
    },
  },
];

function isRecord(value: Json | null): value is Record<string, Json> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getStringValue(record: Record<string, Json>, key: string) {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function getBooleanValue(record: Record<string, Json>, key: string) {
  const value = record[key];
  return typeof value === "boolean" ? value : null;
}

function getErrorField(error: unknown, field: "code" | "message") {
  if (!error || typeof error !== "object" || !(field in error)) {
    return undefined;
  }

  const value = (error as Record<string, unknown>)[field];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function logPublicDataFallback(message: string, error: unknown) {
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return;
  }

  console.warn(message, {
    code: getErrorField(error, "code"),
    message:
      error instanceof Error
        ? error.message
        : getErrorField(error, "message") ?? "Unknown public content load error",
  });
}

function getContentDefinitionIdentity(definition: ContentSectionDefinition) {
  return `${definition.pageKey}:${definition.sectionKey}:${definition.blockKey}`;
}

export function getMediaPlacementByKey(key: string) {
  return mediaPlacementDefinitions.find((definition) => definition.key === key) ?? null;
}

export function parseSiteSettingValue(
  definition: SiteSettingDefinition,
  row: SiteSettingRow | null,
): ManagedSiteSetting {
  const record =
    isRecord(row?.value_json ?? null) ? (row?.value_json as Record<string, Json>) : null;
  const value = Object.keys(definition.fallback).reduce<Record<string, string>>((accumulator, key) => {
    accumulator[key] = record ? getStringValue(record, key) ?? definition.fallback[key] : definition.fallback[key];
    return accumulator;
  }, {});

  return {
    definition,
    rowId: row?.id ?? null,
    value,
  };
}

export function parseContentBlockValue(
  definition: ContentSectionDefinition,
  row: ContentBlockRow | null,
): ManagedContentSection {
  const items = Array.isArray(row?.items_json)
    ? row.items_json
    : [];
  const settingsRecord =
    isRecord(row?.settings_json ?? null)
      ? (row?.settings_json as Record<string, Json>)
      : null;
  const parsedItems = definition.fallback.items.map((fallbackItem, index) => {
    const rowItem = items[index];
    const itemRecord = isRecord(rowItem) ? rowItem : null;

    return Object.keys(fallbackItem).reduce<Record<string, string>>((accumulator, key) => {
      accumulator[key] = itemRecord ? getStringValue(itemRecord, key) ?? fallbackItem[key] : fallbackItem[key];
      return accumulator;
    }, {});
  });
  const parsedSettings = Object.keys(definition.fallback.settings).reduce<Record<string, string>>(
    (accumulator, key) => {
      accumulator[key] = settingsRecord
        ? getStringValue(settingsRecord, key) ?? definition.fallback.settings[key]
        : definition.fallback.settings[key];
      return accumulator;
    },
    {},
  );

  return {
    definition,
    displayOrder: row?.display_order ?? 0,
    isActive: row?.is_active ?? true,
    rowId: row?.id ?? null,
    value: {
      body: row?.body ?? definition.fallback.body,
      eyebrow: row?.eyebrow ?? definition.fallback.eyebrow,
      heading: row?.heading ?? definition.fallback.heading,
      items: parsedItems,
      settings: parsedSettings,
    },
  };
}

const getSiteSettingRows = cache(async function getSiteSettingRows() {
  if (!isSupabaseConfigured()) {
    return [];
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("site_settings")
    .select("*")
    .in(
      "setting_key",
      siteSettingDefinitions.map((definition) => definition.key),
  );

  if (error) {
    logPublicDataFallback("Unable to load managed site settings.", error);
    return [];
  }

  return (data ?? []) as SiteSettingRow[];
});

const getContentBlockRows = cache(async function getContentBlockRows() {
  if (!isSupabaseConfigured()) {
    return [];
  }

  const pageKeys = Array.from(new Set(contentSectionDefinitions.map((definition) => definition.pageKey)));
  const admin = createAdminClient();
  const { data, error } = await admin.from("content_blocks").select("*").in("page_key", pageKeys);

  if (error) {
    logPublicDataFallback("Unable to load managed content blocks.", error);
    return [];
  }

  return (data ?? []) as ContentBlockRow[];
});

export async function getManagedSiteSettings() {
  const rows = await getSiteSettingRows();
  const rowsByKey = new Map(rows.map((row) => [row.setting_key as SiteSettingKey, row]));

  return siteSettingDefinitions.map((definition) =>
    parseSiteSettingValue(definition, rowsByKey.get(definition.key) ?? null),
  );
}

export async function getManagedContentSections() {
  const rows = await getContentBlockRows();
  const rowsByIdentity = new Map(
    rows.map((row) => [`${row.page_key}:${row.section_key}:${row.block_key}`, row]),
  );

  return contentSectionDefinitions.map((definition) =>
    parseContentBlockValue(definition, rowsByIdentity.get(getContentDefinitionIdentity(definition)) ?? null),
  );
}

async function getGalleryCategoryMap(
  categoryIds: string[],
  supabaseClient?: SupabaseDataClient,
) {
  if (!isSupabaseBrowserConfigured() || categoryIds.length === 0) {
    return new Map<string, GalleryCategoryRow>();
  }

  const supabase = supabaseClient ?? createPublicDataClient();
  const { data, error } = await supabase
    .from("gallery_categories")
    .select("*")
    .in("id", categoryIds)
    .eq("is_active", true);

  if (error) {
    logPublicDataFallback(
      "Unable to load gallery categories for media placements.",
      error,
    );
    return new Map<string, GalleryCategoryRow>();
  }

  return new Map(((data ?? []) as GalleryCategoryRow[]).map((row) => [row.id, row]));
}

function getMediaPublicUrl(asset: Pick<MediaAssetRow, "bucket" | "public_url" | "storage_path">) {
  if (asset.public_url) {
    return asset.public_url;
  }

  if (!asset.bucket || !asset.storage_path) {
    return null;
  }

  if (!isSupabaseBrowserConfigured()) {
    return null;
  }

  return createPublicDataClient().storage.from(asset.bucket).getPublicUrl(asset.storage_path).data.publicUrl;
}

function isApprovedMarketingAsset(
  asset: Pick<MediaAssetRow, "public_url" | "storage_path">,
) {
  const candidate = `${asset.public_url ?? ""} ${asset.storage_path ?? ""}`.toLowerCase();

  return !(candidate.includes("placeholders") && candidate.includes("marketing"));
}

function isCurrentPriceRow(row: ProductPriceRow) {
  if (!row.is_active) {
    return false;
  }

  const today = new Date();
  const startsOn = new Date(row.effective_from);
  const endsOn = row.effective_to ? new Date(row.effective_to) : null;

  if (Number.isNaN(startsOn.getTime())) {
    return false;
  }

  return startsOn <= today && (!endsOn || endsOn >= today);
}

function pickCurrentPriceRows(priceRows: ProductPriceRow[]) {
  const latestByKey = new Map<string, ProductPriceRow>();

  priceRows
    .filter(isCurrentPriceRow)
    .sort((left, right) => right.effective_from.localeCompare(left.effective_from))
    .forEach((row) => {
      const key = `${row.product_id}:${row.price_kind}`;
      if (!latestByKey.has(key)) {
        latestByKey.set(key, row);
      }
    });

  return latestByKey;
}

function getFallbackLeadTime(productType: ProductType) {
  const fallbackRow = staticPricingMatrix.find((item) =>
    item.product.toLowerCase().includes(productType.replace("-", " ").split(" ")[0]),
  );

  return fallbackRow?.leadTime ?? (productType === "wedding-cake" ? "4-6 weeks" : "2 weeks");
}

function getFallbackPricingRule(productType: ProductType) {
  const fallbackRow = staticPricingMatrix.find((item) =>
    item.product.toLowerCase().includes(productType.replace("-", " ").split(" ")[0]),
  );

  return (
    fallbackRow?.rule ??
    (productType === "wedding-cake"
      ? "Tier count, servings, and service coordination"
      : "Base price plus quantity and finishing complexity")
  );
}

function getStaticProductCards() {
  return Object.values(productPageContent).map((item) => ({
    eyebrow: item.eyebrow,
    intro: item.intro,
    name: item.shortTitle,
    shortTitle: item.shortTitle,
    slug: item.slug,
  }));
}

function getProductHeroGalleryItem(content: ProductPageContent): GalleryItem {
  return {
    alt: content.heroImage.alt,
    category: content.shortTitle,
    id: `fallback-${content.slug}`,
    imageUrl: content.heroImage.src,
    title: content.shortTitle,
  };
}

function getFallbackOfferingImage(slug: string) {
  const content = productPageContent[slug];

  return content ? getProductHeroGalleryItem(content) : null;
}

const offeringGalleryCategoriesBySlug: Record<string, string[]> = {
  "custom-cakes": ["Custom Cakes"],
  "wedding-cakes": ["Wedding Cakes"],
  cupcakes: ["Cupcakes"],
  "sugar-cookies": ["Sugar Cookies"],
  macarons: ["Macarons"],
  "diy-kits": ["DIY Kits", "Sugar Cookies"],
};

function isApprovedGalleryItem(item: GalleryItem) {
  return Boolean(
    item.imageUrl &&
      !item.imageUrl.toLowerCase().includes("/placeholders/marketing/"),
  );
}

async function getGalleryFallbackOfferingImagesBySlug(slugs: string[]) {
  const imagesBySlug = new Map<string, GalleryItem>();

  if (!isSupabaseBrowserConfigured() || slugs.length === 0) {
    return imagesBySlug;
  }

  const galleryItems = (await getGalleryItemsForPlacement("gallery.grid")).filter(
    isApprovedGalleryItem,
  );
  const usedItemIds = new Set<string>();

  slugs.forEach((slug) => {
    const preferredCategories = offeringGalleryCategoriesBySlug[slug] ?? [];
    const categoryMatch = galleryItems.find(
      (item) =>
        preferredCategories.includes(item.category) && !usedItemIds.has(item.id),
    );
    const fallbackMatch =
      categoryMatch ?? galleryItems.find((item) => !usedItemIds.has(item.id));

    if (!fallbackMatch) {
      return;
    }

    imagesBySlug.set(slug, fallbackMatch);
    usedItemIds.add(fallbackMatch.id);
  });

  return imagesBySlug;
}

async function getOfferingImagesBySlug(slugs: string[]) {
  const staticFallbackImagesBySlug = new Map(
    slugs.map((slug) => [slug, getFallbackOfferingImage(slug)] as const),
  );
  const galleryFallbackImagesBySlug = await getGalleryFallbackOfferingImagesBySlug(slugs);
  const fallbackImagesBySlug = new Map(
    slugs.map(
      (slug) =>
        [
          slug,
          galleryFallbackImagesBySlug.get(slug) ??
            staticFallbackImagesBySlug.get(slug) ??
            null,
        ] as const,
    ),
  );

  if (!isSupabaseConfigured() || slugs.length === 0) {
    return fallbackImagesBySlug;
  }

  const admin = createAdminClient();
  const { data: placementData, error: placementError } = await admin
    .from("media_assignments")
    .select("display_order, media_asset_id, slot_key")
    .eq("assignment_type", "page")
    .eq("page_key", "home")
    .eq("section_key", "offerings")
    .in("slot_key", slugs)
    .order("slot_key", { ascending: true })
    .order("display_order", { ascending: true });

  if (placementError) {
    logPublicDataFallback("Unable to load offering media placements.", placementError);
    return fallbackImagesBySlug;
  }

  const firstPlacementBySlug = ((placementData ?? []) as Array<
    Pick<MediaAssignmentRow, "display_order" | "media_asset_id" | "slot_key">
  >).reduce<Map<string, Pick<MediaAssignmentRow, "display_order" | "media_asset_id" | "slot_key">>>(
    (accumulator, placement) => {
      if (placement.slot_key && !accumulator.has(placement.slot_key)) {
        accumulator.set(placement.slot_key, placement);
      }

      return accumulator;
    },
    new Map(),
  );
  const assetIds = Array.from(
    new Set(
      Array.from(firstPlacementBySlug.values()).map((placement) => placement.media_asset_id),
    ),
  );

  if (assetIds.length === 0) {
    return fallbackImagesBySlug;
  }

  const { data: assetData, error: assetError } = await admin
    .from("media_assets")
    .select("alt_text, bucket, caption, focal_point, id, metadata, original_filename, public_url, storage_path")
    .in("id", assetIds)
    .eq("bucket", marketingMediaBucket)
    .eq("asset_kind", "image");

  if (assetError) {
    logPublicDataFallback("Unable to load offering media assets.", assetError);
    return fallbackImagesBySlug;
  }

  const assetMap = new Map(
    ((assetData ?? []) as Array<
      Pick<
        MediaAssetRow,
        | "alt_text"
        | "bucket"
        | "caption"
        | "focal_point"
        | "id"
        | "metadata"
        | "original_filename"
        | "public_url"
        | "storage_path"
      >
    >)
      .filter((asset) => isApprovedMarketingAsset(asset))
      .map((asset) => [asset.id, asset]),
  );
  const resolvedImagesBySlug = new Map(fallbackImagesBySlug);

  firstPlacementBySlug.forEach((placement, slug) => {
    const asset = assetMap.get(placement.media_asset_id);
    const fallbackImage = fallbackImagesBySlug.get(slug) ?? null;

    if (!asset) {
      return;
    }

    const title = asset.caption?.trim() || fallbackImage?.title || prettifyFileName(asset.original_filename);
    resolvedImagesBySlug.set(slug, {
      alt: getGalleryAltText({
        altText: asset.alt_text,
        category: fallbackImage?.category,
        title,
      }),
      category: fallbackImage?.category ?? "Signature offering",
      id: asset.id,
      imageUrl: getMediaPublicUrl(asset),
      title,
    });
  });

  return resolvedImagesBySlug;
}

export async function getProductHeroImagesBySlug(slugs: string[]) {
  const fallbackImagesBySlug = await getGalleryFallbackOfferingImagesBySlug(slugs);

  if (!isSupabaseConfigured() || slugs.length === 0) {
    return fallbackImagesBySlug;
  }

  const admin = createAdminClient();
  const { data: placementData, error: placementError } = await admin
    .from("media_assignments")
    .select("display_order, media_asset_id, slot_key")
    .eq("assignment_type", "page")
    .eq("page_key", "product")
    .eq("section_key", "hero")
    .in("slot_key", slugs)
    .order("slot_key", { ascending: true })
    .order("display_order", { ascending: true });

  if (placementError) {
    logPublicDataFallback("Unable to load product hero media placements.", placementError);
    return fallbackImagesBySlug;
  }

  const firstPlacementBySlug = ((placementData ?? []) as Array<
    Pick<MediaAssignmentRow, "display_order" | "media_asset_id" | "slot_key">
  >).reduce<Map<string, Pick<MediaAssignmentRow, "display_order" | "media_asset_id" | "slot_key">>>(
    (accumulator, placement) => {
      if (placement.slot_key && !accumulator.has(placement.slot_key)) {
        accumulator.set(placement.slot_key, placement);
      }

      return accumulator;
    },
    new Map(),
  );
  const assetIds = Array.from(
    new Set(
      Array.from(firstPlacementBySlug.values()).map((placement) => placement.media_asset_id),
    ),
  );

  if (assetIds.length === 0) {
    return fallbackImagesBySlug;
  }

  const { data: assetData, error: assetError } = await admin
    .from("media_assets")
    .select("alt_text, bucket, caption, id, original_filename, public_url, storage_path")
    .in("id", assetIds)
    .eq("bucket", marketingMediaBucket)
    .eq("asset_kind", "image");

  if (assetError) {
    logPublicDataFallback("Unable to load product hero media assets.", assetError);
    return fallbackImagesBySlug;
  }

  const assetMap = new Map(
    ((assetData ?? []) as Array<
      Pick<
        MediaAssetRow,
        | "alt_text"
        | "bucket"
        | "caption"
        | "focal_point"
        | "id"
        | "metadata"
        | "original_filename"
        | "public_url"
        | "storage_path"
      >
    >)
      .filter((asset) => isApprovedMarketingAsset(asset))
      .map((asset) => [asset.id, asset]),
  );
  const resolvedImagesBySlug = new Map(fallbackImagesBySlug);

  firstPlacementBySlug.forEach((placement, slug) => {
    const asset = assetMap.get(placement.media_asset_id);
    const fallbackImage = fallbackImagesBySlug.get(slug) ?? null;

    if (!asset) {
      return;
    }

    const title = asset.caption?.trim() || fallbackImage?.title || prettifyFileName(asset.original_filename);
    resolvedImagesBySlug.set(slug, {
      alt: getGalleryAltText({
        altText: asset.alt_text,
        category: fallbackImage?.category,
        title,
      }),
      category: fallbackImage?.category ?? "Product page hero",
      id: asset.id,
      imageUrl: getMediaPublicUrl(asset),
      objectPosition: getSafeObjectPosition(asset.focal_point, asset.metadata),
      title,
    });
  });

  return resolvedImagesBySlug;
}

async function getProductPageContentWithApprovedHero(
  slug: string,
  content: ProductPageContent,
): Promise<ProductPageContent> {
  const approvedHero = (await getProductHeroImagesBySlug([slug])).get(slug);

  if (!approvedHero?.imageUrl) {
    return content;
  }

  return {
    ...content,
    heroImage: {
      alt: approvedHero.alt,
      id: approvedHero.id,
      objectPosition: approvedHero.objectPosition,
      src: approvedHero.imageUrl,
    },
  };
}

async function hasExplicitPageMediaPlacement(placementKey: string) {
  const placement = getMediaPlacementByKey(placementKey);

  if (!placement || !isSupabaseBrowserConfigured()) {
    return false;
  }

  const supabase = createPublicDataClient();
  const { data, error } = await supabase
    .from("media_assignments")
    .select("id")
    .eq("assignment_type", "page")
    .eq("page_key", placement.pageKey)
    .eq("section_key", placement.sectionKey)
    .eq("slot_key", placement.slotKey)
    .limit(1);

  if (error) {
    logPublicDataFallback("Unable to inspect product media placements.", error);
    return false;
  }

  return (data ?? []).length > 0;
}

function getProductCategoryAliases(slug: string) {
  const normalizedSlug = getNormalizedProductCategoryName(slug);
  const singularSlug = normalizedSlug.replace(/s$/, "");

  return new Set([
    ...getProductGalleryCategoryNames(slug).map(getNormalizedProductCategoryName),
    normalizedSlug,
    singularSlug,
  ]);
}

export type ProductShowcaseLoaderDeps = {
  getGalleryItemsForPlacement: (
    placementKey: string,
    options?: { limit?: number; requireExplicit?: boolean },
  ) => Promise<GalleryItem[]>;
  hasExplicitPageMediaPlacement: (placementKey: string) => Promise<boolean>;
};

export async function getProductShowcaseItemsBySlug(
  slug: string,
  heroImage?: { id?: string; src?: string },
  options: {
    deps?: ProductShowcaseLoaderDeps;
    limit?: number;
  } = {},
): Promise<GalleryItem[]> {
  const limit = options.limit ?? 10;

  if (limit <= 0) {
    return [];
  }

  const deps: ProductShowcaseLoaderDeps = options.deps ?? {
    getGalleryItemsForPlacement,
    hasExplicitPageMediaPlacement,
  };
  const productGalleryPlacementKey = `product.gallery.${slug}`;
  const hasExplicitProductGallery = await deps.hasExplicitPageMediaPlacement(
    productGalleryPlacementKey,
  );
  const categoryAliases = getProductCategoryAliases(slug);
  const heroImageUrl = heroImage?.src?.trim().toLowerCase() ?? null;
  const heroImageId = heroImage?.id?.trim() || null;

  const seenIds = new Set<string>(heroImageId ? [heroImageId] : []);
  const seenUrls = new Set<string>(heroImageUrl ? [heroImageUrl] : []);
  const collected: GalleryItem[] = [];

  const appendUniqueItems = (items: GalleryItem[]) => {
    for (const item of items) {
      if (collected.length >= limit) {
        break;
      }

      const trimmedUrl = item.imageUrl?.trim();
      if (!trimmedUrl) {
        continue;
      }

      const normalizedUrl = trimmedUrl.toLowerCase();
      if ((item.id && seenIds.has(item.id)) || seenUrls.has(normalizedUrl)) {
        continue;
      }

      if (item.id) {
        seenIds.add(item.id);
      }
      seenUrls.add(normalizedUrl);
      collected.push(item);
    }
  };

  if (hasExplicitProductGallery) {
    const explicitItems = await deps.getGalleryItemsForPlacement(productGalleryPlacementKey, {
      limit: limit + 1,
    });
    appendUniqueItems(explicitItems);
  }

  if (collected.length < limit) {
    const galleryGridItems = await deps.getGalleryItemsForPlacement("gallery.grid");
    const categoryMatchedItems = galleryGridItems.filter((item) =>
      categoryAliases.has(getNormalizedProductCategoryName(item.category)),
    );
    appendUniqueItems(categoryMatchedItems);
  }

  return collected.slice(0, limit);
}

const getPublicProductRows = cache(async function getPublicProductRows(): Promise<ProductRow[] | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("products")
    .select(
      "display_order, id, is_active, long_description, name, product_type, requires_consultation, short_description, slug",
    )
    .eq("is_active", true)
    .order("display_order", { ascending: true });

  if (error || !data) {
    if (error) {
      logPublicDataFallback("Unable to load public products.", error);
    }

    return null;
  }

  return (data ?? []) as ProductRow[];
});

async function resolveFallbackGalleryItems(limit: number) {
  return Promise.all(
    staticGalleryItems.slice(0, limit).map(async (item) => ({
      ...item,
      imageUrl: item.imageUrl ?? (await resolveGalleryPlaceholderImageUrl(item.id)) ?? null,
    })),
  );
}

export async function getPublicSeoData(): Promise<PublicSeoData> {
  const settings = await getManagedSiteSettings();
  const byKey = new Map(settings.map((setting) => [setting.definition.key, setting.value]));
  const brand = byKey.get("brand.identity") ?? siteSettingDefinitions[0].fallback;
  const seo = byKey.get("seo.defaults") ?? siteSettingDefinitions.find((item) => item.key === "seo.defaults")!.fallback;

  return {
    defaultDescription: seo.defaultDescription,
    siteName: brand.name,
    titleSuffix: seo.titleSuffix,
  };
}

export async function getPublicBookingNotice(): Promise<PublicBookingNotice | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("site_settings")
    .select("value_json")
    .eq("setting_key", "booking.notice")
    .maybeSingle();

  if (error) {
    logPublicDataFallback("Unable to load public booking notice.", error);
    return null;
  }

  const record = isRecord(data?.value_json ?? null) ? (data?.value_json as Record<string, Json>) : null;
  const enabled = record ? getBooleanValue(record, "enabled") ?? false : false;

  if (!enabled) {
    return null;
  }

  const tone = record ? getStringValue(record, "tone") : null;

  return {
    message: record ? getStringValue(record, "message") ?? bookingNoticeFallback.message : bookingNoticeFallback.message,
    title: record ? getStringValue(record, "title") ?? bookingNoticeFallback.title : bookingNoticeFallback.title,
    tone:
      tone === "closed" || tone === "limited" || tone === "info"
        ? tone
        : bookingNoticeFallback.tone,
  };
}

export async function getPublicSiteChromeData(): Promise<PublicSiteChromeData> {
  const [site, activeProducts, bookingNotice] = await Promise.all([
    getSiteShellData(),
    getPublicProductRows(),
    getPublicBookingNotice(),
  ]);

  const activeProductPaths =
    activeProducts === null
      ? productPagePaths
      : new Set(activeProducts.map((product) => `/${product.slug}`));

  return {
    bookingNotice,
    footerLegalLinks: footerNavigation,
    primaryNavigation: primaryNavigation.filter(
      (item) => !productPagePaths.has(item.href) || activeProductPaths.has(item.href),
    ),
    secondaryNavigation,
    site,
  };
}

type WebsiteProductCopyOverride = {
  availabilityNote?: string;
  headline?: string;
  intro?: string;
  leadTime?: string;
  startingPriceLabel?: string;
};

const getWebsitePageCopyMap = cache(
  async function getWebsitePageCopyMap(): Promise<Record<string, WebsiteProductCopyOverride>> {
    if (!isSupabaseConfigured()) {
      return {};
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("site_settings")
      .select("value_json")
      .eq("setting_key", "website.page-copy")
      .maybeSingle();

    if (error || !isRecord(data?.value_json ?? null)) {
      return {};
    }

    const raw = data!.value_json as Record<string, Json>;
    const pages = isRecord(raw.pages ?? null) ? (raw.pages as Record<string, Json>) : raw;
    const resolved: Record<string, WebsiteProductCopyOverride> = {};

    Object.entries(pages).forEach(([slugKey, entry]) => {
      if (!isRecord(entry)) {
        return;
      }

      resolved[slugKey] = {
        availabilityNote: getStringValue(entry, "availabilityNote") ?? undefined,
        headline: getStringValue(entry, "headline") ?? undefined,
        intro: getStringValue(entry, "intro") ?? undefined,
        leadTime: getStringValue(entry, "leadTime") ?? undefined,
        startingPriceLabel: getStringValue(entry, "startingPriceLabel") ?? undefined,
      };
    });

    return resolved;
  },
);

export async function getPublicProductPageData(slug: string) {
  const fallback = productPageContent[slug];

  if (!fallback) {
    return null;
  }

  const [activeProducts, pageCopyMap] = await Promise.all([
    getPublicProductRows(),
    getWebsitePageCopyMap(),
  ]);
  const copyOverride = pageCopyMap[slug];

  if (activeProducts === null) {
    const content = await getProductPageContentWithApprovedHero(slug, {
      ...fallback,
      availabilityNote: copyOverride?.availabilityNote ?? fallback.availabilityNote,
      intro: copyOverride?.intro ?? fallback.intro,
      startingPriceLabel: copyOverride?.startingPriceLabel ?? fallback.startingPriceLabel,
      title: copyOverride?.headline ?? fallback.title,
    });

    return {
      content,
      showcaseItems: await getProductShowcaseItemsBySlug(slug, {
        id: content.heroImage.id,
        src: content.heroImage.src,
      }),
      metadataDescription: copyOverride?.intro ?? fallback.intro,
      metadataTitle: fallback.shortTitle,
    };
  }

  const product = activeProducts.find((item) => item.slug === slug);

  if (!product) {
    return null;
  }

  const content = await getProductPageContentWithApprovedHero(slug, {
    ...fallback,
    availabilityNote: copyOverride?.availabilityNote ?? fallback.availabilityNote,
    intro: copyOverride?.intro ?? fallback.intro,
    shortTitle: product.name,
    startingPriceLabel: copyOverride?.startingPriceLabel ?? fallback.startingPriceLabel,
    title: copyOverride?.headline ?? fallback.title,
  });

  return {
    content,
    showcaseItems: await getProductShowcaseItemsBySlug(slug, {
      id: content.heroImage.id,
      src: content.heroImage.src,
    }),
    metadataDescription:
      copyOverride?.intro ?? product.short_description ?? product.long_description ?? fallback.intro,
    metadataTitle: product.name,
  };
}

export async function getPublicSitemapPaths() {
  const activeProducts = await getPublicProductRows();

  if (activeProducts === null) {
    return publicSitePaths;
  }

  const activePaths = new Set(activeProducts.map((product) => `/${product.slug}`));

  return publicSitePaths.filter(
    (path) => !productPagePaths.has(path) || activePaths.has(path),
  );
}

export async function getSiteShellData(): Promise<SiteShellData> {
  const settings = await getManagedSiteSettings();
  const byKey = new Map(settings.map((setting) => [setting.definition.key, setting.value]));
  const brand = byKey.get("brand.identity") ?? siteSettingDefinitions[0].fallback;
  const contact = byKey.get("contact.primary") ?? siteSettingDefinitions[1].fallback;
  const instagram = byKey.get("social.instagram") ?? siteSettingDefinitions[2].fallback;
  const google =
    byKey.get("social.google") ?? siteSettingDefinitions.find((item) => item.key === "social.google")!.fallback;

  return {
    description: brand.description,
    email: contact.email,
    instagramHandle: instagram.handle,
    instagramUrl: instagram.url,
    googleRating: google.rating,
    googleReviewCount: google.reviewCount,
    googleReviewsUrl: google.url,
    location: contact.location,
    name: brand.name,
    phone: contact.phone,
    tagline: brand.tagline,
  };
}

export async function getGalleryItemsForPlacement(
  placementKey: string,
  options: { limit?: number; requireExplicit?: boolean } = {},
): Promise<GalleryItem[]> {
  const fallbackItems = await resolveFallbackGalleryItems(
    options.limit ?? staticGalleryItems.length,
  );
  const placement = getMediaPlacementByKey(placementKey);

  if (!placement || !isSupabaseBrowserConfigured()) {
    return fallbackItems;
  }

  const supabase = createPublicDataClient();
  const { data: placementData, error: placementError } = await supabase
    .from("media_assignments")
    .select("display_order, media_asset_id")
    .eq("assignment_type", "page")
    .eq("page_key", placement.pageKey)
    .eq("section_key", placement.sectionKey)
    .eq("slot_key", placement.slotKey)
    .order("display_order", { ascending: true });

  if (placementError) {
    logPublicDataFallback("Unable to load page media placements.", placementError);
    return fallbackItems;
  }

  const explicitPlacements = (placementData ?? []) as Array<
    Pick<MediaAssignmentRow, "display_order" | "media_asset_id">
  >;

  if (options.requireExplicit && explicitPlacements.length === 0) {
    return [];
  }

  const explicitAssetIds = explicitPlacements.map((row) => row.media_asset_id);

  let assets: Array<
    Pick<
      MediaAssetRow,
      | "alt_text"
      | "bucket"
      | "caption"
      | "created_at"
      | "id"
      | "metadata"
      | "original_filename"
      | "public_url"
      | "storage_path"
    >
  > = [];

  if (explicitAssetIds.length > 0) {
    const { data: assetData, error: assetError } = await supabase
      .from("media_assets")
      .select(
        "alt_text, bucket, caption, created_at, id, metadata, original_filename, public_url, storage_path",
      )
      .in("id", explicitAssetIds)
      .eq("bucket", marketingMediaBucket)
      .eq("asset_kind", "image");

    if (assetError) {
      logPublicDataFallback("Unable to load placed media assets.", assetError);
      return fallbackItems;
    }

    const assetMap = new Map(
      (((assetData ?? []) as typeof assets)).map((asset) => [asset.id, asset]),
    );
    assets = explicitPlacements
      .map((placementRow) => assetMap.get(placementRow.media_asset_id))
      .filter((asset): asset is (typeof assets)[number] => Boolean(asset))
      .filter((asset) => isApprovedMarketingAsset(asset)) as typeof assets;
  } else {
    const { data: assetData, error: assetError } = await supabase
      .from("media_assets")
      .select(
        "alt_text, bucket, caption, created_at, id, metadata, original_filename, public_url, storage_path",
      )
      .eq("bucket", marketingMediaBucket)
      .eq("asset_kind", "image")
      .order("created_at", { ascending: false });

    if (assetError) {
      logPublicDataFallback("Unable to load marketing media assets.", assetError);
      return fallbackItems;
    }

    assets = ((assetData ?? []) as typeof assets).filter((asset) => isApprovedMarketingAsset(asset));
  }

  if (assets.length === 0) {
    return fallbackItems;
  }

  const assetIds = assets.map((asset) => asset.id);
  const assignmentClient = isSupabaseConfigured() ? createAdminClient() : supabase;
  const { data: categoryAssignmentsData, error: categoryAssignmentsError } = await assignmentClient
    .from("media_assignments")
    .select("display_order, media_asset_id, target_id")
    .eq("assignment_type", "gallery-category")
    .in("media_asset_id", assetIds)
    .order("display_order", { ascending: true });

  if (categoryAssignmentsError) {
    logPublicDataFallback(
      "Unable to load gallery category assignments.",
      categoryAssignmentsError,
    );
    return fallbackItems;
  }

  const categoryAssignments = (categoryAssignmentsData ?? []) as Array<
    Pick<MediaAssignmentRow, "display_order" | "media_asset_id" | "target_id">
  >;
  const categoriesById = await getGalleryCategoryMap(
    categoryAssignments
      .map((assignment) => assignment.target_id)
      .filter((value): value is string => Boolean(value)),
    assignmentClient,
  );
  const assignmentsByAssetId = categoryAssignments.reduce<
    Map<string, Array<Pick<MediaAssignmentRow, "display_order" | "media_asset_id" | "target_id">>>
  >(
    (accumulator, assignment) => {
      const list = accumulator.get(assignment.media_asset_id) ?? [];
      list.push(assignment);
      accumulator.set(assignment.media_asset_id, list);
      return accumulator;
    },
    new Map(),
  );

  const sortedAssets =
    explicitPlacements.length > 0
      ? assets
      : assets
          .filter((asset) => assignmentsByAssetId.has(asset.id))
          .sort((left, right) => {
            const leftFeatured = getBooleanValue(isRecord(left.metadata) ? left.metadata : {}, "isFeatured") ?? false;
            const rightFeatured = getBooleanValue(isRecord(right.metadata) ? right.metadata : {}, "isFeatured") ?? false;

            if (leftFeatured !== rightFeatured) {
              return leftFeatured ? -1 : 1;
            }

            return right.created_at.localeCompare(left.created_at);
          });

  const filteredAssets =
    explicitPlacements.length === 0 && placement.key === "home.gallery"
      ? sortedAssets.filter((asset) => {
          const record = isRecord(asset.metadata) ? asset.metadata : null;
          return getBooleanValue(record ?? {}, "isFeatured") ?? false;
        })
      : sortedAssets;
  const finalAssets = (filteredAssets.length > 0 ? filteredAssets : sortedAssets).slice(
    0,
    options.limit ?? sortedAssets.length,
  );

  if (finalAssets.length === 0) {
    return fallbackItems;
  }

  return finalAssets.map((asset) => {
    const categoryAssignmentsForAsset = assignmentsByAssetId.get(asset.id) ?? [];
    const primaryCategory = categoryAssignmentsForAsset
      .map((assignment) => (assignment.target_id ? categoriesById.get(assignment.target_id) ?? null : null))
      .find(Boolean);
    const title = asset.caption?.trim() || prettifyFileName(asset.original_filename);
    const alt = getGalleryAltText({
      altText: asset.alt_text,
      category: primaryCategory?.name,
      title,
    });

    return {
      alt,
      category: primaryCategory?.name ?? "Celebration",
      id: asset.id,
      imageUrl: getMediaPublicUrl(asset),
      title,
    } satisfies GalleryItem;
  });
}

export async function getPublicTestimonials() {
  if (!isSupabaseConfigured()) {
    return staticTestimonials.map((item) => ({
      context: item.context,
      name: item.name,
      quote: item.quote,
    }));
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("testimonials")
    .select("attribution_name, attribution_role, display_order, is_featured, is_published, quote, source_label")
    .eq("is_published", true)
    .order("is_featured", { ascending: false })
    .order("display_order", { ascending: false });

  if (error || !data || data.length === 0) {
    if (error) {
      logPublicDataFallback("Unable to load public testimonials.", error);
    }

    return staticTestimonials.map((item) => ({
      context: item.context,
      name: item.name,
      quote: item.quote,
    }));
  }

  return data.map((item) => ({
    context: item.attribution_role ?? item.source_label ?? "Sweet Fork client",
    name: item.attribution_name,
    quote: item.quote,
  }));
}

export async function getPublicFaqItems(): Promise<PublicFaqItem[]> {
  if (!isSupabaseConfigured()) {
    return applyPublicAllergenPolicy(staticFaqItems);
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("faq_items")
    .select("answer, question, category_key, display_order")
    .eq("is_published", true)
    .order("category_key", { ascending: true })
    .order("display_order", { ascending: true });

  if (error || !data || data.length === 0) {
    if (error) {
      logPublicDataFallback("Unable to load public FAQs.", error);
    }

    return applyPublicAllergenPolicy(staticFaqItems);
  }

  return applyPublicAllergenPolicy(data.map((item) => ({
    answer: item.answer,
    question: item.question,
  })));
}

export async function getHomePageData(): Promise<HomePageData> {
  const [contentSections, gallery, heroGalleryItems, testimonials, offerings] = await Promise.all([
    getManagedContentSections(),
    getGalleryItemsForPlacement("home.gallery", { limit: 10 }),
    getGalleryItemsForPlacement("home.hero", { limit: 1, requireExplicit: true }),
    getPublicTestimonials(),
    getPublicOfferingCards(),
  ]);
  const section = (key: ContentSectionKey) => getSectionValue(contentSections, key);

  return {
    finalCta: section("home.final-cta"),
    galleryIntro: section("home.gallery"),
    galleryItems: gallery,
    heroImage: heroGalleryItems[0] ?? null,
    hero: section("home.hero"),
    offerings,
    offeringsIntro: section("home.offerings"),
    process: section("home.process"),
    testimonials,
    testimonialsIntro: section("home.testimonials"),
    weddingHighlight: section("weddings.highlight"),
  };
}

function getSectionValue(sections: ManagedContentSection[], key: ContentSectionKey) {
  return (
    sections.find((section) => section.definition.key === key)?.value ??
    contentSectionDefinitions.find((definition) => definition.key === key)!.fallback
  );
}

export async function getHowToOrderPageData() {
  return getSectionValue(await getManagedContentSections(), "how-to-order.page");
}

export async function getAboutPageData(): Promise<AboutPageData> {
  const contentSections = await getManagedContentSections();
  const about = contentSections.find((section) => section.definition.key === "about.story");

  return (
    about?.value ??
    contentSectionDefinitions.find((definition) => definition.key === "about.story")!.fallback
  );
}

export async function getPublicOfferingCards() {
  const activeProducts = await getPublicProductRows();

  if (activeProducts === null) {
    const staticCards = getStaticProductCards();
    const imagesBySlug = await getOfferingImagesBySlug(staticCards.map((card) => card.slug));

    return staticCards.map((card) => ({
      ...card,
      image: imagesBySlug.get(card.slug) ?? null,
    }));
  }

  const cards = activeProducts
    .filter((product) => Boolean(productPageContent[product.slug]))
    .map((product) => {
      const fallback = productPageContent[product.slug];

      return {
        eyebrow:
          fallback?.eyebrow ??
          (product.requires_consultation ? "Consultation-led" : "Core offering"),
        intro: fallback?.intro ?? product.long_description ?? product.short_description ?? "",
        name: product.name,
        shortTitle: fallback?.shortTitle ?? product.name,
        slug: product.slug,
      };
    });
  const imagesBySlug = await getOfferingImagesBySlug(cards.map((card) => card.slug));

  return cards.map((card) => ({
    ...card,
    image: imagesBySlug.get(card.slug) ?? null,
  }));
}

export async function getPublicPricingData(): Promise<{
  highlights: PricingHighlightItem[];
  matrix: PricingMatrixItem[];
}> {
  if (!isSupabaseConfigured()) {
    return {
      highlights: staticPricingHighlights,
      matrix: staticPricingMatrix,
    };
  }

  const admin = createAdminClient();
  const [{ data: productData, error: productError }, { data: priceData, error: priceError }] =
    await Promise.all([
      admin
        .from("products")
        .select(
          "display_order, id, is_active, long_description, name, product_type, requires_consultation, short_description, slug",
        )
        .eq("is_active", true)
        .order("display_order", { ascending: true }),
      admin
        .from("product_prices")
        .select(
          "effective_from, effective_to, id, is_active, label, maximum_amount, minimum_amount, notes, price_kind, product_id, unit_label",
        )
        .eq("is_active", true),
    ]);

  if (productError || priceError || !productData) {
    if (productError) {
      logPublicDataFallback("Unable to load public products for pricing.", productError);
    }

    if (priceError) {
      logPublicDataFallback("Unable to load public prices.", priceError);
    }

    return {
      highlights: staticPricingHighlights,
      matrix: staticPricingMatrix,
    };
  }

  if (productData.length === 0) {
    return {
      highlights: staticPricingHighlights,
      matrix: staticPricingMatrix,
    };
  }

  const products = productData as ProductRow[];
  const currentPrices = pickCurrentPriceRows((priceData ?? []) as ProductPriceRow[]);
  const matrix = products.map((product) => {
    const baseRow =
      currentPrices.get(`${product.id}:base`) ??
      currentPrices.get(`${product.id}:starting`);

    return {
      slug: product.slug,
      leadTime: getFallbackLeadTime(product.product_type),
      product: product.name,
      rule: baseRow?.notes ?? getFallbackPricingRule(product.product_type),
      startingAt: formatCurrency(
        Math.round(
          baseRow?.minimum_amount ??
            defaultPricingBaseline[product.product_type].base[0],
        ),
      ),
    } satisfies PricingMatrixItem;
  });

  const highlights = matrix.slice(0, 3).map((item, index) => ({
    label: item.product,
    note:
      products[index]?.short_description ??
      staticPricingHighlights[index]?.note ??
      "Final pricing depends on quantity, finish complexity, and calendar fit.",
    value: `Starting at ${item.startingAt}`,
  }));

  return {
    highlights: highlights.length > 0 ? highlights : staticPricingHighlights,
    matrix,
  };
}
