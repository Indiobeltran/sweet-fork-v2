import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import type { Json, TablesInsert } from "@/types/supabase.generated";

export const GBP_SYNCED_REVIEWS_SETTING_KEY = "gbp.synced-reviews";

const GBP_ENV_KEYS = [
  "GBP_ACCOUNT_ID",
  "GBP_LOCATION_ID",
  "GBP_CLIENT_ID",
  "GBP_CLIENT_SECRET",
  "GBP_REFRESH_TOKEN",
] as const;

const PLACES_ENV_KEYS = [
  "GOOGLE_PLACES_API_KEY",
  "GOOGLE_PLACES_PLACE_ID",
] as const;

const BAKERY_SIGNAL_TERMS = [
  "cake",
  "wedding",
  "buttercream",
  "macaron",
  "cookie",
  "cupcake",
  "flavor",
  "delicious",
  "beautiful",
  "gorgeous",
  "incredible",
  "amazing",
  "melissa",
  "sweet fork",
  "recommend",
  "guest",
  "detail",
  "fresh",
  "moist",
  "custom",
];

const PRODUCT_KEYWORD_GROUPS: Array<{
  canonical: string;
  terms: string[];
}> = [
  { canonical: "wedding", terms: ["wedding", "tiered", "bride", "bridal", "reception"] },
  { canonical: "custom-cake", terms: ["birthday", "cake", "buttercream", "shower", "smash", "tier"] },
  { canonical: "macarons", terms: ["macaron", "macarons", "french macaron"] },
  { canonical: "sugar-cookies", terms: ["cookie", "cookies", "sugar cookie", "royal icing", "decorated cookie"] },
  { canonical: "cupcakes", terms: ["cupcake", "cupcakes"] },
  { canonical: "diy-kit", terms: ["diy", "cookie kit", "decorating kit"] },
];

const FLAVOR_KEYWORDS = [
  "lemon",
  "raspberry",
  "strawberry",
  "chocolate",
  "vanilla",
  "red velvet",
  "almond",
  "funfetti",
  "carrot",
  "coconut",
  "pistachio",
  "salted caramel",
  "espresso",
  "elderflower",
];

export type MatchConfidence = "high" | "medium" | "low" | "none";

export type CustomerReviewMatch = {
  confidence: MatchConfidence;
  customerId: string | null;
  customerName: string | null;
  orderId: string | null;
  orderSummary: string | null;
};

export type MatchableCustomer = {
  email?: string | null;
  fullName?: string;
  full_name?: string;
  id: string;
  lastOrderAt?: string | null;
  last_order_at?: string | null;
  notes?: string | null;
};

export type MatchableOrderItem = {
  flavorNotes?: string | null;
  flavor_notes?: string | null;
  productLabel?: string | null;
  product_label?: string | null;
  productType?: string | null;
  product_type?: string | null;
};

export type MatchableOrder = {
  customerId?: string | null;
  customer_id?: string | null;
  eventDate?: string | null;
  event_date?: string | null;
  eventType?: string | null;
  event_type?: string | null;
  id: string;
  internalSummary?: string | null;
  internal_summary?: string | null;
  items?: MatchableOrderItem[] | null;
  order_items?: MatchableOrderItem[] | null;
};

export type MatchableReviewInput = {
  comment?: string | null;
  createTime?: string | null;
  displayName?: string | null;
  fullText?: string | null;
  reviewer?: {
    displayName?: string | null;
    profilePhotoUrl?: string | null;
  } | null;
  reviewerName?: string | null;
  updateTime?: string | null;
};

export type SyncedGbpReview = {
  carouselExcerpt: string;
  comment: string;
  createTime: string;
  customerId: string | null;
  customerName: string | null;
  excerptEdited: boolean;
  matchConfidence: MatchConfidence;
  orderId: string | null;
  orderSummary: string | null;
  publishedTestimonialId: string | null;
  reviewId: string;
  reviewerName: string;
  reviewerPhotoUrl: string | null;
  starRating: number;
  syncedAt: string;
  updateTime: string;
};

export type SyncedGbpReviewsPayload = {
  lastSyncedAt: string | null;
  reviewRequestUrl: string | null;
  reviews: SyncedGbpReview[];
};

type AdminSupabaseLike = ReturnType<typeof createAdminClient>;

export type GbpOperationOptions = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: Date;
  supabase?: AdminSupabaseLike;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function isGbpOauthConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return GBP_ENV_KEYS.every((key) => Boolean(getTrimmedString(env[key])));
}

export function isPlacesConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return PLACES_ENV_KEYS.every((key) => Boolean(getTrimmedString(env[key])));
}

export function isGbpConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return isPlacesConfigured(env) || isGbpOauthConfigured(env);
}

function stripTranslateMarkers(text: string): string {
  const translatedSplit = text.split(/\(Translated by Google\)/i);
  if (translatedSplit.length > 1) {
    const afterMarker = translatedSplit[1]?.split(/\(Original\)/i)[0]?.trim();
    if (afterMarker) {
      return afterMarker;
    }
  }

  return text.replace(/\(Original\)[\s\S]*$/i, "").trim();
}

function scoreSentenceSignal(sentence: string): number {
  const lower = sentence.toLowerCase();
  let score = 0;

  for (const term of BAKERY_SIGNAL_TERMS) {
    if (lower.includes(term)) {
      score += 3;
    }
  }

  if (sentence.length >= 45 && sentence.length <= 150) {
    score += 4;
  } else if (sentence.length >= 25) {
    score += 2;
  }

  return score;
}

function truncateAtClauseOrWord(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }

  const budget = Math.max(12, maxChars - 1);
  const clauseDelimiters = [" — ", " – ", "; ", " - ", ", and ", ", but ", ", so ", ", "];

  let bestClauseCut = -1;
  for (const delimiter of clauseDelimiters) {
    let searchFrom = 0;
    while (searchFrom < budget) {
      const idx = text.indexOf(delimiter, searchFrom);
      if (idx === -1 || idx > budget) {
        break;
      }
      if (idx >= Math.floor(budget * 0.48) && idx > bestClauseCut) {
        bestClauseCut = idx;
      }
      searchFrom = idx + delimiter.length;
    }
  }

  if (bestClauseCut > 0) {
    const cleanClause = text
      .slice(0, bestClauseCut)
      .replace(/[,;:\s-]+$/, "")
      .trim();
    if (cleanClause.length > 0) {
      return `${cleanClause}…`;
    }
  }

  const slice = text.slice(0, budget);
  const lastSpace = slice.lastIndexOf(" ");
  const wordBoundary = lastSpace >= Math.floor(budget * 0.5) ? slice.slice(0, lastSpace) : slice;
  const cleaned = wordBoundary.replace(/[,;:\s-]+$/, "").trim();

  return `${cleaned}…`;
}

export function compressReviewToCarouselExcerpt(
  fullText: string,
  maxChars = 155,
): string {
  const normalized = stripTranslateMarkers(fullText).replace(/\s+/g, " ").trim();

  if (!normalized || maxChars <= 0) {
    return "";
  }

  if (normalized.length <= maxChars) {
    return normalized;
  }

  const sentences = normalized
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (sentences.length > 1) {
    let combined = "";
    for (const sentence of sentences) {
      const candidate = combined ? `${combined} ${sentence}` : sentence;
      if (candidate.length <= maxChars) {
        combined = candidate;
      } else {
        break;
      }
    }

    if (combined.length >= 36) {
      return combined;
    }

    const fittingSentences = sentences.filter((sentence) => sentence.length <= maxChars);
    if (fittingSentences.length > 0) {
      const bestSentence = [...fittingSentences].sort(
        (left, right) => scoreSentenceSignal(right) - scoreSentenceSignal(left),
      )[0];
      if (bestSentence && bestSentence.length >= 24) {
        return bestSentence;
      }
    }
  }

  return truncateAtClauseOrWord(sentences[0] ?? normalized, maxChars);
}

function normalizeNameTokens(rawName: string): string[] {
  return rawName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function parseTimestampMs(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }

  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value.trim())
    ? `${value.trim()}T12:00:00.000Z`
    : value.trim();
  const parsed = Date.parse(normalized);

  return Number.isFinite(parsed) ? parsed : null;
}

function buildOrderSummary(order: MatchableOrder): string {
  const eventType = getTrimmedString(order.eventType ?? order.event_type);
  const eventDate = getTrimmedString(order.eventDate ?? order.event_date);
  const items = order.items ?? order.order_items ?? [];
  const primaryProduct = items
    .map((item) => getTrimmedString(item.productLabel ?? item.product_label ?? item.productType ?? item.product_type))
    .find(Boolean);
  const summaryFallback = getTrimmedString(order.internalSummary ?? order.internal_summary);

  const parts = [
    eventType
      ? eventType.charAt(0).toUpperCase() + eventType.slice(1)
      : null,
    primaryProduct ?? summaryFallback,
    eventDate,
  ].filter(Boolean);

  return parts.join(" · ") || `Order ${order.id.slice(0, 8)}`;
}

function computeOrderSignalScore(
  order: MatchableOrder,
  reviewTextLower: string,
  reviewTimestampMs: number | null,
): number {
  let score = 0;

  const eventDateMs = parseTimestampMs(order.eventDate ?? order.event_date);
  if (reviewTimestampMs !== null && eventDateMs !== null) {
    const daysAfterEvent = (reviewTimestampMs - eventDateMs) / (1000 * 60 * 60 * 24);
    if (daysAfterEvent >= -2 && daysAfterEvent <= 45) {
      score += 25;
    } else if (daysAfterEvent > 45 && daysAfterEvent <= 180) {
      score += 15;
    } else if (daysAfterEvent > 180 && daysAfterEvent <= 365) {
      score += 6;
    }
  }

  if (!reviewTextLower) {
    return score;
  }

  const items = order.items ?? order.order_items ?? [];
  const orderCorpus = [
    order.eventType ?? order.event_type ?? "",
    order.internalSummary ?? order.internal_summary ?? "",
    ...items.flatMap((item) => [
      item.productType ?? item.product_type ?? "",
      item.productLabel ?? item.product_label ?? "",
      item.flavorNotes ?? item.flavor_notes ?? "",
    ]),
  ]
    .join(" ")
    .toLowerCase();

  let matchedProductGroup = false;
  for (const group of PRODUCT_KEYWORD_GROUPS) {
    const inReview = group.terms.some((term) => reviewTextLower.includes(term));
    const inOrder =
      orderCorpus.includes(group.canonical) ||
      group.terms.some((term) => orderCorpus.includes(term));
    if (inReview && inOrder) {
      matchedProductGroup = true;
      break;
    }
  }

  if (matchedProductGroup) {
    score += 15;
  }

  const matchedFlavor = FLAVOR_KEYWORDS.some(
    (flavor) => reviewTextLower.includes(flavor) && orderCorpus.includes(flavor),
  );
  if (matchedFlavor) {
    score += 12;
  }

  return score;
}

export function matchReviewToCustomer(
  review: MatchableReviewInput,
  customers: MatchableCustomer[],
  orders: MatchableOrder[],
): CustomerReviewMatch {
  const reviewerDisplayName =
    getTrimmedString(review.displayName) ??
    getTrimmedString(review.reviewerName) ??
    getTrimmedString(review.reviewer?.displayName);

  if (!reviewerDisplayName || customers.length === 0) {
    return {
      confidence: "none",
      customerId: null,
      customerName: null,
      orderId: null,
      orderSummary: null,
    };
  }

  const reviewerTokens = normalizeNameTokens(reviewerDisplayName);
  if (reviewerTokens.length === 0) {
    return {
      confidence: "none",
      customerId: null,
      customerName: null,
      orderId: null,
      orderSummary: null,
    };
  }

  const reviewTextLower = (
    getTrimmedString(review.comment) ??
    getTrimmedString(review.fullText) ??
    ""
  ).toLowerCase();
  const reviewTimestampMs = parseTimestampMs(review.createTime ?? review.updateTime);

  const firstNameCounts = new Map<string, number>();
  for (const customer of customers) {
    const tokens = normalizeNameTokens(customer.fullName ?? customer.full_name ?? "");
    if (tokens[0]) {
      firstNameCounts.set(tokens[0], (firstNameCounts.get(tokens[0]) ?? 0) + 1);
    }
  }

  let bestScore = 0;
  let bestCustomer: { id: string; name: string } | null = null;
  let bestOrder: MatchableOrder | null = null;

  for (const customer of customers) {
    const customerName = getTrimmedString(customer.fullName ?? customer.full_name);
    if (!customerName) {
      continue;
    }

    const customerTokens = normalizeNameTokens(customerName);
    if (customerTokens.length === 0) {
      continue;
    }

    const reviewerFirst = reviewerTokens[0];
    const customerFirst = customerTokens[0];
    if (reviewerFirst !== customerFirst) {
      continue;
    }

    let nameScore = 0;
    const reviewerLast = reviewerTokens.length > 1 ? reviewerTokens[reviewerTokens.length - 1] : null;
    const customerLast = customerTokens.length > 1 ? customerTokens[customerTokens.length - 1] : null;

    if (reviewerTokens.join(" ") === customerTokens.join(" ")) {
      nameScore = 65;
    } else if (reviewerLast && customerLast && reviewerLast === customerLast) {
      nameScore = 60;
    } else if (
      reviewerLast &&
      customerLast &&
      reviewerLast.length === 1 &&
      customerLast.startsWith(reviewerLast)
    ) {
      nameScore = 46;
    } else if (
      reviewerLast &&
      customerLast &&
      customerLast.length === 1 &&
      reviewerLast.startsWith(customerLast)
    ) {
      nameScore = 42;
    } else if (!reviewerLast) {
      const isUniqueFirst = (firstNameCounts.get(reviewerFirst) ?? 0) === 1;
      nameScore = isUniqueFirst ? 32 : 20;
    } else {
      // Different last name on record (e.g. maiden/married name mismatch -> require strong order signal)
      nameScore = 12;
    }

    const customerOrders = orders.filter(
      (order) => (order.customerId ?? order.customer_id) === customer.id,
    );

    let topOrderScore = 0;
    let topOrder: MatchableOrder | null = null;

    for (const order of customerOrders) {
      const orderScore = computeOrderSignalScore(order, reviewTextLower, reviewTimestampMs);
      if (orderScore >= topOrderScore) {
        topOrderScore = orderScore;
        topOrder = order;
      }
    }

    if (customerOrders.length === 0) {
      const lastOrderMs = parseTimestampMs(customer.lastOrderAt ?? customer.last_order_at);
      if (reviewTimestampMs !== null && lastOrderMs !== null) {
        const days = (reviewTimestampMs - lastOrderMs) / (1000 * 60 * 60 * 24);
        if (days >= -2 && days <= 60) {
          topOrderScore += 18;
        }
      }
    }

    const customerNotesLower = (customer.notes ?? "").toLowerCase();
    if (
      reviewTextLower &&
      customerNotesLower &&
      FLAVOR_KEYWORDS.some(
        (flavor) => reviewTextLower.includes(flavor) && customerNotesLower.includes(flavor),
      )
    ) {
      topOrderScore += 8;
    }

    const totalScore = nameScore + topOrderScore;
    if (nameScore < 20 && topOrderScore < 30) {
      continue;
    }

    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestCustomer = { id: customer.id, name: customerName };
      bestOrder = topOrder;
    }
  }

  if (!bestCustomer || bestScore < 30) {
    return {
      confidence: "none",
      customerId: null,
      customerName: null,
      orderId: null,
      orderSummary: null,
    };
  }

  const confidence: MatchConfidence =
    bestScore >= 65 ? "high" : bestScore >= 45 ? "medium" : "low";

  return {
    confidence,
    customerId: bestCustomer.id,
    customerName: bestCustomer.name,
    orderId: bestOrder?.id ?? null,
    orderSummary: bestOrder ? buildOrderSummary(bestOrder) : null,
  };
}

/** The public carousel byline for a published Google review, using its real star rating. */
export function buildGbpAttributionRole(starRating: number, orderSummary?: string | null) {
  const label = `${parseStarRating(starRating)}-Star Google Review`;
  return orderSummary ? `${label} · ${orderSummary.split(" · ")[0]}` : label;
}

function parseStarRating(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.min(5, Math.max(1, Math.round(raw)));
  }

  if (typeof raw === "string") {
    const normalized = raw.trim().toUpperCase();
    switch (normalized) {
      case "FIVE":
      case "5":
        return 5;
      case "FOUR":
      case "4":
        return 4;
      case "THREE":
      case "3":
        return 3;
      case "TWO":
      case "2":
        return 2;
      case "ONE":
      case "1":
        return 1;
      default:
        return 5;
    }
  }

  return 5;
}

type NormalizedRawGbpReview = {
  comment: string;
  createTime: string;
  reviewId: string;
  reviewerName: string;
  reviewerPhotoUrl: string | null;
  starRating: number;
  updateTime: string;
};

function normalizeIncomingReview(raw: unknown, index: number, fallbackIso: string): NormalizedRawGbpReview | null {
  if (!isRecord(raw)) {
    return null;
  }

  const reviewerRecord = isRecord(raw.reviewer) ? raw.reviewer : null;
  const authorAttributionRecord = isRecord(raw.authorAttribution)
    ? raw.authorAttribution
    : null;
  const textRecord = isRecord(raw.text) ? raw.text : null;
  const originalTextRecord = isRecord(raw.originalText) ? raw.originalText : null;

  const reviewerName =
    getTrimmedString(reviewerRecord?.displayName) ??
    getTrimmedString(authorAttributionRecord?.displayName) ??
    getTrimmedString(raw.reviewerName) ??
    getTrimmedString(raw.displayName) ??
    getTrimmedString(raw.author_name) ??
    getTrimmedString(raw.author) ??
    getTrimmedString(
      raw.name &&
        !String(raw.name).includes("accounts/") &&
        !String(raw.name).includes("places/")
        ? raw.name
        : null,
    );

  const comment =
    getTrimmedString(raw.comment) ??
    getTrimmedString(textRecord?.text) ??
    getTrimmedString(originalTextRecord?.text) ??
    getTrimmedString(raw.text) ??
    getTrimmedString(raw.quote) ??
    getTrimmedString(raw.fullText) ??
    "";

  if (!reviewerName && !comment) {
    return null;
  }

  const resourceName = getTrimmedString(raw.name);
  const resourceSuffix =
    resourceName && resourceName.includes("/reviews/")
      ? resourceName.split("/reviews/").pop() ?? null
      : null;

  const createTime =
    getTrimmedString(raw.createTime) ??
    getTrimmedString(raw.publishTime) ??
    getTrimmedString(raw.createdAt) ??
    getTrimmedString(raw.date) ??
    fallbackIso;
  const updateTime =
    getTrimmedString(raw.updateTime) ??
    getTrimmedString(raw.publishTime) ??
    getTrimmedString(raw.updatedAt) ??
    createTime;

  const deterministicSlug = `${(reviewerName ?? "guest")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}-${createTime.slice(0, 10)}-${index}`;

  const reviewId =
    getTrimmedString(raw.reviewId) ??
    resourceSuffix ??
    getTrimmedString(raw.id) ??
    deterministicSlug;

  return {
    comment,
    createTime,
    reviewId,
    reviewerName: reviewerName ?? "Google Reviewer",
    reviewerPhotoUrl:
      getTrimmedString(reviewerRecord?.profilePhotoUrl) ??
      getTrimmedString(authorAttributionRecord?.photoUri) ??
      getTrimmedString(raw.reviewerPhotoUrl) ??
      getTrimmedString(raw.profile_photo_url) ??
      null,
    starRating: parseStarRating(raw.starRating ?? raw.rating ?? raw.stars ?? 5),
    updateTime,
  };
}

function parseStoredGbpPayload(valueJson: Json | null | undefined): SyncedGbpReviewsPayload {
  if (!isRecord(valueJson)) {
    return {
      lastSyncedAt: null,
      reviewRequestUrl: null,
      reviews: [],
    };
  }

  const rawReviews: unknown[] = Array.isArray(valueJson.reviews)
    ? (valueJson.reviews as unknown[])
    : [];
  const reviews: SyncedGbpReview[] = rawReviews
    .filter(isRecord)
    .map((entry) => {
      const comment = getTrimmedString(entry.comment) ?? "";
      const carouselExcerpt =
        getTrimmedString(entry.carouselExcerpt) ?? compressReviewToCarouselExcerpt(comment);
      const confidenceRaw = getTrimmedString(entry.matchConfidence);
      const matchConfidence: MatchConfidence =
        confidenceRaw === "high" || confidenceRaw === "medium" || confidenceRaw === "low"
          ? confidenceRaw
          : "none";

      return {
        carouselExcerpt,
        comment,
        createTime: getTrimmedString(entry.createTime) ?? new Date(0).toISOString(),
        customerId: getTrimmedString(entry.customerId),
        customerName: getTrimmedString(entry.customerName),
        excerptEdited: entry.excerptEdited === true,
        matchConfidence,
        orderId: getTrimmedString(entry.orderId),
        orderSummary: getTrimmedString(entry.orderSummary),
        publishedTestimonialId: getTrimmedString(entry.publishedTestimonialId),
        reviewId: getTrimmedString(entry.reviewId) ?? "",
        reviewerName: getTrimmedString(entry.reviewerName) ?? "Google Reviewer",
        reviewerPhotoUrl: getTrimmedString(entry.reviewerPhotoUrl),
        starRating: parseStarRating(entry.starRating ?? 5),
        syncedAt: getTrimmedString(entry.syncedAt) ?? new Date(0).toISOString(),
        updateTime: getTrimmedString(entry.updateTime) ?? new Date(0).toISOString(),
      };
    })
    .filter((entry) => entry.reviewId.length > 0);

  return {
    lastSyncedAt: getTrimmedString(valueJson.lastSyncedAt),
    reviewRequestUrl: getTrimmedString(valueJson.reviewRequestUrl),
    reviews,
  };
}

async function loadCrmMatchingContext(supabase: AdminSupabaseLike) {
  const [
    { data: settingRow },
    { data: customerRows },
    { data: orderRows },
    { data: testimonialRows },
  ] = await Promise.all([
    supabase
      .from("site_settings")
      .select("value_json")
      .eq("setting_key", GBP_SYNCED_REVIEWS_SETTING_KEY)
      .maybeSingle(),
    supabase
      .from("customers")
      .select("id, full_name, email, last_order_at, notes"),
    supabase
      .from("orders")
      .select(
        "id, customer_id, event_date, event_type, internal_summary, order_items(product_type, product_label, flavor_notes)",
      ),
    supabase
      .from("testimonials")
      .select("id, attribution_name, customer_id, quote, is_published, source_label"),
  ]);

  return {
    customers: (customerRows ?? []) as MatchableCustomer[],
    existingPayload: parseStoredGbpPayload(settingRow?.value_json ?? null),
    orders: (orderRows ?? []) as MatchableOrder[],
    testimonials: (testimonialRows ?? []) as Array<{
      attribution_name: string;
      customer_id: string | null;
      id: string;
      is_published: boolean;
      quote: string;
      source_label: string | null;
    }>,
  };
}

async function persistSyncedGbpPayload(
  supabase: AdminSupabaseLike,
  payload: SyncedGbpReviewsPayload,
) {
  const row: TablesInsert<"site_settings"> = {
    category_key: "marketing",
    description:
      "Synced Google Business Profile reviews, curated carousel excerpts, and CRM client links.",
    is_public: false,
    label: "Google Business Profile reviews",
    setting_key: GBP_SYNCED_REVIEWS_SETTING_KEY,
    value_json: payload as unknown as Json,
  };

  const { error } = await supabase
    .from("site_settings")
    .upsert(row, { onConflict: "setting_key" });

  if (error) {
    throw error;
  }
}

function mergeNormalizedReviewsWithCrm({
  customers,
  existingPayload,
  incoming,
  nowIso,
  orders,
  testimonials,
}: {
  customers: MatchableCustomer[];
  existingPayload: SyncedGbpReviewsPayload;
  incoming: NormalizedRawGbpReview[];
  nowIso: string;
  orders: MatchableOrder[];
  testimonials: Array<{
    attribution_name: string;
    customer_id: string | null;
    id: string;
    is_published: boolean;
    quote: string;
    source_label: string | null;
  }>;
}): SyncedGbpReviewsPayload {
  const mergedById = new Map<string, SyncedGbpReview>(
    existingPayload.reviews.map((review) => [review.reviewId, review]),
  );

  for (const item of incoming) {
    const previous = mergedById.get(item.reviewId);
    const autoMatch = matchReviewToCustomer(
      {
        comment: item.comment,
        createTime: item.createTime,
        displayName: item.reviewerName,
        updateTime: item.updateTime,
      },
      customers,
      orders,
    );

    const customerId = previous?.customerId ?? autoMatch.customerId;
    const customerRecord = customerId
      ? customers.find((c) => c.id === customerId)
      : null;
    const customerName =
      previous?.customerName ??
      (customerRecord
        ? getTrimmedString(customerRecord.fullName ?? customerRecord.full_name)
        : autoMatch.customerName);

    const carouselExcerpt =
      previous?.excerptEdited && previous.carouselExcerpt
        ? previous.carouselExcerpt
        : compressReviewToCarouselExcerpt(item.comment);

    const linkedTestimonial =
      (previous?.publishedTestimonialId
        ? testimonials.find((t) => t.id === previous.publishedTestimonialId)
        : null) ??
      testimonials.find(
        (t) =>
          t.is_published &&
          ((customerId && t.customer_id === customerId) ||
            t.attribution_name.toLowerCase() === item.reviewerName.toLowerCase()),
      );

    mergedById.set(item.reviewId, {
      carouselExcerpt,
      comment: item.comment,
      createTime: item.createTime,
      customerId,
      customerName: customerName ?? null,
      excerptEdited: previous?.excerptEdited ?? false,
      matchConfidence: previous?.customerId ? previous.matchConfidence : autoMatch.confidence,
      orderId: previous?.orderId ?? autoMatch.orderId,
      orderSummary: previous?.orderSummary ?? autoMatch.orderSummary,
      publishedTestimonialId: linkedTestimonial?.id ?? null,
      reviewId: item.reviewId,
      reviewerName: item.reviewerName,
      reviewerPhotoUrl: item.reviewerPhotoUrl ?? previous?.reviewerPhotoUrl ?? null,
      starRating: item.starRating,
      syncedAt: nowIso,
      updateTime: item.updateTime,
    });
  }

  const sortedReviews = Array.from(mergedById.values()).sort((left, right) =>
    right.createTime.localeCompare(left.createTime),
  );

  return {
    lastSyncedAt: nowIso,
    reviewRequestUrl: existingPayload.reviewRequestUrl,
    reviews: sortedReviews,
  };
}

async function fetchGbpAccessToken(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
): Promise<string> {
  const clientId = getTrimmedString(env.GBP_CLIENT_ID);
  const clientSecret = getTrimmedString(env.GBP_CLIENT_SECRET);
  const refreshToken = getTrimmedString(env.GBP_REFRESH_TOKEN);

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Google Business Profile OAuth credentials are not configured.");
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    body: body.toString(),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`GBP OAuth token refresh failed with status ${response.status}.`);
  }

  const json = (await response.json()) as unknown;
  const accessToken = isRecord(json) ? getTrimmedString(json.access_token) : null;

  if (!accessToken) {
    throw new Error("GBP OAuth token response did not include an access_token.");
  }

  return accessToken;
}

function normalizeResourceSegment(value: string, prefix: string): string {
  const trimmed = value.trim().replace(/^\/+|\/+$/g, "");
  if (trimmed.includes(`${prefix}/`)) {
    return trimmed.split(`${prefix}/`).pop()?.split("/")[0] ?? trimmed;
  }

  return trimmed;
}

export async function syncGoogleBusinessReviews(
  options: GbpOperationOptions = {},
): Promise<SyncedGbpReviewsPayload> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowIso = (options.now ?? new Date()).toISOString();

  if (!isGbpConfigured(env)) {
    throw new Error(
      "Google Reviews sync requires either Google Places API (New) variables (GOOGLE_PLACES_API_KEY, GOOGLE_PLACES_PLACE_ID) or GBP OAuth variables.",
    );
  }

  const collectedRaw: unknown[] = [];

  if (isGbpOauthConfigured(env)) {
    const accountId = normalizeResourceSegment(env.GBP_ACCOUNT_ID!, "accounts");
    const locationId = normalizeResourceSegment(env.GBP_LOCATION_ID!, "locations");
    const accessToken = await fetchGbpAccessToken(env, fetchImpl);

    let pageToken: string | null = null;
    let pagesFetched = 0;

    do {
      const endpoint = new URL(
        `https://mybusiness.googleapis.com/v4/accounts/${encodeURIComponent(accountId)}/locations/${encodeURIComponent(locationId)}/reviews`,
      );
      endpoint.searchParams.set("pageSize", "50");
      if (pageToken) {
        endpoint.searchParams.set("pageToken", pageToken);
      }

      const response = await fetchImpl(endpoint.toString(), {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        method: "GET",
      });

      if (!response.ok) {
        throw new Error(`GBP reviews list failed with status ${response.status}.`);
      }

      const payload = (await response.json()) as unknown;
      if (isRecord(payload) && Array.isArray(payload.reviews)) {
        collectedRaw.push(...payload.reviews);
      }

      pageToken = isRecord(payload) ? getTrimmedString(payload.nextPageToken) : null;
      pagesFetched += 1;
    } while (pageToken && pagesFetched < 4);
  } else {
    const apiKey = getTrimmedString(env.GOOGLE_PLACES_API_KEY)!;
    const placeId = normalizeResourceSegment(env.GOOGLE_PLACES_PLACE_ID!, "places");
    const endpoint = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`;

    const response = await fetchImpl(endpoint, {
      headers: {
        Accept: "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "id,displayName,rating,userRatingCount,googleMapsUri,reviews",
      },
      method: "GET",
    });

    if (!response.ok) {
      throw new Error(`Google Places API (New) reviews sync failed with status ${response.status}.`);
    }

    const payload = (await response.json()) as unknown;
    if (isRecord(payload) && Array.isArray(payload.reviews)) {
      collectedRaw.push(...payload.reviews);
    }
  }

  const normalized = collectedRaw
    .map((entry, idx) => normalizeIncomingReview(entry, idx, nowIso))
    .filter((entry): entry is NormalizedRawGbpReview => Boolean(entry));

  const supabase = options.supabase ?? createAdminClient();
  const context = await loadCrmMatchingContext(supabase);
  const nextPayload = mergeNormalizedReviewsWithCrm({
    ...context,
    incoming: normalized,
    nowIso,
  });

  await persistSyncedGbpPayload(supabase, nextPayload);
  return nextPayload;
}

export async function importGoogleReviewsJson(
  rawJson: string,
  options: GbpOperationOptions = {},
): Promise<SyncedGbpReviewsPayload> {
  const nowIso = (options.now ?? new Date()).toISOString();
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid JSON format. Paste a valid Google reviews JSON array or object.");
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.reviews)
      ? parsed.reviews
      : isRecord(parsed)
        ? [parsed]
        : [];

  const normalized = rawList
    .map((entry, idx) => normalizeIncomingReview(entry, idx, nowIso))
    .filter((entry): entry is NormalizedRawGbpReview => Boolean(entry));

  if (normalized.length === 0) {
    throw new Error("No valid Google reviews were found in the pasted JSON.");
  }

  const supabase = options.supabase ?? createAdminClient();
  const context = await loadCrmMatchingContext(supabase);
  const nextPayload = mergeNormalizedReviewsWithCrm({
    ...context,
    incoming: normalized,
    nowIso,
  });

  await persistSyncedGbpPayload(supabase, nextPayload);
  return nextPayload;
}

export async function getSyncedGbpReviewsData(
  options: Pick<GbpOperationOptions, "env" | "supabase"> = {},
): Promise<SyncedGbpReviewsPayload & { configured: boolean }> {
  const env = options.env ?? process.env;
  const supabase = options.supabase ?? createAdminClient();
  const { data } = await supabase
    .from("site_settings")
    .select("value_json")
    .eq("setting_key", GBP_SYNCED_REVIEWS_SETTING_KEY)
    .maybeSingle();

  const payload = parseStoredGbpPayload(data?.value_json ?? null);
  const placeId = getTrimmedString(env.GOOGLE_PLACES_PLACE_ID);
  const placeReviewUrl = placeId
    ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(normalizeResourceSegment(placeId, "places"))}`
    : null;
  const fallbackEnvUrl =
    getTrimmedString(env.GBP_REVIEW_REQUEST_URL) ??
    getTrimmedString(env.GOOGLE_REVIEW_URL) ??
    placeReviewUrl;

  return {
    ...payload,
    configured: isGbpConfigured(env),
    reviewRequestUrl:
      payload.reviewRequestUrl ??
      fallbackEnvUrl ??
      "https://www.google.com/search?q=The+Sweet+Fork+Centerville+Utah+reviews",
  };
}

export async function saveGbpReviewCuratedState({
  carouselExcerpt,
  customerId,
  customerName,
  publishAction,
  reviewId,
  supabase: providedSupabase,
}: {
  carouselExcerpt?: string;
  customerId?: string | null;
  customerName?: string | null;
  publishAction?: "publish" | "unpublish" | "save";
  reviewId: string;
  supabase?: AdminSupabaseLike;
}): Promise<SyncedGbpReview | null> {
  const supabase = providedSupabase ?? createAdminClient();
  const { data: row } = await supabase
    .from("site_settings")
    .select("value_json")
    .eq("setting_key", GBP_SYNCED_REVIEWS_SETTING_KEY)
    .maybeSingle();

  const payload = parseStoredGbpPayload(row?.value_json ?? null);
  const targetIndex = payload.reviews.findIndex((entry) => entry.reviewId === reviewId);
  if (targetIndex === -1) {
    return null;
  }

  const current = payload.reviews[targetIndex]!;
  const nextExcerpt =
    carouselExcerpt !== undefined && carouselExcerpt.trim().length > 0
      ? carouselExcerpt.trim()
      : current.carouselExcerpt || compressReviewToCarouselExcerpt(current.comment);
  const nextCustomerId =
    customerId !== undefined ? customerId : current.customerId;
  const nextCustomerName =
    customerName !== undefined ? customerName : current.customerName;

  let publishedTestimonialId = current.publishedTestimonialId;

  if (publishAction === "publish") {
    const attributionRole = buildGbpAttributionRole(current.starRating, current.orderSummary);

    if (publishedTestimonialId) {
      const { error } = await supabase
        .from("testimonials")
        .update({
          attribution_name: current.reviewerName,
          attribution_role: attributionRole,
          customer_id: nextCustomerId,
          is_featured: true,
          is_published: true,
          quote: nextExcerpt,
          source_label: "Google Business Profile",
        })
        .eq("id", publishedTestimonialId);

      if (error) {
        throw error;
      }
    } else {
      const { data: inserted, error } = await supabase
        .from("testimonials")
        .insert({
          attribution_name: current.reviewerName,
          attribution_role: attributionRole,
          customer_id: nextCustomerId,
          display_order: 1,
          is_featured: true,
          is_published: true,
          quote: nextExcerpt,
          source_label: "Google Business Profile",
        })
        .select("id")
        .single();

      if (error) {
        throw error;
      }

      publishedTestimonialId = inserted.id;
    }
  } else if (publishAction === "unpublish" && publishedTestimonialId) {
    const { error } = await supabase
      .from("testimonials")
      .update({ is_published: false })
      .eq("id", publishedTestimonialId);

    if (error) {
      throw error;
    }

    publishedTestimonialId = null;
  } else if (publishAction === "save" && publishedTestimonialId) {
    await supabase
      .from("testimonials")
      .update({
        customer_id: nextCustomerId,
        quote: nextExcerpt,
      })
      .eq("id", publishedTestimonialId);
  }

  const updatedReview: SyncedGbpReview = {
    ...current,
    carouselExcerpt: nextExcerpt,
    customerId: nextCustomerId ?? null,
    customerName: nextCustomerName ?? null,
    excerptEdited: carouselExcerpt !== undefined ? true : current.excerptEdited,
    publishedTestimonialId,
  };

  const nextReviews = [...payload.reviews];
  nextReviews[targetIndex] = updatedReview;

  await persistSyncedGbpPayload(supabase, {
    ...payload,
    reviews: nextReviews,
  });

  return updatedReview;
}

export async function saveGbpReviewRequestUrl(
  reviewRequestUrl: string | null,
  options: Pick<GbpOperationOptions, "supabase"> = {},
) {
  const supabase = options.supabase ?? createAdminClient();
  const { data: row } = await supabase
    .from("site_settings")
    .select("value_json")
    .eq("setting_key", GBP_SYNCED_REVIEWS_SETTING_KEY)
    .maybeSingle();

  const payload = parseStoredGbpPayload(row?.value_json ?? null);
  await persistSyncedGbpPayload(supabase, {
    ...payload,
    reviewRequestUrl: getTrimmedString(reviewRequestUrl),
  });
}
