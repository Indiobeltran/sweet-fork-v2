import type { BudgetRangeValue, ProductType } from "@/types/domain";

export const INQUIRY_FORM_VERSION =
  process.env.NEXT_PUBLIC_INQUIRY_WIZARD_V4 === "true"
    ? "inquiry_wizard_v4"
    : "inquiry_wizard_v3";

export const inquiryAnalyticsSteps = [
  { id: "event_details", name: "Event Details" },
  { id: "select_desserts", name: "Select Desserts" },
  { id: "customize_items", name: "Customize Items" },
  { id: "style_inspiration", name: "Style & Inspiration" },
  { id: "review_submit", name: "Review & Submit" },
] as const;

export const inquiryAnalyticsStepsV4 = [
  { id: "select_desserts", name: "Select Desserts", stepNumber: 1 },
  { id: "event_details", name: "Event Details", stepNumber: 2 },
  { id: "customize_items", name: "Customize Items", stepNumber: 3 },
  { id: "style_inspiration", name: "Style & Inspiration", stepNumber: 4 },
  { id: "review_submit", name: "Review & Submit", stepNumber: 5 },
] as const;

export type InquiryStepId = (typeof inquiryAnalyticsSteps)[number]["id"];
export type InquiryAnalyticsStepId = InquiryStepId;
export type InquiryStepName = (typeof inquiryAnalyticsSteps)[number]["name"];

export const inquiryValidationErrorCodes = [
  "feature_disabled",
  "invalid_date",
  "invalid_format",
  "invalid_value",
  "out_of_range",
  "past_date",
  "required",
] as const;

export type InquiryValidationErrorCode =
  (typeof inquiryValidationErrorCodes)[number];

export const inquiryCtaLocations = [
  "header_desktop",
  "header_mobile",
  "header_mobile_menu",
  "page_hero",
  "home_hero",
  "home_process",
  "product_hero",
  "product_final_cta",
  "product_sticky_cta",
  "site_final_cta",
  "gallery_hero",
  "gallery_design",
] as const;
export type InquiryCtaLocation = (typeof inquiryCtaLocations)[number];

export const inquiryCtaProductCategories = [
  "custom_cakes", "wedding_cakes", "sugar_cookies", "cupcakes", "macarons", "diy_kits",
] as const;

const inquiryCtaLocationSet = new Set<string>(inquiryCtaLocations);
const inquiryCtaProductCategorySet = new Set<string>(inquiryCtaProductCategories);
const publicInquiryCtaPagePaths = new Set([
  "/", "/custom-cakes", "/wedding-cakes", "/cupcakes", "/sugar-cookies",
  "/macarons", "/diy-kits", "/pricing", "/how-to-order", "/gallery", "/faq",
  "/about", "/start-order", "/terms", "/privacy",
]);

export function isInquiryCtaLocation(value: unknown): value is InquiryCtaLocation {
  return typeof value === "string" && inquiryCtaLocationSet.has(value);
}

export const analyticsEventNames = [
  "inquiry_cta_clicked",
  "product_viewed",
  "product_cta_clicked",
  "pricing_section_viewed",
  "faq_opened",
  "gallery_filter_used",
  "gallery_item_viewed",
  "gallery_item_navigated",
  "inquiry_started",
  "inquiry_step_viewed",
  "inquiry_step_completed",
  "inquiry_back_clicked",
  "inquiry_validation_error",
  "inquiry_submission_error",
  "inquiry_assist",
  "generate_lead",
  "wedding_consultation_started",
  "contact_method_clicked",
] as const;

export type AnalyticsEventName = (typeof analyticsEventNames)[number];

export type AnalyticsParamKey =
  | "assist_action"
  | "budget_bucket"
  | "contact_method"
  | "cta_location"
  | "delivery_method"
  | "error_category"
  | "error_code"
  | "field_id"
  | "fields_filled"
  | "form_version"
  | "from_step_id"
  | "gallery_category"
  | "gallery_position"
  | "has_inspiration_links"
  | "lead_time_bucket"
  | "page_path"
  | "product_category"
  | "product_slug"
  | "selected_product_count"
  | "step_id"
  | "step_name"
  | "step_number"
  | "to_step_id";

export type AnalyticsParamValue = boolean | number | string;
export type AnalyticsParams = Partial<Record<AnalyticsParamKey, AnalyticsParamValue>>;
export type AnalyticsEventEmitter = (
  eventName: AnalyticsEventName,
  params?: AnalyticsParams,
) => boolean;

export type InquiryAnalyticsSession = {
  completedStepIds: Set<InquiryStepId>;
  generateLeadSent: boolean;
  started: boolean;
  viewedStepIds: Set<InquiryStepId>;
};

export type AnalyticsRuntimeInput = {
  hostname: string;
  measurementId: string | undefined;
  nodeEnv: string | undefined;
  pathname: string;
  previewDebugMode?: boolean;
};

// This queue is document-local; no analytics payload is persisted to storage.
export const MAX_PENDING_ANALYTICS_EVENTS = 50;

type AnalyticsEventPayload = {
  eventName: AnalyticsEventName;
  pageLocation: string;
  params: AnalyticsParams;
};

export type AnalyticsRuntimeState =
  | { enabled: true; reason: "enabled"; debugMode?: false }
  | {
      enabled: true;
      reason: "preview_debug_mode";
      debugMode: true;
      measurementId: string;
      hostname: string;
      pathname: string;
    }
  | {
      enabled: false;
      debugMode?: false;
      reason:
        | "admin_path"
        | "local_host"
        | "missing_measurement_id"
        | "non_production"
        | "preview_or_temporary_host";
    };

declare global {
  interface Window {
    __sweetForkAnalytics?: {
      lastPageViewKey?: string;
      pendingEvents?: AnalyticsEventPayload[];
      pendingMeasurementId?: string;
      flushingEvents?: boolean;
    };
    gtag?: (
      command: "config" | "event" | "js",
      targetId: string | Date,
      config?: Record<string, unknown>,
    ) => void;
  }
}

const analyticsEventNameSet = new Set<string>(analyticsEventNames);
// "In my own words" steps: names and counts only, never the customer's words.
export const inquiryAssistActions = ["opened", "read_ok", "read_failed", "applied", "switched_to_form"] as const;
const inquiryAssistActionSet = new Set<string>(inquiryAssistActions);

const allowedParamKeys = new Set<AnalyticsParamKey>([
  "assist_action",
  "budget_bucket",
  "contact_method",
  "cta_location",
  "delivery_method",
  "error_category",
  "error_code",
  "field_id",
  "fields_filled",
  "form_version",
  "from_step_id",
  "gallery_category",
  "gallery_position",
  "has_inspiration_links",
  "lead_time_bucket",
  "page_path",
  "product_category",
  "product_slug",
  "selected_product_count",
  "step_id",
  "step_name",
  "step_number",
  "to_step_id",
]);

const inquiryStepIdSet = new Set<string>(
  inquiryAnalyticsSteps.map((step) => step.id),
);
const inquiryStepNameSet = new Set<string>(
  inquiryAnalyticsSteps.map((step) => step.name),
);
const inquiryValidationErrorCodeSet = new Set<string>(
  inquiryValidationErrorCodes,
);
const inquiryFieldIdSet = new Set([
  "additional_notes",
  "budget_flexibility",
  "budget_range",
  "color_palette",
  "customer_email",
  "customer_name",
  "customer_phone",
  "delivery_zip",
  "event_date",
  "event_type",
  "fulfillment_method",
  "guest_count",
  "how_did_you_hear",
  "inspiration_links",
  "inspiration_text",
  "instagram_handle",
  "order_items",
  "order_items_color_palette",
  "order_items_cookie_count",
  "order_items_cupcake_count",
  "order_items_design_notes",
  "order_items_flavor_notes",
  "order_items_icing_style",
  "order_items_inspiration_notes",
  "order_items_kit_count",
  "order_items_macaron_count",
  "order_items_quantity",
  "order_items_servings",
  "order_items_shape",
  "order_items_size_label",
  "order_items_tiers",
  "order_items_topper_text",
  "order_items_wedding_servings",
  "preferred_contact",
]);
const canonicalProductionHosts = new Set(["thesweetfork.com"]);

export function isAnalyticsEventName(value: string): value is AnalyticsEventName {
  return analyticsEventNameSet.has(value);
}

export function getInquiryAnalyticsStep(stepIndex: number) {
  return inquiryAnalyticsSteps[stepIndex] ?? inquiryAnalyticsSteps[0];
}

export function getInquiryAnalyticsStepV4(stepIndex: number) {
  return inquiryAnalyticsStepsV4[stepIndex] ?? inquiryAnalyticsStepsV4[0];
}

export function getInquiryAnalyticsStepByIdV4(stepId: InquiryAnalyticsStepId) {
  return (
    inquiryAnalyticsStepsV4.find((step) => step.id === stepId) ??
    inquiryAnalyticsStepsV4[0]
  );
}

export function createInquiryAnalyticsSession(): InquiryAnalyticsSession {
  return {
    completedStepIds: new Set<InquiryStepId>(),
    generateLeadSent: false,
    started: false,
    viewedStepIds: new Set<InquiryStepId>(),
  };
}

function acceptAnalyticsMilestone(accept: () => boolean) {
  try {
    return accept() === true;
  } catch {
    return false;
  }
}

export function consumeInquiryStarted(
  session: InquiryAnalyticsSession,
  accept: () => boolean,
) {
  if (session.started || !acceptAnalyticsMilestone(accept)) {
    return false;
  }

  session.started = true;
  return true;
}

export function consumeInquiryStepViewed(
  session: InquiryAnalyticsSession,
  stepId: InquiryStepId,
  accept: () => boolean,
) {
  if (session.viewedStepIds.has(stepId) || !acceptAnalyticsMilestone(accept)) {
    return false;
  }

  session.viewedStepIds.add(stepId);
  return true;
}

export function consumeInquiryStepCompleted(
  session: InquiryAnalyticsSession,
  stepId: InquiryStepId,
  accept: () => boolean,
) {
  if (session.completedStepIds.has(stepId) || !acceptAnalyticsMilestone(accept)) {
    return false;
  }

  session.completedStepIds.add(stepId);
  return true;
}

function isPersistedInquiryConfirmation(value: unknown) {
  return Boolean(
    value &&
      typeof value === "object" &&
      "inquiryId" in value &&
      typeof value.inquiryId === "string" &&
      value.inquiryId.length > 0 &&
      "persisted" in value &&
      value.persisted === true &&
      "referenceCode" in value &&
      typeof value.referenceCode === "string" &&
      value.referenceCode.length > 0,
  );
}

export function emitGenerateLeadAfterPersistence({
  confirmation,
  emit,
  params,
  session,
}: {
  confirmation: unknown;
  emit: AnalyticsEventEmitter;
  params: AnalyticsParams;
  session: InquiryAnalyticsSession;
}) {
  if (
    session.generateLeadSent ||
    !isPersistedInquiryConfirmation(confirmation)
  ) {
    return false;
  }

  const accepted = acceptAnalyticsMilestone(() =>
    emit("generate_lead", {
      ...params,
      form_version: INQUIRY_FORM_VERSION,
    }),
  );
  session.generateLeadSent = accepted;
  return accepted;
}

function camelToSnakeCase(value: string) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

export function getInquiryFieldId(path: string) {
  const normalizedPath = path.replace(/^orderItems\.\d+\./, "orderItems.");
  const fieldId = camelToSnakeCase(normalizedPath.replace(/\./g, "_"));

  return inquiryFieldIdSet.has(fieldId) ? fieldId : "order_items";
}

export function getInquiryValidationErrorCode(
  fieldId: string,
  message: string,
): InquiryValidationErrorCode {
  const normalizedMessage = message.toLowerCase();

  if (normalizedMessage.includes("turned off")) {
    return "feature_disabled";
  }

  if (normalizedMessage.includes("cannot be in the past")) {
    return "past_date";
  }

  if (fieldId === "event_date" && normalizedMessage.includes("valid")) {
    return "invalid_date";
  }

  if (
    normalizedMessage.includes("valid") ||
    normalizedMessage.includes("http or https") ||
    normalizedMessage.includes("standard phone")
  ) {
    return "invalid_format";
  }

  if (
    normalizedMessage.includes("too big") ||
    normalizedMessage.includes("too small") ||
    normalizedMessage.includes("at most") ||
    normalizedMessage.includes("at least") ||
    normalizedMessage.includes("under ")
  ) {
    return "out_of_range";
  }

  if (
    normalizedMessage.includes("required") ||
    normalizedMessage.startsWith("choose ") ||
    normalizedMessage.startsWith("select ") ||
    normalizedMessage.startsWith("tell us ") ||
    normalizedMessage.startsWith("tell me ") ||
    normalizedMessage.startsWith("enter your ") ||
    normalizedMessage.includes("need a")
  ) {
    return "required";
  }

  return "invalid_value";
}

export function getAnalyticsRuntimeState({
  hostname,
  measurementId,
  nodeEnv,
  pathname,
  previewDebugMode = false,
}: AnalyticsRuntimeInput): AnalyticsRuntimeState {
  const trimmedMeasurementId = measurementId?.trim();

  if (!trimmedMeasurementId) {
    return { enabled: false, reason: "missing_measurement_id" };
  }

  if (nodeEnv !== "production") {
    return { enabled: false, reason: "non_production" };
  }

  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return { enabled: false, reason: "admin_path" };
  }

  const normalizedHost = hostname.toLowerCase();

  if (
    normalizedHost === "localhost" ||
    normalizedHost === "127.0.0.1" ||
    normalizedHost.endsWith(".local")
  ) {
    return { enabled: false, reason: "local_host" };
  }

  if (canonicalProductionHosts.has(normalizedHost)) {
    return { enabled: true, reason: "enabled" };
  }

  if (
    previewDebugMode === true &&
    normalizedHost.length > ".netlify.app".length &&
    normalizedHost.endsWith(".netlify.app")
  ) {
    return {
      enabled: true,
      reason: "preview_debug_mode",
      debugMode: true,
      measurementId: trimmedMeasurementId,
      hostname: normalizedHost,
      pathname,
    };
  }

  return { enabled: false, reason: "preview_or_temporary_host" };
}

function getPageViewStore() {
  window.__sweetForkAnalytics = window.__sweetForkAnalytics ?? {};

  return window.__sweetForkAnalytics;
}

export function normalizeAnalyticsPagePath(path: string) {
  const rawPath = path.trim() || "/";

  try {
    return new URL(rawPath, "https://thesweetfork.com").pathname || "/";
  } catch {
    return rawPath.split(/[?#]/)[0] || "/";
  }
}

export function getGoogleAnalyticsInitScript(
  measurementId: string,
  options?: { debugMode?: boolean },
) {
  const configLine =
    options?.debugMode === true
      ? `gtag('config', '${measurementId}', { send_page_view: false, debug_mode: true, traffic_type: 'internal' });`
      : `gtag('config', '${measurementId}', { send_page_view: false });`;

  return `
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          window.gtag = window.gtag || gtag;
          gtag('js', new Date());
          ${configLine}
        `;
}

export function trackAnalyticsPageView(measurementId: string, path: string) {
  if (typeof window === "undefined" || typeof window.gtag !== "function") {
    return false;
  }

  const normalizedPath = normalizeAnalyticsPagePath(path);
  const pageViewStore = getPageViewStore();

  if (pageViewStore.lastPageViewKey === normalizedPath) {
    return false;
  }

  try {
    window.gtag("event", "page_view", {
      page_location: `${window.location.origin}${normalizedPath}`,
      page_path: normalizedPath,
      page_title: document.title,
      send_to: measurementId,
    });
    pageViewStore.lastPageViewKey = normalizedPath;
    return true;
  } catch {
    // Page-view tracking is non-critical and must fail closed.
    return false;
  }
}

function getEligibleEventStore(input: AnalyticsRuntimeInput) {
  if (typeof window === "undefined") {
    return null;
  }

  // Check again when flushing: a public route may have changed to an admin route
  // while the Google tag was loading. Discard pending events across that boundary.
  if (!getAnalyticsRuntimeState(input).enabled) {
    if (window.__sweetForkAnalytics) {
      window.__sweetForkAnalytics.pendingEvents = [];
      window.__sweetForkAnalytics.pendingMeasurementId = undefined;
    }
    return null;
  }

  const store = getPageViewStore();
  const measurementId = input.measurementId!.trim();
  if (store.pendingMeasurementId !== measurementId) {
    store.pendingEvents = [];
    store.pendingMeasurementId = measurementId;
  }
  store.pendingEvents ??= [];
  return store;
}

function dispatchAnalyticsEvent(payload: AnalyticsEventPayload, measurementId: string) {
  try {
    window.gtag!("event", payload.eventName, {
      ...payload.params,
      page_location: payload.pageLocation,
      send_to: measurementId,
    });
    return true;
  } catch {
    // No retry after a throwing tag: it may already have accepted the event.
    // Analytics failures must never interrupt navigation or inquiry submission.
    return false;
  }
}

export function flushAnalyticsEventsForRuntime(input: AnalyticsRuntimeInput) {
  const store = getEligibleEventStore(input);
  if (!store || store.flushingEvents || typeof window.gtag !== "function") {
    return 0;
  }

  // Detach before dispatch so repeated readiness notifications cannot replay
  // accepted events. Keep FIFO order and leave any reentrant arrivals queued.
  const pending = store.pendingEvents ?? [];
  store.pendingEvents = [];
  store.flushingEvents = true;
  let dispatched = 0;
  try {
    for (const payload of pending) {
      if (dispatchAnalyticsEvent(payload, input.measurementId!.trim())) {
        dispatched += 1;
      }
    }
  } finally {
    store.flushingEvents = false;
  }
  return dispatched;
}

export function trackAnalyticsEventForRuntime(
  input: AnalyticsRuntimeInput,
  eventName: AnalyticsEventName,
  params: AnalyticsParams = {},
) {
  const store = getEligibleEventStore(input);
  if (!store) {
    return false;
  }
  const sanitizedPayload = buildAnalyticsEventPayload(eventName, params);
  if (!sanitizedPayload) {
    return false;
  }
  const pagePath = normalizeAnalyticsPagePath(
    typeof sanitizedPayload.params.page_path === "string"
      ? sanitizedPayload.params.page_path
      : input.pathname,
  );
  const payload: AnalyticsEventPayload = {
    ...sanitizedPayload,
    // Capture trusted source context now: a queued event may flush after an SPA
    // navigation, when GA4's default document location would describe another page.
    pageLocation: `https://${input.hostname.toLowerCase()}${pagePath}`,
  };

  if (typeof window.gtag === "function" && !store.flushingEvents) {
    flushAnalyticsEventsForRuntime(input);
    return dispatchAnalyticsEvent(payload, input.measurementId!.trim());
  }

  const pending = store.pendingEvents!;
  if (pending.length >= MAX_PENDING_ANALYTICS_EVENTS) {
    // Drop the new arrival, not an already accepted milestone. Blocked scripts
    // must not grow memory indefinitely or cause a polling/retry loop.
    return false;
  }
  pending.push(payload);
  return true;
}

export function trackAnalyticsPageViewForRuntime(input: AnalyticsRuntimeInput) {
  const normalizedPath = normalizeAnalyticsPagePath(input.pathname);
  const runtimeState = getAnalyticsRuntimeState({
    ...input,
    pathname: normalizedPath,
  });

  if (!runtimeState.enabled || !input.measurementId?.trim()) {
    return false;
  }

  return trackAnalyticsPageView(input.measurementId, normalizedPath);
}

export function buildAnalyticsEventPayload(
  eventName: AnalyticsEventName,
  params: Record<string, unknown> = {},
) {
  if (!isAnalyticsEventName(eventName)) {
    return null;
  }

  // Inquiry CTA attribution has a narrower contract than legacy events: no
  // arbitrary location labels, product slugs, item IDs, URLs or customer text.
  if (eventName === "inquiry_cta_clicked") {
    const pagePath = typeof params.page_path === "string" &&
      params.page_path.startsWith("/") && !params.page_path.startsWith("//")
      ? normalizeAnalyticsPagePath(params.page_path)
      : "";
    if (!isInquiryCtaLocation(params.cta_location) || !publicInquiryCtaPagePaths.has(pagePath)) {
      return null;
    }
    const safeParams: AnalyticsParams = {
      cta_location: params.cta_location,
      page_path: pagePath,
    };
    if (typeof params.product_category === "string" && inquiryCtaProductCategorySet.has(params.product_category)) {
      safeParams.product_category = params.product_category;
    }
    return { eventName, params: safeParams };
  }

  const safeParams = Object.entries(params).reduce<AnalyticsParams>(
    (accumulator, [key, value]) => {
      if (!allowedParamKeys.has(key as AnalyticsParamKey)) {
        return accumulator;
      }

      if (
        (key === "step_id" ||
          key === "from_step_id" ||
          key === "to_step_id") &&
        (typeof value !== "string" || !inquiryStepIdSet.has(value))
      ) {
        return accumulator;
      }

      if (
        key === "step_name" &&
        (typeof value !== "string" || !inquiryStepNameSet.has(value))
      ) {
        return accumulator;
      }

      if (key === "assist_action" && (typeof value !== "string" || !inquiryAssistActionSet.has(value))) {
        return accumulator;
      }

      if (
        key === "form_version" &&
        value !== INQUIRY_FORM_VERSION
      ) {
        return accumulator;
      }

      if (
        key === "field_id" &&
        (typeof value !== "string" || !inquiryFieldIdSet.has(value))
      ) {
        return accumulator;
      }

      if (
        key === "error_code" &&
        (typeof value !== "string" ||
          !inquiryValidationErrorCodeSet.has(value))
      ) {
        return accumulator;
      }

      if (key === "page_path") {
        if (typeof value === "string" && value.startsWith("/")) {
          accumulator.page_path = normalizeAnalyticsPagePath(value);
        }
        return accumulator;
      }

      if (
        typeof value === "string" ||
        (typeof value === "number" && Number.isFinite(value)) ||
        typeof value === "boolean"
      ) {
        accumulator[key as AnalyticsParamKey] = value;
      }

      return accumulator;
    },
    {},
  );

  return {
    eventName,
    params: safeParams,
  };
}

export function emitInquiryCtaClick({
  href,
  pathname,
  ctaLocation,
  productCategory,
  legacyEvent,
  legacyParams,
  emit,
}: {
  href: string;
  pathname: string;
  ctaLocation: InquiryCtaLocation;
  productCategory?: string;
  legacyEvent?: AnalyticsEventName;
  legacyParams?: AnalyticsParams;
  emit: AnalyticsEventEmitter;
}) {
  // Only explicit same-site inquiry destinations qualify; never copy href or
  // its query context into analytics. Source attribution comes from the click.
  let isInquiryDestination = false;
  try {
    const destination = new URL(href, "https://thesweetfork.com");
    isInquiryDestination = destination.origin === "https://thesweetfork.com" &&
      destination.pathname.replace(/\/+$/, "") === "/start-order";
  } catch {
    // Malformed links cannot create inquiry attribution.
  }

  let accepted = false;
  if (isInquiryDestination) {
    const payload = buildAnalyticsEventPayload("inquiry_cta_clicked", {
      cta_location: ctaLocation,
      page_path: pathname,
      product_category: productCategory,
    });
    if (payload) {
      accepted = acceptAnalyticsMilestone(() => emit(payload.eventName, payload.params));
    }
  }

  // Preserve established product/wedding diagnostics, but never emit the new
  // common event twice when a caller also selects it as its legacy event.
  if (legacyEvent && legacyEvent !== "inquiry_cta_clicked") {
    const payload = buildAnalyticsEventPayload(legacyEvent, {
      ...legacyParams,
      page_path: normalizeAnalyticsPagePath(pathname),
    });
    if (payload) {
      acceptAnalyticsMilestone(() => emit(payload.eventName, payload.params));
    }
  }
  return accepted;
}

export function getProductCategory(productType: ProductType | string) {
  switch (productType) {
    case "custom-cake":
    case "custom-cakes":
      return "custom_cakes";
    case "wedding-cake":
    case "wedding-cakes":
      return "wedding_cakes";
    case "sugar-cookies":
      return "sugar_cookies";
    case "diy-kit":
    case "diy-kits":
      return "diy_kits";
    case "cupcakes":
    case "macarons":
      return productType;
    default:
      return "other";
  }
}

export function getBudgetBucket(value: BudgetRangeValue | string | undefined) {
  switch (value) {
    case "under-150":
      return "under_150";
    case "150-300":
      return "150_300";
    case "300-600":
      return "300_600";
    case "600-1000":
      return "600_1000";
    case "1000-2000":
      return "1000_2000";
    case "2000-plus":
      return "2000_plus";
    case "under-75":
      return "under_75";
    case "75-150":
      return "75_150";
    case "300-500":
      return "300_500";
    case "500-plus":
      return "500_plus";
    case "not-sure":
      return "not_sure";
    default:
      return "unknown";
  }
}

export function getLeadTimeBucket(eventDate: string | undefined, referenceDate = new Date()) {
  if (!eventDate) {
    return "unknown";
  }

  const parsedDate = new Date(`${eventDate}T12:00:00`);

  if (Number.isNaN(parsedDate.getTime())) {
    return "unknown";
  }

  const days = Math.ceil(
    (parsedDate.getTime() - referenceDate.getTime()) / (24 * 60 * 60 * 1000),
  );

  if (days < 0) {
    return "past";
  }

  if (days < 14) {
    return "under_2_weeks";
  }

  if (days <= 28) {
    return "2_4_weeks";
  }

  return "over_4_weeks";
}
