"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowUpRight,
  Camera,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  HelpCircle,
  ImageIcon,
  Layers,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Upload,
  UserCheck,
  X,
} from "lucide-react";

import {
  assignWebsiteBentoSlot,
  curateGbpReviewAction,
  importGbpReviewsAction,
  saveReviewRequestLinkAction,
  saveWebsiteFaqAction,
  saveWebsitePageCopy,
  saveWebsiteTestimonialAction,
  syncGbpReviewsAction,
  uploadAndAssignWebsiteSlot,
} from "@/app/admin/(protected)/website/actions";
import { AdminNoticeBanner } from "@/components/admin/admin-notice-banner";
import { SubmitButton } from "@/components/admin/submit-button";
import type { SyncedGbpReview } from "@/lib/admin/gbp-reviews";
import type { MediaLibraryAsset } from "@/lib/admin/site-management";
import { formatDate } from "@/lib/utils";

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface DialogHTMLAttributes<T> {
    closedby?: "any" | "closerequest" | "none";
  }
}

export type WebsiteViewKey = "showcase" | "reviews" | "faqs";

export type BentoFrameSlot = {
  alt: string;
  assetId: string | null;
  imageUrl: string | null;
  isExplicit: boolean;
  label: string;
  placementKey: string;
  slotIndex: number;
  title: string;
};

export type WebsiteShowcasePageModel = {
  availabilityNote: string;
  bookingNoticeEnabled?: boolean;
  bookingNoticeTitle?: string;
  bookingNoticeTone?: "info" | "limited" | "closed";
  categoryId: string | null;
  headline: string;
  heroFrame: BentoFrameSlot;
  intro: string;
  label: string;
  livePath: string;
  minLeadTimeDays: number;
  productId: string | null;
  showcaseFrames: BentoFrameSlot[];
  slug: string;
  startingPrice: number;
  startingPriceLabel: string;
};

export type WebsiteCategoryOption = {
  id: string;
  name: string;
  slug: string;
};

export type WebsiteCustomerLinkOption = {
  email: string | null;
  fullName: string;
  id: string;
};

export type WebsiteTestimonialItem = {
  attributionName: string;
  attributionRole: string | null;
  customerId: string | null;
  customerName: string | null;
  id: string;
  isFeatured: boolean;
  isPublished: boolean;
  quote: string;
  sourceLabel: string | null;
};

export type WebsiteFaqItem = {
  answer: string;
  categoryKey: string;
  displayOrder: number;
  id: string;
  isPublished: boolean;
  question: string;
};

type StudioWebsiteWorkspaceProps = {
  categories: WebsiteCategoryOption[];
  customers: WebsiteCustomerLinkOption[];
  faqs: WebsiteFaqItem[];
  gbpConfigured: boolean;
  gbpLastSyncedAt: string | null;
  gbpReviewRequestUrl: string;
  gbpReviews: SyncedGbpReview[];
  initialPageSlug: string;
  initialView: WebsiteViewKey;
  notice: string | null;
  pages: WebsiteShowcasePageModel[];
  testimonials: WebsiteTestimonialItem[];
  websiteAssets: MediaLibraryAsset[];
};

const NOTICE_MESSAGES: Record<string, { message: string; tone: "ok" | "warn" }> = {
  "copy-error": {
    message: "Add a headline (4+ characters) and an intro (8+ characters), then save again.",
    tone: "warn",
  },
  "copy-saved": { message: "Live page copy, lead time, and starting price saved.", tone: "ok" },
  "faq-error": { message: "Please provide both a question and answer.", tone: "warn" },
  "faq-saved": { message: "FAQ updated on the public FAQ page.", tone: "ok" },
  "gbp-import-error": {
    message: "Unable to parse Google reviews JSON. Check formatting and try again.",
    tone: "warn",
  },
  "gbp-imported": {
    message: "Google reviews imported, compressed, and matched to your Client Book.",
    tone: "ok",
  },
  "gbp-sync-error": {
    message:
      "Google isn't connected yet. Ask Brandon, or paste the reviews below for now.",
    tone: "warn",
  },
  "gbp-synced": {
    message: "Synced latest Google Business Profile reviews and linked matching clients.",
    tone: "ok",
  },
  "media-error": { message: "Photo upload could not be completed. Try a JPG, PNG, or WebP.", tone: "warn" },
  "media-extension-error": {
    message: "Unsupported image format. Please choose a JPG, PNG, or WebP photo.",
    tone: "warn",
  },
  "media-too-large": { message: "That photo is too big. Choose one under 10 MB (max 10 MB).", tone: "warn" },
  "photo-uploaded": { message: "New photo uploaded and placed into the frame.", tone: "ok" },
  "review-error": {
    message: "Add a name and a quote of at least 8 characters (10 for a new quote), then save again.",
    tone: "warn",
  },
  "review-link-saved": { message: "Google review request link updated for CRM text messages.", tone: "ok" },
  "review-published": { message: "Review excerpt published to the homepage carousel.", tone: "ok" },
  "review-saved": { message: "Carousel quote and client link saved.", tone: "ok" },
  "review-unpublished": { message: "Removed review from the live homepage carousel.", tone: "ok" },
  "save-error": { message: "That didn't save. Nothing changed. Try again.", tone: "warn" },
  "slot-error": { message: "Unable to update that showcase frame.", tone: "warn" },
  "slot-updated": { message: "Showcase frame updated on the live site.", tone: "ok" },
};

const NOTICE_BANNERS = Object.fromEntries(
  Object.entries(NOTICE_MESSAGES).map(([key, { message, tone }]) => [
    key,
    {
      className: `border-[color:var(--hairline)] text-[var(--ink-primary)] ${
        tone === "ok" ? "bg-[var(--brand-sage-soft)]" : "bg-[var(--brand-rose-soft)]"
      }`,
      text: message,
    },
  ]),
);

function FiveStarSvgBadge({ rating = 5 }: { rating?: number }) {
  const clamped = Math.min(5, Math.max(1, Math.round(rating)));
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-gold-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--brand-gold-deep)]"
      aria-label={`${clamped} out of 5 stars`}
    >
      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
        {Array.from({ length: 5 }).map((_, index) => (
          <svg
            key={index}
            viewBox="0 0 20 20"
            className={`h-3.5 w-3.5 ${
              index < clamped ? "fill-[var(--brand-gold)] text-[var(--brand-gold)]" : "fill-none text-[var(--ink-muted)]"
            }`}
          >
            <path
              d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.184 3.643a1 1 0 00.95.69h3.831c.969 0 1.371 1.24.588 1.81l-3.1 2.252a1 1 0 00-.364 1.118l1.184 3.643c.3.921-.755 1.688-1.54 1.118l-3.1-2.252a1 1 0 00-1.175 0l-3.1 2.252c-.784.57-1.838-.197-1.539-1.118l1.184-3.643a1 1 0 00-.364-1.118L2.49 9.07c-.783-.57-.38-1.81.588-1.81h3.83a1 1 0 00.951-.69l1.19-3.643z"
              stroke="currentColor"
              strokeWidth="1"
            />
          </svg>
        ))}
      </span>
      <span className="mono-num">{clamped}.0</span>
    </span>
  );
}

function GbpReviewCard({
  customers,
  review,
}: {
  customers: WebsiteCustomerLinkOption[];
  review: SyncedGbpReview;
}) {
  const [excerpt, setExcerpt] = useState(review.carouselExcerpt);
  const [selectedCustomerId, setSelectedCustomerId] = useState(review.customerId ?? "");
  const isPublished = Boolean(review.publishedTestimonialId);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId],
  );

  return (
    <article className="pass-card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="studio-h3">{review.reviewerName}</h3>
            <FiveStarSvgBadge rating={review.starRating} />
            {isPublished ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-sage-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--brand-sage)]">
                <Check className="h-3 w-3" strokeWidth={1.75} />
                Live on Carousel
              </span>
            ) : null}
          </div>
          <p className="text-xs text-[var(--ink-muted)]">
            {formatDate(review.createTime)}
            {review.orderSummary ? ` · ${review.orderSummary}` : ""}
          </p>
          <p className="text-xs text-[var(--ink-secondary)]">
            {/* Mirrors buildGbpAttributionRole (gbp-reviews.ts is server-only). */}
            Shows on your site as: {Math.min(5, Math.max(1, Math.round(review.starRating)))}-Star Google Review
            {review.orderSummary ? ` · ${review.orderSummary.split(" · ")[0]}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedCustomerId ? (
            <Link
              href={`/admin/studio?client=${encodeURIComponent(selectedCustomerId)}`}
              className="btn-soft !px-3 !py-1 text-xs"
            >
              <UserCheck className="h-3.5 w-3.5 text-[var(--brand-gold-deep)]" strokeWidth={1.75} />
              <span>{selectedCustomer?.fullName ?? review.customerName ?? "Linked Client"}</span>
              <ArrowUpRight className="h-3 w-3 text-[var(--ink-muted)]" strokeWidth={1.75} />
            </Link>
          ) : (
            <span className="rounded-full border border-[color:var(--hairline)] bg-[var(--bg-inset)] px-2.5 py-1 text-xs text-[var(--ink-muted)]">
              Unlinked guest
            </span>
          )}
        </div>
      </div>

      {review.comment ? (
        <div className="rounded-xl border border-[color:var(--hairline)] bg-[var(--bg-inset)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--ink-secondary)]">
          <p className="mb-1 text-xs font-medium text-[var(--ink-muted)]">
            Full verbatim Google review
          </p>
          <p>“{review.comment}”</p>
        </div>
      ) : null}

      <form action={curateGbpReviewAction} className="space-y-3">
        <input type="hidden" name="redirectTo" value="/admin/website?view=reviews" />
        <input type="hidden" name="reviewId" value={review.reviewId} />
        <input
          type="hidden"
          name="customerName"
          value={selectedCustomer?.fullName ?? review.customerName ?? ""}
        />

        <div className="field-group">
          <div className="field-row">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`excerpt-${review.reviewId}`}
                className="field-label"
              >
                Carousel Quote (auto-compressed · editable)
              </label>
              <span className="mono-num text-xs text-[var(--ink-muted)]">
                {excerpt.length} / 155
              </span>
            </div>
            <textarea
              id={`excerpt-${review.reviewId}`}
              name="carouselExcerpt"
              value={excerpt}
              onChange={(e) => setExcerpt(e.target.value)}
              rows={2}
              className="field-input !min-h-[4.25rem]"
              required
            />
          </div>

          <div className="field-row sm:flex-row sm:items-center sm:justify-between">
            <label
              htmlFor={`client-link-${review.reviewId}`}
              className="field-label shrink-0"
            >
              CRM Client Link
            </label>
            <select
              id={`client-link-${review.reviewId}`}
              name="customerId"
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="field-input sm:max-w-xs"
            >
              <option value="">Not linked to a CRM client</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName}
                  {c.email ? ` (${c.email})` : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <SubmitButton pendingLabel="Saving…" name="intent" value="save" className="btn-soft">
            Save Quote
          </SubmitButton>
          {isPublished ? (
            <SubmitButton pendingLabel="Saving…" name="intent" value="unpublish" className="btn-soft">
              Unpublish
            </SubmitButton>
          ) : (
            <SubmitButton pendingLabel="Saving…" name="intent" value="publish" className="btn-island">
              <span className="btn-island-circle" aria-hidden="true">
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              <span>Publish to Carousel</span>
            </SubmitButton>
          )}
        </div>
      </form>
    </article>
  );
}

export function StudioWebsiteWorkspace({
  categories,
  customers,
  faqs,
  gbpConfigured,
  gbpLastSyncedAt,
  gbpReviewRequestUrl,
  gbpReviews,
  initialPageSlug,
  initialView,
  notice,
  pages,
  testimonials,
  websiteAssets,
}: Readonly<StudioWebsiteWorkspaceProps>) {
  const [activeView, setActiveView] = useState<WebsiteViewKey>(initialView);
  const [activePageSlug, setActivePageSlug] = useState<string>(
    pages.some((p) => p.slug === initialPageSlug) ? initialPageSlug : (pages[0]?.slug ?? "home"),
  );
  const [activeSwapSlot, setActiveSwapSlot] = useState<BentoFrameSlot | null>(null);
  const [swapCategoryFilter, setSwapCategoryFilter] = useState<string>("all");
  const [swapSearch, setSwapSearch] = useState<string>("");
  // Tapping a thumbnail only selects it; the live site changes on "Use this photo".
  const [pickedAssetId, setPickedAssetId] = useState<string | null>(null);
  const [uploadFileName, setUploadFileName] = useState<string>("");

  const swapDialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    setActiveView(initialView);
  }, [initialView]);

  useEffect(() => {
    if (pages.some((p) => p.slug === initialPageSlug)) {
      setActivePageSlug(initialPageSlug);
    }
  }, [initialPageSlug, pages]);

  const currentPage = useMemo(
    () => pages.find((p) => p.slug === activePageSlug) ?? pages[0]!,
    [activePageSlug, pages],
  );

  const openPhotoSwapper = (slot: BentoFrameSlot) => {
    setActiveSwapSlot(slot);
    setSwapCategoryFilter(currentPage.categoryId ?? "all");
    setSwapSearch("");
    setPickedAssetId(null);
    setUploadFileName("");
    const dialog = swapDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  };

  const closePhotoSwapper = () => {
    const dialog = swapDialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    setActiveSwapSlot(null);
  };

  const filteredSwapAssets = useMemo(() => {
    const query = swapSearch.trim().toLowerCase();
    return websiteAssets.filter((asset) => {
      if (swapCategoryFilter !== "all") {
        const inCat = asset.categoryAssignments.some((a) => a.categoryId === swapCategoryFilter);
        if (!inCat) {
          return false;
        }
      }

      if (query) {
        return (
          asset.caption.toLowerCase().includes(query) ||
          asset.filename.toLowerCase().includes(query) ||
          asset.altText.toLowerCase().includes(query)
        );
      }

      return true;
    });
  }, [websiteAssets, swapCategoryFilter, swapSearch]);

  const publishedTestimonialIdsFromGbp = useMemo(
    () =>
      new Set(
        gbpReviews
          .map((r) => r.publishedTestimonialId)
          .filter((id): id is string => Boolean(id)),
      ),
    [gbpReviews],
  );

  const standaloneTestimonials = useMemo(
    () => testimonials.filter((item) => !publishedTestimonialIdsFromGbp.has(item.id)),
    [testimonials, publishedTestimonialIdsFromGbp],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-3 pb-28 pt-2 sm:px-5">
      {/* Studio Header & Segmented View Switcher */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="studio-h1">Website Studio</h1>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">
            Visual showcase frames, live pricing copy, Google reviews, and client FAQs.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Website Studio views"
          className="no-scrollbar flex min-w-0 max-w-full flex-nowrap items-center gap-2 overflow-x-auto"
        >
          {(
            [
              { key: "showcase", label: "Showcase & Copy" },
              { key: "reviews", label: "Google Reviews" },
              { key: "faqs", label: "FAQs & Advanced" },
            ] as const
          ).map((tab) => {
            const selected = activeView === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveView(tab.key)}
                className={`inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold transition ${
                  selected
                    ? "border-[var(--ink-primary)] bg-[var(--ink-primary)] text-[var(--bg-canvas)]"
                    : "border-[var(--hairline-strong)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      <AdminNoticeBanner notice={notice ?? undefined} notices={NOTICE_BANNERS} />

      {/* =====================================================================
          SEGMENT 1: SHOWCASE & COPY (Asymmetric 12-Col Bento + Inline Copy)
          ===================================================================== */}
      {activeView === "showcase" && currentPage ? (
        <section className="space-y-5" aria-label="Showcase and Copy Editor">
          {/* Page Selector Pills */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex max-w-full items-center gap-1.5 overflow-x-auto pb-1">
              {pages.map((page) => {
                const isCurrent = page.slug === currentPage.slug;
                return (
                  <button
                    key={page.slug}
                    type="button"
                    onClick={() => setActivePageSlug(page.slug)}
                    className={
                      isCurrent
                        ? "btn-island !px-4 !py-1.5 text-sm"
                        : "btn-soft !px-3.5 !py-1.5 text-sm"
                    }
                  >
                    {page.label}
                  </button>
                );
              })}
            </div>

            <Link
              href={currentPage.livePath}
              target="_blank"
              rel="noreferrer"
              className="btn-soft !px-3.5 !py-1.5 text-xs"
            >
              <span>View live page</span>
              <ExternalLink className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={1.75} />
            </Link>
          </div>

          {/* Page photo frames */}
          <div className="well-tray space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-1">
              <div>
                <h2 className="studio-h2">{currentPage.label} photos</h2>
                <p className="text-xs text-[var(--ink-secondary)]">
                  Tap any frame to swap from your library or upload straight from your camera roll.
                </p>
              </div>
              <span className="rounded-full bg-[var(--bg-card)] px-3 py-1 text-xs font-medium text-[var(--ink-secondary)]">
                Hero + 4 Showcase Frames
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Left col-span-6: Primary Hero Frame */}
              <button
                type="button"
                onClick={() => openPhotoSwapper(currentPage.heroFrame)}
                className="bento-media group relative flex aspect-[4/3] w-full flex-col justify-between text-left lg:col-span-6 lg:aspect-auto lg:min-h-[380px]"
              >
                {currentPage.heroFrame.imageUrl ? (
                  <Image
                    src={currentPage.heroFrame.imageUrl}
                    alt={currentPage.heroFrame.alt}
                    fill
                    sizes="(max-width: 1024px) 100vw, 50vw"
                    unoptimized
                    className="object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-[var(--bg-inset)] text-sm text-[var(--ink-muted)]">
                    Tap to choose hero photo
                  </div>
                )}

                <div
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent"
                  aria-hidden="true"
                />

                <div className="relative z-10 flex w-full items-center justify-between gap-2 p-3.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
                    <ImageIcon className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Hero Frame</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-[#1F1914] shadow-sm">
                    <Camera className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Swap Photo</span>
                  </span>
                </div>

                <div className="relative z-10 p-4 text-white">
                  <p className="line-clamp-1 text-sm font-semibold">
                    {currentPage.heroFrame.title}
                  </p>
                  <p className="text-xs text-white/80">
                    {currentPage.heroFrame.isExplicit
                      ? "Pinned hero selection"
                      : "Auto-selected fallback · tap to pin"}
                  </p>
                </div>
              </button>

              {/* Right col-span-6: 2x2 Showcase Frames */}
              <div className="grid grid-cols-2 gap-3 lg:col-span-6">
                {currentPage.showcaseFrames.map((frame, index) => (
                  <button
                    key={`${frame.placementKey}-${index}`}
                    type="button"
                    onClick={() => openPhotoSwapper(frame)}
                    className="bento-media group relative flex aspect-square w-full flex-col justify-between text-left"
                  >
                    {frame.imageUrl ? (
                      <Image
                        src={frame.imageUrl}
                        alt={frame.alt}
                        fill
                        sizes="(max-width: 1024px) 50vw, 25vw"
                        unoptimized
                        className="object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[var(--bg-card)] p-3 text-center text-xs text-[var(--ink-muted)]">
                        <Plus className="h-5 w-5 text-[var(--brand-gold)]" strokeWidth={1.75} />
                        <span>Add Showcase Photo</span>
                      </div>
                    )}

                    <div
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent"
                      aria-hidden="true"
                    />

                    <div className="relative z-10 flex w-full items-center justify-between gap-1 p-2.5">
                      <span className="mono-num rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
                        0{index + 1}
                      </span>
                      <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-medium text-[#1F1914] opacity-95 shadow-sm">
                        {frame.isExplicit ? "Pinned" : "Backfilled"}
                      </span>
                    </div>

                    <div className="relative z-10 p-2.5 text-white">
                      <p className="line-clamp-1 text-xs font-medium">{frame.title}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Inline Grouped Copy, Pricing & Availability Editor */}
          <form
            key={currentPage.slug}
            action={saveWebsitePageCopy}
            className="pass-card space-y-4"
          >
            <input type="hidden" name="redirectTo" value={`/admin/website?page=${currentPage.slug}`} />
            <input type="hidden" name="pageSlug" value={currentPage.slug} />
            {currentPage.productId ? (
              <input type="hidden" name="productId" value={currentPage.productId} />
            ) : null}
            <input
              type="hidden"
              name="startingPriceLabel"
              value={currentPage.startingPriceLabel}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="studio-h2">{currentPage.label} Copy & Pricing</h2>
                <p className="text-xs text-[var(--ink-secondary)]">
                  Updates live website copy, product starting prices, and lead-time guidance together.
                </p>
              </div>
              <span className="mono-num rounded-full bg-[var(--brand-gold-soft)] px-3 py-1 text-xs font-semibold text-[var(--brand-gold-deep)]">
                From {currentPage.startingPriceLabel}
              </span>
            </div>

            <div className="field-group">
              <div className="field-row sm:grid sm:grid-cols-2 sm:gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="field-starting-price" className="field-label">
                    {currentPage.slug === "home"
                      ? "Custom Cakes Starting Price ($)"
                      : `${currentPage.label} Starting Price ($)`}
                  </label>
                  <input
                    id="field-starting-price"
                    name="startingPrice"
                    type="number"
                    min={1}
                    step="1"
                    defaultValue={currentPage.startingPrice}
                    className="field-input tabular"
                  />
                </div>

                {currentPage.slug === "home" ? (
                  <div className="mt-3 space-y-1.5 sm:mt-0">
                    <label htmlFor="field-notice-tone" className="field-label">
                      Sitewide Availability Banner
                    </label>
                    <div className="flex items-center gap-3 pt-1">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--ink-primary)]">
                        <input
                          type="checkbox"
                          name="bookingNoticeEnabled"
                          defaultChecked={currentPage.bookingNoticeEnabled}
                          className="h-4 w-4 rounded accent-[var(--brand-gold)]"
                        />
                        <span>Show banner on site</span>
                      </label>
                      <select
                        id="field-notice-tone"
                        name="bookingNoticeTone"
                        defaultValue={currentPage.bookingNoticeTone ?? "limited"}
                        className="field-input !py-1.5"
                      >
                        <option value="limited">Limited dates</option>
                        <option value="info">General note</option>
                        <option value="closed">Booked / closed</option>
                      </select>
                    </div>
                    <input
                      type="hidden"
                      name="bookingNoticeTitle"
                      value={currentPage.bookingNoticeTitle ?? "Booking calendar update"}
                    />
                  </div>
                ) : (
                  <div className="mt-3 space-y-1.5 sm:mt-0">
                    <label htmlFor="field-lead-days" className="field-label">
                      Minimum Lead Time (days)
                    </label>
                    <input
                      id="field-lead-days"
                      name="minLeadTimeDays"
                      type="number"
                      min={0}
                      max={365}
                      defaultValue={currentPage.minLeadTimeDays}
                      className="field-input tabular"
                    />
                  </div>
                )}
              </div>

              <div className="field-row">
                <label htmlFor="field-availability-note" className="field-label">
                  Lead Time / Availability Notice
                </label>
                <input
                  id="field-availability-note"
                  name="availabilityNote"
                  type="text"
                  defaultValue={currentPage.availabilityNote}
                  className="field-input"
                  required
                />
              </div>

              <div className="field-row">
                <label htmlFor="field-headline" className="field-label">
                  Page Headline
                </label>
                <input
                  id="field-headline"
                  name="headline"
                  type="text"
                  defaultValue={currentPage.headline}
                  className="field-input"
                  required
                />
              </div>

              <div className="field-row">
                <label htmlFor="field-intro" className="field-label">
                  Page Intro
                </label>
                <textarea
                  id="field-intro"
                  name="intro"
                  rows={3}
                  defaultValue={currentPage.intro}
                  className="field-input"
                  required
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <p className="text-sm text-[var(--ink-secondary)]">
                Saving updates your live site right away.
              </p>
              <SubmitButton pendingLabel="Saving…" className="btn-island">
                <span className="btn-island-circle" aria-hidden="true">
                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                </span>
                <span>Save {currentPage.label} Changes</span>
              </SubmitButton>
            </div>
          </form>
        </section>
      ) : null}

      {/* =====================================================================
          SEGMENT 2: GOOGLE REVIEWS CURATOR & CAROUSEL
          ===================================================================== */}
      {activeView === "reviews" ? (
        <section className="space-y-5" aria-label="Google Reviews Curator">
          <div className="well-tray space-y-3">
            <div className="pass-card space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="studio-h2">Google Business Profile Reviews</h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        gbpConfigured
                          ? "bg-[var(--brand-sage-soft)] text-[var(--brand-sage)]"
                          : "bg-[var(--brand-gold-soft)] text-[var(--brand-gold-deep)]"
                      }`}
                    >
                      {gbpConfigured ? "API Connected" : "JSON Import Ready"}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {gbpLastSyncedAt
                      ? `Last synced ${formatDate(gbpLastSyncedAt)} · Full reviews stay preserved alongside compact carousel quotes.`
                      : "Sync your Google Business Profile or paste exported reviews JSON below."}
                  </p>
                </div>

                <form action={syncGbpReviewsAction}>
                  <input type="hidden" name="redirectTo" value="/admin/website?view=reviews" />
                  <SubmitButton pendingLabel="Syncing…" className="btn-island">
                    <span className="btn-island-circle" aria-hidden="true">
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                    </span>
                    <span>Sync Google Business Profile</span>
                  </SubmitButton>
                </form>
              </div>

              {/* Review Request Link used by CRM SMS button */}
              <form action={saveReviewRequestLinkAction} className="field-group">
                <input type="hidden" name="redirectTo" value="/admin/website?view=reviews" />
                <div className="field-row sm:flex-row sm:items-center">
                  <label htmlFor="review-request-url" className="field-label sm:w-56 shrink-0">
                    Google Review Link (for Client Texts)
                  </label>
                  <div className="flex flex-1 items-center gap-2">
                    <input
                      id="review-request-url"
                      name="reviewRequestUrl"
                      type="url"
                      defaultValue={gbpReviewRequestUrl}
                      placeholder="https://g.page/r/..."
                      className="field-input"
                    />
                    <SubmitButton pendingLabel="Saving…" className="btn-soft shrink-0">
                      Save Link
                    </SubmitButton>
                  </div>
                </div>
              </form>

              {/* Paste / Import JSON Helper while GBP API approval is pending */}
              <details className="group rounded-2xl border border-[color:var(--hairline)] bg-[var(--bg-inset)]">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm font-medium text-[var(--ink-secondary)] [&::-webkit-details-marker]:hidden">
                  <span>Paste / Import Google Reviews JSON (while API approval is pending)</span>
                  <ChevronDown
                    className="h-4 w-4 transition-transform group-open:rotate-180"
                    strokeWidth={1.75}
                  />
                </summary>
                <form
                  action={importGbpReviewsAction}
                  className="space-y-3 border-t border-[color:var(--hairline)] p-4"
                >
                  <input type="hidden" name="redirectTo" value="/admin/website?view=reviews" />
                  <label htmlFor="gbp-raw-json" className="field-label">
                    Paste Google Business Profile `reviews` JSON array or export payload
                  </label>
                  <textarea
                    id="gbp-raw-json"
                    name="rawJson"
                    rows={4}
                    placeholder='[{"reviewer":{"displayName":"Sarah J."},"starRating":"FIVE","comment":"Melissa made the dreamiest wedding cake!","createTime":"2026-10-01T18:00:00Z"}]'
                    className="field-input font-mono text-sm"
                    required
                  />
                  <div className="flex justify-end">
                    <SubmitButton pendingLabel="Importing…" className="btn-island">
                      Import & Match Reviews
                    </SubmitButton>
                  </div>
                </form>
              </details>
            </div>
          </div>

          {/* Synced GBP Reviews List */}
          {gbpReviews.length > 0 ? (
            <div className="space-y-3">
              <h3 className="studio-h2 px-1">
                Synced Google Reviews ({gbpReviews.length})
              </h3>
              <div className="grid grid-cols-1 gap-4">
                {gbpReviews.map((review) => (
                  <GbpReviewCard
                    key={review.reviewId}
                    review={review}
                    customers={customers}
                  />
                ))}
              </div>
            </div>
          ) : (
            <p className="pass-card py-6 text-center text-sm text-[var(--ink-secondary)]">No reviews yet.</p>
          )}

          {/* Existing Testimonials Carousel Items */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <h3 className="studio-h2">
                Website Carousel Quotes ({standaloneTestimonials.length})
              </h3>
            </div>

            <div className="grid grid-cols-1 gap-4">
              {standaloneTestimonials.map((item) => (
                <form
                  key={item.id}
                  action={saveWebsiteTestimonialAction}
                  className="pass-card space-y-3"
                >
                  <input type="hidden" name="redirectTo" value="/admin/website?view=reviews" />
                  <input type="hidden" name="testimonialId" value={item.id} />
                  <input
                    type="hidden"
                    name="isPublished"
                    value={item.isPublished ? "true" : "false"}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="studio-h3">{item.attributionName}</span>
                      <FiveStarSvgBadge rating={5} />
                      {item.isPublished ? (
                        <span className="rounded-full bg-[var(--brand-sage-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--brand-sage)]">
                          Published
                        </span>
                      ) : (
                        <span className="rounded-full bg-[var(--bg-inset)] px-2.5 py-0.5 text-xs text-[var(--ink-muted)]">
                          Hidden
                        </span>
                      )}
                    </div>

                    {item.customerId ? (
                      <Link
                        href={`/admin/studio?client=${encodeURIComponent(item.customerId)}`}
                        className="btn-soft !px-3 !py-1 text-xs"
                      >
                        <UserCheck
                          className="h-3.5 w-3.5 text-[var(--brand-gold-deep)]"
                          strokeWidth={1.75}
                        />
                        <span>{item.customerName ?? item.attributionName}</span>
                        <ArrowUpRight className="h-3 w-3 text-[var(--ink-muted)]" strokeWidth={1.75} />
                      </Link>
                    ) : null}
                  </div>

                  <div className="field-group">
                    <div className="field-row sm:grid sm:grid-cols-2 sm:gap-3">
                      <div className="space-y-1">
                        <label className="field-label" htmlFor={`t-name-${item.id}`}>
                          Client Name
                        </label>
                        <input
                          id={`t-name-${item.id}`}
                          name="attributionName"
                          defaultValue={item.attributionName}
                          className="field-input"
                          required
                        />
                      </div>
                      <div className="mt-2 space-y-1 sm:mt-0">
                        <label className="field-label" htmlFor={`t-role-${item.id}`}>
                          Celebration / Context
                        </label>
                        <input
                          id={`t-role-${item.id}`}
                          name="attributionRole"
                          defaultValue={item.attributionRole ?? ""}
                          placeholder="Wedding Cake · Farmington"
                          className="field-input"
                        />
                      </div>
                    </div>

                    <div className="field-row">
                      <label className="field-label" htmlFor={`t-quote-${item.id}`}>
                        Carousel Quote
                      </label>
                      <textarea
                        id={`t-quote-${item.id}`}
                        name="quote"
                        rows={2}
                        defaultValue={item.quote}
                        className="field-input !min-h-[4.25rem]"
                        required
                      />
                    </div>

                    <div className="field-row sm:flex-row sm:items-center sm:justify-between">
                      <label className="field-label" htmlFor={`t-client-${item.id}`}>
                        Linked CRM Client
                      </label>
                      <select
                        id={`t-client-${item.id}`}
                        name="customerId"
                        defaultValue={item.customerId ?? ""}
                        className="field-input sm:max-w-xs"
                      >
                        <option value="">Unlinked</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.fullName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <SubmitButton pendingLabel="Saving…" name="intent" value="save" className="btn-soft">
                      Save Changes
                    </SubmitButton>
                    {item.isPublished ? (
                      <SubmitButton pendingLabel="Saving…" name="intent" value="unpublish" className="btn-soft">
                        Unpublish
                      </SubmitButton>
                    ) : (
                      <SubmitButton pendingLabel="Saving…" name="intent" value="publish" className="btn-island">
                        Publish to Carousel
                      </SubmitButton>
                    )}
                  </div>
                </form>
              ))}
            </div>

            {/* Add New Quote Disclosure */}
            <details className="pass-card group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-[var(--ink-primary)] [&::-webkit-details-marker]:hidden">
                <span className="inline-flex items-center gap-2">
                  <Plus className="h-4 w-4 text-[var(--brand-gold-deep)]" strokeWidth={1.75} />
                  <span>Add Client Quote Manually</span>
                </span>
                <ChevronDown
                  className="h-4 w-4 text-[var(--ink-muted)] transition-transform group-open:rotate-180"
                  strokeWidth={1.75}
                />
              </summary>
              <form action={saveWebsiteTestimonialAction} className="mt-4 space-y-3">
                <input type="hidden" name="redirectTo" value="/admin/website?view=reviews" />
                <div className="field-group">
                  <div className="field-row sm:grid sm:grid-cols-2 sm:gap-3">
                    <div className="space-y-1">
                      <label className="field-label" htmlFor="new-t-name">
                        Client Name
                      </label>
                      <input
                        id="new-t-name"
                        name="attributionName"
                        placeholder="e.g. Camille R."
                        className="field-input"
                        required
                      />
                    </div>
                    <div className="mt-2 space-y-1 sm:mt-0">
                      <label className="field-label" htmlFor="new-t-role">
                        Celebration / Context
                      </label>
                      <input
                        id="new-t-role"
                        name="attributionRole"
                        placeholder="Custom Birthday Cake"
                        className="field-input"
                      />
                    </div>
                  </div>
                  <div className="field-row">
                    <label className="field-label" htmlFor="new-t-quote">
                      Carousel Quote
                    </label>
                    <textarea
                      id="new-t-quote"
                      name="quote"
                      rows={2}
                      placeholder="Short client praise for the homepage carousel..."
                      className="field-input"
                      required
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <SubmitButton pendingLabel="Publishing…" name="intent" value="publish" className="btn-island">
                    Publish Quote
                  </SubmitButton>
                </div>
              </form>
            </details>
          </div>
        </section>
      ) : null}

      {/* =====================================================================
          SEGMENT 3: FAQS & ADVANCED TOOLS
          ===================================================================== */}
      {activeView === "faqs" ? (
        <section className="space-y-5" aria-label="FAQs and Advanced Website Tools">
          {/* Quick Links to Full Advanced Tools */}
          <div className="well-tray">
            <div className="pass-card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="studio-h2">Full Library & Catalog Tools</h2>
                <p className="text-xs text-[var(--ink-secondary)]">
                  Jump to bulk photo categorization, full product rules, or brand story blocks anytime.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href="/admin/media" className="btn-soft">
                  <ImageIcon className="h-4 w-4 text-[var(--brand-gold-deep)]" strokeWidth={1.75} />
                  <span>Full Media Library</span>
                </Link>
                <Link href="/admin/products" className="btn-soft">
                  <Layers className="h-4 w-4 text-[var(--brand-gold-deep)]" strokeWidth={1.75} />
                  <span>Products & Capacity</span>
                </Link>
                <Link href="/admin/content" className="btn-soft">
                  <FileText className="h-4 w-4 text-[var(--brand-gold-deep)]" strokeWidth={1.75} />
                  <span>Brand & Story Blocks</span>
                </Link>
                <Link href="/admin/pricing" className="btn-soft">
                  <SlidersHorizontal
                    className="h-4 w-4 text-[var(--brand-gold-deep)]"
                    strokeWidth={1.75}
                  />
                  <span>Pricing Ranges</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Inline FAQ Editor */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="studio-h2">Public FAQ Answers ({faqs.length})</h2>
              <Link
                href="/faq"
                target="_blank"
                rel="noreferrer"
                className="btn-soft !px-3 !py-1 text-xs"
              >
                <span>View live FAQ page</span>
                <ExternalLink className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={1.75} />
              </Link>
            </div>

            <div className="space-y-3">
              {faqs.map((faq) => (
                <form key={faq.id} action={saveWebsiteFaqAction} className="pass-card space-y-3">
                  <input type="hidden" name="redirectTo" value="/admin/website?view=faqs" />
                  <input type="hidden" name="faqId" value={faq.id} />
                  <input type="hidden" name="displayOrder" value={faq.displayOrder} />

                  <div className="field-group">
                    <div className="field-row sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex-1 space-y-1">
                        <label htmlFor={`faq-q-${faq.id}`} className="field-label">
                          Question
                        </label>
                        <input
                          id={`faq-q-${faq.id}`}
                          name="question"
                          defaultValue={faq.question}
                          className="field-input font-medium"
                          required
                        />
                      </div>
                      <div className="mt-2 flex items-center gap-3 sm:mt-5 sm:w-56 sm:justify-end">
                        <input
                          name="categoryKey"
                          defaultValue={faq.categoryKey}
                          aria-label="FAQ Category"
                          className="field-input !w-28 text-xs"
                        />
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)]">
                          <input
                            type="checkbox"
                            name="isPublished"
                            defaultChecked={faq.isPublished}
                            className="h-4 w-4 rounded accent-[var(--brand-gold)]"
                          />
                          <span>Visible</span>
                        </label>
                      </div>
                    </div>

                    <div className="field-row">
                      <label htmlFor={`faq-a-${faq.id}`} className="field-label">
                        Answer
                      </label>
                      <textarea
                        id={`faq-a-${faq.id}`}
                        name="answer"
                        rows={3}
                        defaultValue={faq.answer}
                        className="field-input"
                        required
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <SubmitButton pendingLabel="Saving…" className="btn-soft">
                      Save Answer
                    </SubmitButton>
                  </div>
                </form>
              ))}
            </div>

            <details className="pass-card group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-[var(--ink-primary)] [&::-webkit-details-marker]:hidden">
                <span className="inline-flex items-center gap-2">
                  <HelpCircle
                    className="h-4 w-4 text-[var(--brand-gold-deep)]"
                    strokeWidth={1.75}
                  />
                  <span>Add New FAQ Item</span>
                </span>
                <ChevronDown
                  className="h-4 w-4 text-[var(--ink-muted)] transition-transform group-open:rotate-180"
                  strokeWidth={1.75}
                />
              </summary>
              <form action={saveWebsiteFaqAction} className="mt-4 space-y-3">
                <input type="hidden" name="redirectTo" value="/admin/website?view=faqs" />
                <input type="hidden" name="isPublished" value="true" />
                <input type="hidden" name="displayOrder" value={faqs.length * 10 + 10} />
                <div className="field-group">
                  <div className="field-row sm:grid sm:grid-cols-3 sm:gap-3">
                    <div className="space-y-1 sm:col-span-2">
                      <label htmlFor="new-faq-q" className="field-label">
                        Question
                      </label>
                      <input
                        id="new-faq-q"
                        name="question"
                        placeholder="How far ahead should I reserve my date?"
                        className="field-input"
                        required
                      />
                    </div>
                    <div className="mt-2 space-y-1 sm:mt-0">
                      <label htmlFor="new-faq-cat" className="field-label">
                        Topic
                      </label>
                      <input
                        id="new-faq-cat"
                        name="categoryKey"
                        defaultValue="ordering"
                        className="field-input"
                      />
                    </div>
                  </div>
                  <div className="field-row">
                    <label htmlFor="new-faq-a" className="field-label">
                      Answer
                    </label>
                    <textarea
                      id="new-faq-a"
                      name="answer"
                      rows={3}
                      placeholder="Write a calm, clear answer for clients..."
                      className="field-input"
                      required
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <SubmitButton pendingLabel="Publishing…" className="btn-island">
                    Publish FAQ
                  </SubmitButton>
                </div>
              </form>
            </details>
          </div>
        </section>
      ) : null}

      {/* =====================================================================
          NATIVE <dialog closedby="any"> VISUAL PHOTO SWAPPER
          ===================================================================== */}
      <dialog
        ref={swapDialogRef}
        closedby="any"
        onClose={() => setActiveSwapSlot(null)}
        className="studio-dialog"
        aria-label={activeSwapSlot ? `Swap ${activeSwapSlot.label}` : "Swap frame photo"}
      >
        {activeSwapSlot ? (
          <div className="flex flex-col">
            <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-[color:var(--hairline)] bg-[var(--bg-card)] px-5 py-4">
              <div>
                <h2 className="studio-h2">
                  {currentPage.label} · {activeSwapSlot.label}
                </h2>
                <p className="text-xs text-[var(--ink-secondary)]">
                  Upload a fresh photo from your iPhone or tap an existing bakery photo below.
                </p>
              </div>
              <button
                type="button"
                onClick={closePhotoSwapper}
                className="btn-soft !h-11 !min-h-11 !w-11 !p-0"
                aria-label="Close photo swapper"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="space-y-5 p-5">
              {/* Direct iPhone Camera-Roll Upload */}
              <form
                action={uploadAndAssignWebsiteSlot}
                className="well-tray space-y-3 !p-3.5"
              >
                <input
                  type="hidden"
                  name="redirectTo"
                  value={`/admin/website?page=${currentPage.slug}`}
                />
                <input type="hidden" name="pageSlug" value={currentPage.slug} />
                <input
                  type="hidden"
                  name="placementKey"
                  value={activeSwapSlot.placementKey}
                />
                <input type="hidden" name="slotIndex" value={activeSwapSlot.slotIndex} />
                {currentPage.categoryId ? (
                  <input type="hidden" name="categoryId" value={currentPage.categoryId} />
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="studio-h3">Upload from Camera Roll</p>
                    <p className="text-xs text-[var(--ink-secondary)]">
                      JPG, PNG, or WebP · Places directly into this {activeSwapSlot.label.toLowerCase()}.
                    </p>
                  </div>
                  <label className="btn-soft cursor-pointer">
                    <Upload className="h-4 w-4 text-[var(--brand-gold-deep)]" strokeWidth={1.75} />
                    <span>{uploadFileName ? "Change Photo" : "Choose Photo"}</span>
                    <input
                      type="file"
                      name="image"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      className="sr-only"
                      onChange={(e) =>
                        setUploadFileName(e.target.files?.[0]?.name ?? "")
                      }
                      required
                    />
                  </label>
                </div>

                {uploadFileName ? (
                  <div className="space-y-2.5 pt-1">
                    <p className="truncate text-xs font-medium text-[var(--brand-sage)]">
                      Selected: {uploadFileName}
                    </p>
                    <div className="field-group">
                      <div className="field-row">
                        <label htmlFor="swap-upload-caption" className="field-label">
                          Photo Caption / Title (optional)
                        </label>
                        <input
                          id="swap-upload-caption"
                          name="caption"
                          type="text"
                          placeholder={`e.g. ${currentPage.label} centerpiece`}
                          className="field-input"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <SubmitButton pendingLabel="Uploading…" className="btn-island">
                        <span className="btn-island-circle" aria-hidden="true">
                          <Check className="h-3.5 w-3.5" strokeWidth={2} />
                        </span>
                        <span>Upload & Place in Frame</span>
                      </SubmitButton>
                    </div>
                  </div>
                ) : null}
              </form>

              {/* Existing Media Assets Picker */}
              <div className="space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                      strokeWidth={1.75}
                    />
                    <input
                      type="search"
                      aria-label="Search uploaded photos"
                      value={swapSearch}
                      onChange={(e) => setSwapSearch(e.target.value)}
                      placeholder="Search uploaded photos..."
                      className="field-input !pl-9"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSwapCategoryFilter("all")}
                    className={
                      swapCategoryFilter === "all"
                        ? "btn-island !px-3 !py-1 text-xs"
                        : "btn-soft !px-3 !py-1 text-xs"
                    }
                  >
                    All Photos ({websiteAssets.length})
                  </button>
                  {categories
                    .filter((cat) => cat.slug !== "celebration")
                    .map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSwapCategoryFilter(cat.id)}
                        className={
                          swapCategoryFilter === cat.id
                            ? "btn-island !px-3 !py-1 text-xs"
                            : "btn-soft !px-3 !py-1 text-xs"
                        }
                      >
                        {cat.name}
                      </button>
                    ))}
                </div>

                {filteredSwapAssets.length > 0 ? (
                  <div className="grid max-h-[42dvh] grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3">
                    {filteredSwapAssets.map((asset) => {
                      const isCurrentAsset = activeSwapSlot.assetId === asset.id;
                      const isPicked = pickedAssetId === asset.id;
                      return (
                          <button
                            key={asset.id}
                            type="button"
                            aria-pressed={isPicked}
                            onClick={() => setPickedAssetId(asset.id)}
                            className={`bento-media relative aspect-square w-full text-left ${
                              isPicked
                                ? "ring-4 ring-[var(--brand-gold)]"
                                : isCurrentAsset
                                  ? "ring-2 ring-[var(--hairline)]"
                                  : ""
                            }`}
                          >
                            {asset.previewUrl ? (
                              <Image
                                src={asset.previewUrl}
                                alt={asset.altText || asset.caption || asset.filename}
                                fill
                                sizes="200px"
                                unoptimized
                                className="object-cover"
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center text-xs text-[var(--ink-muted)]">
                                {asset.filename}
                              </div>
                            )}
                            <div
                              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent"
                              aria-hidden="true"
                            />
                            {isPicked ? (
                              <span className="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--brand-gold)] text-[#1F1914]">
                                <Check className="h-3.5 w-3.5" strokeWidth={2.25} />
                              </span>
                            ) : null}
                            <span className="absolute bottom-2 left-2 right-2 truncate text-xs font-medium text-white">
                              {isCurrentAsset ? "Now on site · " : ""}
                              {asset.caption || asset.filename}
                            </span>
                          </button>
                      );
                    })}
                  </div>
                ) : null}
                {filteredSwapAssets.length > 0 ? (
                  <form
                    action={assignWebsiteBentoSlot}
                    className="sticky bottom-0 space-y-2 border-t border-[color:var(--hairline)] bg-[var(--bg-card)] pt-3"
                  >
                    <input type="hidden" name="redirectTo" value={`/admin/website?page=${currentPage.slug}`} />
                    <input type="hidden" name="pageSlug" value={currentPage.slug} />
                    <input type="hidden" name="placementKey" value={activeSwapSlot.placementKey} />
                    <input type="hidden" name="slotIndex" value={activeSwapSlot.slotIndex} />
                    <input type="hidden" name="mediaAssetId" value={pickedAssetId ?? ""} />
                    <p className="text-sm text-[var(--ink-secondary)]">
                      Nothing changes until you tap Use this photo.
                    </p>
                    <SubmitButton
                      pendingLabel="Saving…"
                      disabled={!pickedAssetId || pickedAssetId === activeSwapSlot.assetId}
                      className="btn-island w-full justify-center"
                    >
                      <span className="btn-island-circle" aria-hidden="true">
                        <Check className="h-3.5 w-3.5" strokeWidth={2} />
                      </span>
                      <span>Use this photo</span>
                    </SubmitButton>
                  </form>
                ) : (
                  <p className="rounded-2xl border border-[color:var(--hairline)] bg-[var(--bg-inset)] py-8 text-center text-sm text-[var(--ink-muted)]">
                    No photos match that filter. Try “All Photos” or upload a new image above.
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}
