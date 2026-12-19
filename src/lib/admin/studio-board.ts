import { createClient } from "@supabase/supabase-js";

import type { UnmatchedSquareInvoice } from "@/lib/admin/square-integration";
import type { Database, Enums, Json, Tables } from "@/types/supabase.generated";
// @ts-expect-error Node's strip-types test runner needs the .ts extension for shared pure helpers.
import { calculateOrderPaymentSnapshot } from "./order-payments.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension for shared pure helpers.
import { customerSafeSummary, parseCustomerAdditionalNotes } from "../inquiries/wizard-readback.ts";

const MANUAL_REVIEWED_CLIENTS_KEY = "studio.manual-reviewed-clients";
const UNMATCHED_SQUARE_INVOICES_KEY = "square.unmatched-invoices";

type CustomerRow = Tables<"customers">;
type InquiryRow = Tables<"inquiries">;
type InquiryItemRow = Tables<"inquiry_items">;
type InquiryNoteRow = Tables<"inquiry_notes">;
type InquiryQuoteRow = Tables<"inquiry_quotes">;
type OrderRow = Tables<"orders">;
type OrderItemRow = Tables<"order_items">;
type OrderNoteRow = Tables<"order_notes">;
type PaymentRow = Tables<"payments">;
type CalendarEntryRow = Tables<"calendar_entries">;
type TestimonialRow = Tables<"testimonials">;
type SiteSettingRow = Tables<"site_settings">;

export type StudioBoardStage = "inquiries" | "quoted" | "baking" | "picked-up";

export const STUDIO_BOARD_STAGES: ReadonlyArray<{
  description: string;
  key: StudioBoardStage;
  label: string;
  shortLabel: string;
}> = [
  {
    description: "New requests",
    key: "inquiries",
    label: "Inquiries",
    shortLabel: "Inquiries",
  },
  {
    description: "Waiting on deposit",
    key: "quoted",
    label: "Quoted",
    shortLabel: "Quoted",
  },
  {
    description: "Booked, deposit paid",
    key: "baking",
    label: "Baking",
    shortLabel: "Baking",
  },
  {
    description: "Done, ask for review",
    key: "picked-up",
    label: "Picked Up",
    shortLabel: "Picked Up",
  },
] as const;

export const PICKED_UP_BOARD_WINDOW_DAYS = 30;

export type SkylightSyncStatus = "synced" | "fuzzy_match" | "not_synced";

export type StudioTicketIntakeReview = {
  attentionNotes: string[];
  emailBody: string;
  emailSubject: string;
  generatedAt: string;
  mailtoHref: string | null;
  missingFlags: string[];
  reviewedBy: "instant-rules" | "hydrogen";
  smsDraft: string;
  smsHref: string | null;
  status: "ready" | "needs_follow_up";
};

export type StudioTicketItemSummary = {
  colorPalette: string | null;
  cookieCount: number | null;
  cupcakeCount: number | null;
  designNotes: string | null;
  flavorNotes: string | null;
  icingStyle: string | null;
  id: string;
  inspirationNotes: string | null;
  kitCount: number | null;
  label: string;
  macaronCount: number | null;
  productType: Enums<"product_type">;
  quantity: number;
  quantityLabel: string;
  servings: number | null;
  shape: string | null;
  sizeLabel: string | null;
  tiers: number | null;
  topperText: string | null;
  weddingServings: number | null;
};

/**
 * What the customer asked for, read-only, as submitted on the website.
 * Everything the inquiry notification email carries lives here or on the
 * ticket, so Studio never needs the email to see an inquiry.
 */
export type StudioTicketRequestDetails = {
  /** Allergy or dietary note (wizard allergy line and the legacy dietary_notes column). */
  allergyNotes: string;
  /** "$150 to $300 · Some flexibility" when the customer gave a budget. */
  budgetLabel: string | null;
  colorPalette: string;
  /** The customer's own words from "anything else", without the structured wizard lines. */
  customerNotes: string;
  deliveryZip: string | null;
  guestCount: number | null;
  howDidYouHear: string | null;
  inspirationLinks: string[];
  inspirationText: string;
  instagramHandle: string | null;
  /** Pickup or delivery time the customer picked on the website (not yet confirmed). */
  requestedTimeWindow: string;
  /** Delivery venue or address the customer typed on the website. */
  requestedVenue: string;
  /** ISO timestamp of the website submission. */
  submittedAt: string | null;
};

export type StudioTicketVipInfo = {
  badgeLabel: string;
  customerNotes: string | null;
  isReturningVip: boolean;
  lifetimeSpend: number;
  pastFlavorNotes: string[];
  pastOrderCount: number;
};

export type StudioBoardTicket = {
  appliedCreditsTotal: number;
  balanceDueAmount: number;
  clientEmail: string;
  clientId: string | null;
  clientName: string;
  clientPhone: string;
  creditAmount: number;
  creditTowardOrderId: string | null;
  dateBadgeDay: string;
  dateBadgeMonth: string;
  depositDueAmount: number;
  designNotes: string;
  estimatedRangeLabel: string | null;
  eventDate: string;
  eventType: string;
  flavorSummary: string;
  fulfillmentMethod: Enums<"fulfillment_method">;
  hasLeftReview: boolean;
  id: string;
  inquiryId: string | null;
  intakeReview: StudioTicketIntakeReview;
  isPartialDeposit: boolean;
  isRentalOverdue: boolean;
  itemConciseSummary: string;
  items: StudioTicketItemSummary[];
  kind: "inquiry" | "order";
  kitchenNotes: string;
  lockBakingBlockers: string[];
  nextStage: StudioBoardStage | null;
  nextStageActionLabel: string | null;
  orderId: string | null;
  orderKind: Enums<"order_kind">;
  paymentStatus: Enums<"payment_status">;
  pinnedNoteId: string | null;
  preferredContact: Enums<"contact_preference">;
  primaryItemId: string | null;
  rawStatus: string;
  referenceCode: string;
  relativeDateLabel: string;
  request: StudioTicketRequestDetails;
  rentalDepositAmount: number;
  rentalItem: string;
  rentalReturnBy: string;
  rentalReturned: boolean;
  reviewSmsDraft: string;
  reviewSmsHref: string | null;
  skylightLabel: string;
  skylightStatus: SkylightSyncStatus;
  squareInvoiceNumber: string | null;
  squareInvoiceUrl: string | null;
  squareProgressPercent: number;
  squareStatus: string | null;
  squareSyncNeedsReview: boolean;
  squareSyncReviewReason: string | null;
  stage: StudioBoardStage;
  timeWindow: string;
  totalAmount: number;
  totalPaidAmount: number;
  venueAddress: string;
  venueName: string;
  vip: StudioTicketVipInfo;
};

export type WeekendBakeSheetLine = {
  category: string;
  countLabel: string;
  detail: string;
};

export type WeekendBakeSheetTally = {
  cakesCount: number;
  cakeServingsTotal: number;
  cookiesCount: number;
  cookiesDozen: number;
  cupcakesCount: number;
  cupcakesDozen: number;
  deliveryCount: number;
  diyKitsCount: number;
  flavorBatches: Array<{ count: number; flavor: string }>;
  fridayDate: string;
  lines: WeekendBakeSheetLine[];
  macaronsCount: number;
  macaronsDozen: number;
  pickupCount: number;
  sundayDate: string;
  totalOrders: number;
  windowLabel: string;
};

export type StudioRecipePreset = {
  basePrice: number;
  description: string;
  id: string;
  label: string;
  productType: Enums<"product_type">;
};

export const STUDIO_RECIPE_PRESETS: ReadonlyArray<StudioRecipePreset> = [
  {
    basePrice: 125,
    description: "6-inch 3-layer signature buttercream (~14 servings)",
    id: "cake-6in",
    label: "6\" Signature Cake",
    productType: "custom-cake",
  },
  {
    basePrice: 175,
    description: "8-inch 3-layer celebration cake (~24 servings)",
    id: "cake-8in",
    label: "8\" Celebration Cake",
    productType: "custom-cake",
  },
  {
    basePrice: 285,
    description: "Two-tier 6\" + 8\" custom design (~38 servings)",
    id: "cake-2tier",
    label: "2-Tier Custom Cake",
    productType: "custom-cake",
  },
  {
    basePrice: 540,
    description: "Three-tier wedding centerpiece (~85 servings)",
    id: "wedding-3tier",
    label: "3-Tier Wedding Cake",
    productType: "wedding-cake",
  },
  {
    basePrice: 48,
    description: "1 dozen scratch cupcakes with piped buttercream",
    id: "cupcakes-1doz",
    label: "1 Doz Cupcakes",
    productType: "cupcakes",
  },
  {
    basePrice: 60,
    description: "1 dozen hand-iced custom sugar cookies",
    id: "cookies-1doz",
    label: "1 Doz Sugar Cookies",
    productType: "sugar-cookies",
  },
  {
    basePrice: 38,
    description: "1 dozen French macarons",
    id: "macarons-1doz",
    label: "1 Doz Macarons",
    productType: "macarons",
  },
];

export type StudioBoardInquirySource = Pick<
  InquiryRow,
  | "additional_notes"
  | "archived_at"
  | "budget_max"
  | "budget_min"
  | "color_palette"
  | "customer_email"
  | "customer_id"
  | "customer_name"
  | "customer_phone"
  | "delivery_window"
  | "dietary_notes"
  | "estimated_max"
  | "estimated_min"
  | "event_date"
  | "event_time"
  | "event_type"
  | "fulfillment_method"
  | "guest_count"
  | "id"
  | "internal_summary"
  | "metadata"
  | "preferred_contact"
  | "status"
  | "submitted_at"
  | "venue_address"
  | "venue_name"
> & {
  inquiry_items: Array<
    Pick<
      InquiryItemRow,
      | "cookie_count"
      | "cupcake_count"
      | "design_notes"
      | "flavor_notes"
      | "id"
      | "kit_count"
      | "macaron_count"
      | "product_label"
      | "product_type"
      | "quantity"
      | "servings"
      | "size_label"
      | "sort_order"
      | "tiers"
      | "wedding_servings"
    > &
      Partial<
        Pick<
          InquiryItemRow,
          "color_palette" | "icing_style" | "inspiration_notes" | "shape" | "topper_text"
        >
      >
  > | null;
  inquiry_notes: Array<
    Pick<InquiryNoteRow, "created_at" | "id" | "is_pinned" | "note_body">
  > | null;
  inquiry_quotes: Array<
    Pick<InquiryQuoteRow, "deposit_amount" | "final_price" | "id" | "is_current" | "status">
  > | null;
} & Partial<Pick<InquiryRow, "how_did_you_hear" | "inspiration_text" | "instagram_handle">>;

export type StudioBoardOrderSource = Pick<
  OrderRow,
  | "balance_due_amount"
  | "customer_id"
  | "delivery_address"
  | "deposit_due_amount"
  | "event_date"
  | "event_type"
  | "fulfillment_method"
  | "fulfillment_window"
  | "id"
  | "inquiry_id"
  | "internal_summary"
  | "metadata"
  | "payment_status"
  | "production_notes"
  | "status"
  | "total_amount"
  | "venue_address"
  | "venue_name"
> & {
  completed_at?: string | null;
  credit_amount?: number | null;
  credit_toward_order_id?: string | null;
  fulfilled_at?: string | null;
  order_kind?: Enums<"order_kind"> | null;
  rental_deposit_amount?: number | null;
  rental_item?: string | null;
  rental_return_by?: string | null;
  rental_returned?: boolean | null;
  customers: (Pick<
    CustomerRow,
    "email" | "full_name" | "id" | "notes" | "phone" | "preferred_contact"
  > &
    Partial<Pick<CustomerRow, "instagram_handle">>) | null;
  inquiries: (Pick<InquiryRow, "additional_notes" | "dietary_notes" | "id" | "metadata"> &
    Partial<
      Pick<
        InquiryRow,
        | "budget_max"
        | "budget_min"
        | "color_palette"
        | "guest_count"
        | "how_did_you_hear"
        | "inspiration_text"
        | "instagram_handle"
        | "submitted_at"
      >
    >) | null;
  order_items: Array<
    Pick<
      OrderItemRow,
      | "cookie_count"
      | "cupcake_count"
      | "design_notes"
      | "flavor_notes"
      | "id"
      | "kitchen_notes"
      | "kit_count"
      | "line_total"
      | "macaron_count"
      | "product_label"
      | "product_type"
      | "quantity"
      | "servings"
      | "size_label"
      | "sort_order"
      | "tiers"
      | "wedding_servings"
    > &
      Partial<Pick<OrderItemRow, "color_palette" | "icing_style" | "shape" | "topper_text">>
  > | null;
  order_notes: Array<
    Pick<OrderNoteRow, "created_at" | "id" | "is_pinned" | "note_body">
  > | null;
  payments: Array<Pick<PaymentRow, "amount" | "payment_type" | "status">> | null;
};

export type StudioBoardCustomerHistoryRow = Pick<
  CustomerRow,
  "email" | "full_name" | "id" | "notes" | "phone"
> & {
  orders: Array<
    Pick<OrderRow, "id" | "status" | "total_amount"> & {
      order_items: Array<Pick<OrderItemRow, "flavor_notes" | "product_label">> | null;
    }
  > | null;
};

export type StudioBoardCalendarEntryRow = Pick<
  CalendarEntryRow,
  "entry_type" | "id" | "inquiry_id" | "notes" | "order_id" | "starts_at" | "title"
>;

export type StudioBoardPageData = {
  countsByStage: Record<StudioBoardStage, number>;
  googleReviewUrl: string;
  loadError?: string | null;
  migrationPending?: boolean;
  recipePresets?: StudioRecipePreset[];
  squareConfigured: boolean;
  tickets: StudioBoardTicket[];
  todayKey: string;
  unmatchedSquareInvoices?: UnmatchedSquareInvoice[];
  weekendTally: WeekendBakeSheetTally;
};

function isMissingSchemaColumnError(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) {
    return false;
  }
  if (error.code === "42703" || error.code === "PGRST204") {
    return true;
  }
  const msg = error.message ?? "";
  return /column .* does not exist|schema cache|could not find the .* column/i.test(msg);
}

export type ProductPricePresetSource = {
  id: string;
  is_active: boolean;
  label: string;
  maximum_amount: number | null;
  minimum_amount: number;
  notes: string | null;
  products: {
    display_order: number;
    is_active: boolean;
    name: string;
    product_type: Enums<"product_type">;
  } | null;
  unit_label: string | null;
};

export function mapProductPricesToPresets(
  rows: ProductPricePresetSource[],
): StudioRecipePreset[] {
  const validRows = rows
    .filter(
      (row) =>
        row.is_active &&
        row.minimum_amount > 0 &&
        row.products &&
        row.products.is_active,
    )
    .sort((a, b) => {
      const orderDiff = (a.products?.display_order ?? 0) - (b.products?.display_order ?? 0);
      if (orderDiff !== 0) {
        return orderDiff;
      }
      return a.minimum_amount - b.minimum_amount;
    });

  if (validRows.length === 0) {
    return [...STUDIO_RECIPE_PRESETS];
  }

  return validRows.map((row) => {
    const product = row.products!;
    const descriptionParts = [
      row.notes?.trim() || null,
      row.unit_label?.trim() ? `per ${row.unit_label.trim()}` : null,
      row.maximum_amount && row.maximum_amount > row.minimum_amount
        ? `up to ${formatWholeCurrency(row.maximum_amount)}`
        : null,
    ].filter(Boolean);

    return {
      basePrice: Math.round(row.minimum_amount),
      description: descriptionParts.join(" · ") || product.name,
      id: row.id,
      label: row.label.trim() || product.name,
      productType: product.product_type,
    };
  });
}

export type TodayGroupKey = "overdue" | "today" | "tomorrow" | "deposit" | "needs-info";

export type TodayRow = {
  actionLabel: string;
  name: string;
  summary: string;
  /** Ticket sheet tab the action opens. */
  tab: "overview" | "square" | "reply";
  ticketId: string;
};

/** `hiddenCount` rows were left out to keep the card short ("+N more"). */
export type TodayGroup = { hiddenCount: number; key: TodayGroupKey; label: string; rows: TodayRow[] };

const TODAY_GROUP_ROW_LIMIT = 3;

const TODAY_GROUP_LABELS: Record<TodayGroupKey, string> = {
  deposit: "Waiting on deposit",
  "needs-info": "Needs a price or details",
  overdue: "Overdue",
  today: "Today",
  tomorrow: "Tomorrow",
};
const TODAY_GROUP_ORDER: TodayGroupKey[] = ["overdue", "today", "tomorrow", "deposit", "needs-info"];

/**
 * The Board's "what do I do right now?" list, in fixed priority order. Each
 * ticket lands in the first group it fits, so nothing is listed twice; empty
 * groups are left out. Picked Up tickets never appear.
 */
export function buildTodayGroups(tickets: StudioBoardTicket[]): TodayGroup[] {
  const rows: Record<TodayGroupKey, TodayRow[]> = { deposit: [], "needs-info": [], overdue: [], today: [], tomorrow: [] };

  for (const ticket of tickets) {
    if (ticket.stage === "picked-up") {
      continue;
    }
    const isDelivery = ticket.fulfillmentMethod === "delivery";
    const base = { name: ticket.clientName, ticketId: ticket.id };
    const dueSoon = ticket.relativeDateLabel === "Today" || ticket.relativeDateLabel === "Tomorrow";
    const isPastDate = ticket.relativeDateLabel === "Yesterday" || ticket.relativeDateLabel.endsWith("past date");
    const hasPrice = ticket.totalAmount > 0 && !ticket.lockBakingBlockers.includes("Quote needed");
    const depositCovered = ticket.paymentStatus === "deposit-paid" || ticket.paymentStatus === "paid";
    const balanceSuffix = ticket.balanceDueAmount > 0 ? ` · ${formatWholeCurrency(ticket.balanceDueAmount)} due` : "";
    const dateSuffix = ticket.eventDate ? ` · ${formatShortEventDate(ticket.eventDate)}` : "";
    const fulfillment = `${isDelivery ? "Delivery" : "Pickup"}${ticket.timeWindow ? ` ${ticket.timeWindow}` : ""}`;

    if (ticket.kind === "order" && ticket.stage === "baking" && isPastDate) {
      rows.overdue.push({
        ...base,
        actionLabel: "Open",
        summary: `${ticket.relativeDateLabel} · ${ticket.itemConciseSummary}${balanceSuffix}`,
        tab: "overview",
      });
    } else if (ticket.kind === "order" && dueSoon) {
      rows[ticket.relativeDateLabel === "Today" ? "today" : "tomorrow"].push({
        ...base,
        actionLabel: "Open",
        summary: `${fulfillment} · ${ticket.itemConciseSummary}${balanceSuffix}`,
        tab: "overview",
      });
    } else if (ticket.stage === "quoted" && hasPrice && !depositCovered) {
      rows.deposit.push({
        ...base,
        actionLabel: "Open",
        summary: `${ticket.itemConciseSummary}${dateSuffix} · ${ticket.relativeDateLabel}`,
        tab: "overview",
      });
    } else if ((ticket.stage === "inquiries" || ticket.stage === "quoted") && !hasPrice) {
      rows["needs-info"].push({
        ...base,
        actionLabel: "Set price",
        summary: `${ticket.itemConciseSummary}${dateSuffix}`,
        tab: "square",
      });
    } else if (ticketNeedsReply(ticket)) {
      const flags = ticket.intakeReview.missingFlags;
      rows["needs-info"].push({
        ...base,
        actionLabel: "Reply",
        summary: `${flags.length === 1 ? `Missing: ${flags[0]}` : `${flags.length} details missing`}${dateSuffix}`,
        tab: "reply",
      });
    }
  }

  return TODAY_GROUP_ORDER.filter((key) => rows[key].length > 0).map((key) => ({
    hiddenCount: Math.max(0, rows[key].length - TODAY_GROUP_ROW_LIMIT),
    key,
    label: TODAY_GROUP_LABELS[key],
    rows: rows[key].slice(0, TODAY_GROUP_ROW_LIMIT),
  }));
}

/** An inquiry with no price yet: its card says "Set price" instead of "Mark Quoted". */
export function ticketNeedsPrice(ticket: {
  lockBakingBlockers: string[];
  stage: StudioBoardStage;
  totalAmount: number;
}): boolean {
  return (
    ticket.stage === "inquiries" &&
    (ticket.totalAmount <= 0 || ticket.lockBakingBlockers.includes("Quote needed"))
  );
}

export const PICKUP_PAY_METHODS = [
  { label: "Cash", value: "cash" },
  { label: "Venmo", value: "venmo" },
  { label: "Card", value: "card" },
] as const;

export type PickupPayMethod = (typeof PICKUP_PAY_METHODS)[number]["value"];

export function isPickupPayMethod(value: unknown): value is PickupPayMethod {
  return PICKUP_PAY_METHODS.some((method) => method.value === value);
}

/** One-tap "Paid $X at pickup": only for a Baking order that still owes money. */
export function getPickupPayOffer(
  ticket: Pick<StudioBoardTicket, "balanceDueAmount" | "kind" | "orderId" | "stage">,
): { amount: number; label: string } | null {
  if (ticket.kind !== "order" || !ticket.orderId || ticket.stage !== "baking" || ticket.balanceDueAmount <= 0.01) {
    return null;
  }
  const amount = Math.round(ticket.balanceDueAmount * 100) / 100;
  const money = Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
  return { amount, label: `Paid ${money} at pickup` };
}

/**
 * Where Undo sends a ticket after a one-tap move to `movedTo`, or null when the
 * move cannot be cleanly reversed (an inquiry that became an order).
 */
export function getStageMoveUndoTarget(
  ticket: { kind: "inquiry" | "order"; stage: StudioBoardStage },
  movedTo: StudioBoardStage,
): StudioBoardStage | null {
  if (ticket.kind === "inquiry") {
    return ticket.stage === "inquiries" && movedTo === "quoted" ? "inquiries" : null;
  }
  if (ticket.stage === "quoted" && movedTo === "baking") {
    return "quoted";
  }
  if (ticket.stage === "baking" && movedTo === "picked-up") {
    return "baking";
  }
  return null;
}

export function ticketNeedsReply(ticket: {
  intakeReview: Pick<StudioTicketIntakeReview, "missingFlags">;
  stage: StudioBoardStage;
}): boolean {
  const flags = ticket.intakeReview.missingFlags;
  if (flags.length === 0) {
    return false;
  }
  // Already baking or completed orders shouldn't trigger "Needs Reply" over a missing time window
  if (ticket.stage === "baking" || ticket.stage === "picked-up") {
    return flags.some((flag) => !/time window/i.test(flag));
  }
  return true;
}

const BUSINESS_TIME_ZONE = "America/Denver";
const DEFAULT_GOOGLE_REVIEW_URL = "https://www.google.com/search?q=The+Sweet+Fork+Centerville+Utah+reviews";
const DAY_MS = 24 * 60 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isJsonRecord(value: Json | null | undefined): value is Record<string, Json> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean);
}

function normalizePhoneDigits(phone: string | null | undefined): string {
  return phone ? phone.replace(/\D/g, "") : "";
}

function formatWholeCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
    minimumFractionDigits: 0,
    style: "currency",
  }).format(value);
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getBusinessDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function parseDateOnlyUtc(dateKey: string): Date {
  const clean = dateKey.slice(0, 10);
  return new Date(`${clean}T12:00:00.000Z`);
}

function shiftDateKey(dateKey: string, days: number): string {
  const d = parseDateOnlyUtc(dateKey);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function getDateBadgeParts(eventDate: string): { day: string; month: string } {
  const date = parseDateOnlyUtc(eventDate);
  if (Number.isNaN(date.getTime())) {
    return { day: "--", month: "TBD" };
  }
  const month = new Intl.DateTimeFormat("en-US", {
    month: "short",
    timeZone: "UTC",
  })
    .format(date)
    .toUpperCase();
  const day = String(date.getUTCDate()).padStart(2, "0");
  return { day, month };
}

/** "Wednesday, December 23" for customer-facing drafts; the raw value if it isn't a date. */
export function formatFriendlyEventDate(eventDate: string): string {
  const date = parseDateOnlyUtc(eventDate);
  if (!/^\d{4}-\d{2}-\d{2}/.test(eventDate) || Number.isNaN(date.getTime())) {
    return eventDate;
  }
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    weekday: "long",
  }).format(date);
}

/** "Sat, Dec 19" for compact rows; the raw value if it isn't a date. */
function formatShortEventDate(eventDate: string): string {
  const date = parseDateOnlyUtc(eventDate);
  if (!/^\d{4}-\d{2}-\d{2}/.test(eventDate) || Number.isNaN(date.getTime())) {
    return eventDate;
  }
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC", weekday: "short" }).format(date);
}

function computeRelativeDateLabel(eventDate: string, todayKey: string, status?: string): string {
  if (status === "completed" || status === "fulfilled") {
    return "Completed";
  }
  if (status === "cancelled") {
    return "Cancelled";
  }

  const diff = Math.round(
    (parseDateOnlyUtc(eventDate).getTime() - parseDateOnlyUtc(todayKey).getTime()) / DAY_MS,
  );

  if (diff === 0) {
    return "Today";
  }
  if (diff === 1) {
    return "Tomorrow";
  }
  if (diff === -1) {
    return "Yesterday";
  }
  if (diff < 0) {
    return `${Math.abs(diff)}d past date`;
  }
  return `In ${diff}d`;
}

export function buildSmsActionHref(phone: string | null | undefined, body: string): string | null {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 10) {
    return null;
  }
  const e164 =
    digits.length === 10
      ? `+1${digits}`
      : digits.startsWith("1") && digits.length === 11
        ? `+${digits}`
        : `+${digits}`;
  return `sms:${e164}?&body=${encodeURIComponent(body)}`;
}

export function buildMailtoActionHref(
  email: string | null | undefined,
  subject: string,
  body: string,
): string | null {
  const trimmed = readTrimmedString(email);
  if (!trimmed || !trimmed.includes("@")) {
    return null;
  }
  return `mailto:${trimmed}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function getProductDisplayName(productType: Enums<"product_type">, customLabel?: string | null): string {
  if (customLabel && customLabel.trim().length > 0) {
    return customLabel.trim();
  }
  switch (productType) {
    case "custom-cake":
      return "Custom Cake";
    case "wedding-cake":
      return "Wedding Cake";
    case "cupcakes":
      return "Cupcakes";
    case "sugar-cookies":
      return "Sugar Cookies";
    case "macarons":
      return "Macarons";
    case "diy-kit":
      return "DIY Kit";
    default:
      return "Custom Order";
  }
}

function formatItemQuantityLabel(item: {
  cookie_count: number | null;
  cupcake_count: number | null;
  kit_count: number | null;
  macaron_count: number | null;
  product_type: Enums<"product_type">;
  quantity: number;
  servings: number | null;
  wedding_servings: number | null;
}): string {
  switch (item.product_type) {
    case "custom-cake":
      return item.servings ? `${item.servings} servings` : `${item.quantity} cake${item.quantity === 1 ? "" : "s"}`;
    case "wedding-cake": {
      const servings = item.wedding_servings ?? item.servings;
      return servings ? `${servings} servings` : `${item.quantity} wedding cake`;
    }
    case "cupcakes": {
      const count = item.cupcake_count ?? item.quantity * 12;
      return `${count} cupcakes`;
    }
    case "sugar-cookies": {
      const count = item.cookie_count ?? item.quantity * 12;
      return `${count} cookies`;
    }
    case "macarons": {
      const count = item.macaron_count ?? item.quantity * 12;
      return `${count} macarons`;
    }
    case "diy-kit": {
      const count = item.kit_count ?? item.quantity;
      return `${count} kit${count === 1 ? "" : "s"}`;
    }
    default:
      return `${item.quantity} item${item.quantity === 1 ? "" : "s"}`;
  }
}

type TicketItemSourceRow = {
  color_palette?: string | null;
  cookie_count: number | null;
  cupcake_count: number | null;
  design_notes: string | null;
  flavor_notes: string | null;
  icing_style?: string | null;
  id: string;
  inspiration_notes?: string | null;
  kit_count: number | null;
  macaron_count: number | null;
  product_label: string | null;
  product_type: Enums<"product_type">;
  quantity: number;
  servings: number | null;
  shape?: string | null;
  size_label: string | null;
  tiers: number | null;
  topper_text?: string | null;
  wedding_servings: number | null;
};

function mapTicketItem(item: TicketItemSourceRow): StudioTicketItemSummary {
  return {
    colorPalette: readTrimmedString(item.color_palette),
    cookieCount: item.cookie_count,
    cupcakeCount: item.cupcake_count,
    designNotes: item.design_notes,
    flavorNotes: item.flavor_notes,
    icingStyle: readTrimmedString(item.icing_style),
    id: item.id,
    inspirationNotes: readTrimmedString(item.inspiration_notes),
    kitCount: item.kit_count,
    label: getProductDisplayName(item.product_type, item.product_label),
    macaronCount: item.macaron_count,
    productType: item.product_type,
    quantity: item.quantity,
    quantityLabel: formatItemQuantityLabel(item),
    servings: item.servings,
    shape: readTrimmedString(item.shape),
    sizeLabel: item.size_label,
    tiers: item.tiers,
    topperText: readTrimmedString(item.topper_text),
    weddingServings: item.wedding_servings,
  };
}

/**
 * Customer-safe one-line item summary ("8-inch Custom Cake (24 servings) + Cupcakes (24 cupcakes)").
 * Used for the order summary that Square shows on invoices.
 */
export function buildCustomerItemSummary(
  rows: ReadonlyArray<
    Pick<
      TicketItemSourceRow,
      | "cookie_count"
      | "cupcake_count"
      | "kit_count"
      | "macaron_count"
      | "product_label"
      | "product_type"
      | "quantity"
      | "servings"
      | "size_label"
      | "wedding_servings"
    >
  >,
): string {
  return rows
    .map((row) => {
      const sizePrefix = row.size_label?.trim() ? `${row.size_label.trim()} ` : "";
      return `${sizePrefix}${getProductDisplayName(row.product_type, row.product_label)} (${formatItemQuantityLabel(row)})`;
    })
    .join(" + ");
}

function formatBudgetLabel(
  meta: Record<string, Json> | null,
  budgetMin: number | null | undefined,
  budgetMax: number | null | undefined,
): string | null {
  let rangeLabel = meta ? readTrimmedString(meta.budgetRangeLabel) : null;
  const flexibilityLabel = meta ? readTrimmedString(meta.budgetFlexibilityLabel) : null;

  if (!rangeLabel) {
    const min = typeof budgetMin === "number" && budgetMin > 0 ? budgetMin : null;
    const max = typeof budgetMax === "number" && budgetMax > 0 ? budgetMax : null;
    if (min !== null && max !== null) {
      rangeLabel = `${formatWholeCurrency(min)} to ${formatWholeCurrency(max)}`;
    } else if (min !== null) {
      rangeLabel = `${formatWholeCurrency(min)}+`;
    } else if (max !== null) {
      rangeLabel = `Up to ${formatWholeCurrency(max)}`;
    }
  }

  if (!rangeLabel) {
    return null;
  }
  return flexibilityLabel ? `${rangeLabel} · ${flexibilityLabel}` : rangeLabel;
}

export function buildTicketRequestDetails(params: {
  additionalNotes: string | null | undefined;
  budgetMax?: number | null;
  budgetMin?: number | null;
  colorPalette?: string | null;
  dietaryNotes: string | null | undefined;
  guestCount?: number | null;
  howDidYouHear?: string | null;
  inspirationLinks?: string[];
  inspirationText?: string | null;
  instagramHandle?: string | null;
  metadata: Json | null | undefined;
  submittedAt?: string | null;
}): StudioTicketRequestDetails {
  const meta = isJsonRecord(params.metadata) ? params.metadata : null;
  const parsedNotes = parseCustomerAdditionalNotes(params.additionalNotes);
  const legacyDietary = readTrimmedString(params.dietaryNotes);
  const allergyParts = [parsedNotes.allergyNotes, legacyDietary].filter(
    (part, index, all): part is string => Boolean(part) && all.indexOf(part) === index,
  );

  return {
    allergyNotes: allergyParts.join(" · "),
    budgetLabel: formatBudgetLabel(meta, params.budgetMin, params.budgetMax),
    colorPalette: readTrimmedString(params.colorPalette) ?? "",
    customerNotes: parsedNotes.freeText,
    deliveryZip: meta ? readTrimmedString(meta.deliveryZip) : null,
    guestCount:
      typeof params.guestCount === "number" && params.guestCount > 0 ? params.guestCount : null,
    howDidYouHear: readTrimmedString(params.howDidYouHear),
    inspirationLinks: params.inspirationLinks ?? [],
    inspirationText: readTrimmedString(params.inspirationText) ?? "",
    instagramHandle: readTrimmedString(params.instagramHandle),
    requestedTimeWindow: parsedNotes.preferredTime ?? "",
    requestedVenue: parsedNotes.venueAddress ?? "",
    submittedAt: readTrimmedString(params.submittedAt),
  };
}

function buildConciseItemSummary(items: StudioTicketItemSummary[], fallbackSummary: string | null): string {
  if (items.length === 0) {
    return customerSafeSummary(fallbackSummary) || "Custom bakery request";
  }

  return items
    .map((item) => {
      const sizePrefix = item.sizeLabel ? `${item.sizeLabel} ` : "";
      return `${sizePrefix}${item.label} (${item.quantityLabel})`;
    })
    .join(" + ");
}

export function resolveInquiryStage(status: Enums<"inquiry_status">): StudioBoardStage | null {
  switch (status) {
    case "new":
    case "reviewing":
      return "inquiries";
    case "quoted":
    case "approved":
      return "quoted";
    default:
      return null;
  }
}

export function resolveOrderStage(status: Enums<"order_status">): StudioBoardStage | null {
  switch (status) {
    case "draft":
    case "quoted":
      return "quoted";
    case "confirmed":
    case "in-production":
      return "baking";
    case "fulfilled":
    case "completed":
      return "picked-up";
    default:
      return null;
  }
}

function getNextStageInfo(
  stage: StudioBoardStage,
  fulfillmentMethod: Enums<"fulfillment_method"> = "pickup",
): {
  actionLabel: string | null;
  nextStage: StudioBoardStage | null;
} {
  switch (stage) {
    case "inquiries":
      return { actionLabel: "Mark Quoted", nextStage: "quoted" };
    case "quoted":
      return { actionLabel: "Lock Baking", nextStage: "baking" };
    case "baking":
      return {
        actionLabel: fulfillmentMethod === "delivery" ? "Delivered" : "Picked Up",
        nextStage: "picked-up",
      };
    case "picked-up":
      return { actionLabel: null, nextStage: null };
  }
}

function computeTicketPaymentMetrics(params: {
  appliedCredits?: number;
  depositDueAmount: number;
  payments: Array<Pick<PaymentRow, "amount" | "payment_type" | "status">>;
  totalAmount: number;
}): {
  balanceDue: number;
  isPartialDeposit: boolean;
  paymentStatus: Enums<"payment_status">;
  squareProgressPercent: number;
  tipTotal: number;
  totalPaid: number;
} {
  const snapshot = calculateOrderPaymentSnapshot(
    {
      applied_credits: params.appliedCredits ?? 0,
      deposit_due_amount: params.depositDueAmount,
      total_amount: params.totalAmount,
    },
    params.payments,
  );

  return {
    balanceDue: snapshot.balanceDue,
    isPartialDeposit: snapshot.isPartialDeposit,
    paymentStatus: snapshot.paymentStatus,
    squareProgressPercent: snapshot.squareProgressPercent,
    tipTotal: snapshot.tipTotal,
    totalPaid: snapshot.totalPaid,
  };
}

export function buildFallbackIntakeReview(params: {
  additionalNotes: string | null;
  clientEmail: string;
  clientName: string;
  clientPhone: string;
  dietaryNotes: string | null;
  eventDate: string;
  eventType: string;
  fulfillmentMethod: Enums<"fulfillment_method">;
  items: StudioTicketItemSummary[];
  /** Time the customer already picked on the website; when present, don't ask again. */
  requestedTimeWindow?: string;
  /** Venue or address the customer already typed on the website; when present, don't ask again. */
  requestedVenue?: string;
  storedMetadata: Json | null | undefined;
  timeWindow: string;
  todayKey: string;
  venueAddress: string;
  venueName: string;
}): StudioTicketIntakeReview {
  const rootMeta = isJsonRecord(params.storedMetadata) ? params.storedMetadata : null;
  const storedIntake = rootMeta && isRecord(rootMeta.intakeReview) ? rootMeta.intakeReview : null;

  // Always recompute missingFlags & attentionNotes live from current fields (never trust stale snapshot flags)
  const missingFlags: string[] = [];
  const attentionNotes: string[] = [];

  const hasFlavor = params.items.some((item) => Boolean(item.flavorNotes?.trim()));
  if (params.items.length > 0 && !hasFlavor) {
    missingFlags.push("Flavor selection needed");
  }

  const hasCakeWithoutSizing = params.items.some(
    (item) =>
      (item.productType === "custom-cake" || item.productType === "wedding-cake") &&
      !item.servings &&
      !item.weddingServings &&
      !item.sizeLabel &&
      !item.tiers,
  );
  if (hasCakeWithoutSizing) {
    missingFlags.push("Cake size or guest count needed");
  }

  if (
    params.fulfillmentMethod === "delivery" &&
    !params.venueName.trim() &&
    !params.venueAddress.trim() &&
    !params.requestedVenue?.trim()
  ) {
    missingFlags.push("Delivery venue or address needed");
  }

  if (!params.timeWindow.trim() && !params.requestedTimeWindow?.trim()) {
    missingFlags.push(
      params.fulfillmentMethod === "delivery"
        ? "Delivery time window needed"
        : "Pickup time window needed",
    );
  }

  const daysUntil = Math.round(
    (parseDateOnlyUtc(params.eventDate).getTime() - parseDateOnlyUtc(params.todayKey).getTime()) /
      DAY_MS,
  );
  const isWedding = params.items.some((item) => item.productType === "wedding-cake");
  if (daysUntil >= 0 && ((isWedding && daysUntil < 28) || (!isWedding && daysUntil < 14))) {
    attentionNotes.push(`Short-lead date (${daysUntil}d away)`);
  }

  const combinedNotes = `${params.additionalNotes ?? ""} ${params.dietaryNotes ?? ""}`.toLowerCase();
  if (/(gluten|celiac|allergy|nut|peanut|dairy[- ]?free|vegan)/i.test(combinedNotes)) {
    attentionNotes.push("Dietary / allergen note — confirm shared home kitchen policy");
  }

  const firstName = params.clientName.trim().split(/\s+/)[0] || "there";
  const friendlyDate = formatFriendlyEventDate(params.eventDate);
  const askQuestions =
    missingFlags.length > 0
      ? ` Could you share a quick note on: ${missingFlags
          .map((flag) => flag.replace(/ needed$/i, "").toLowerCase())
          .join(", ")}?`
      : " Everything looks clear on my end—I'll put your custom quote together shortly!";

  const storedFlags = storedIntake ? readStringArray(storedIntake.missingFlags) : [];
  const storedFlagsMatchLive =
    storedIntake !== null &&
    storedFlags.length === missingFlags.length &&
    storedFlags.every((flag, idx) => flag === missingFlags[idx]);

  const smsDraft =
    (storedFlagsMatchLive ? readTrimmedString(storedIntake?.smsDraft) : null) ??
    `Hi ${firstName}! This is Melissa with The Sweet Fork. So excited about your ${params.eventType.toLowerCase()} order for ${friendlyDate}!${askQuestions}`;
  const emailSubject =
    (storedFlagsMatchLive ? readTrimmedString(storedIntake?.emailSubject) : null) ??
    `The Sweet Fork · ${params.eventType} on ${friendlyDate}`;
  const emailBody =
    (storedFlagsMatchLive ? readTrimmedString(storedIntake?.emailBody) : null) ??
    [
      `Hi ${firstName},`,
      "",
      `Thank you so much for reaching out to The Sweet Fork for your ${params.eventType.toLowerCase()} on ${friendlyDate}!`,
      missingFlags.length > 0
        ? `Before I send over your Square quote, could you confirm:\n${missingFlags.map((flag) => `- ${flag}`).join("\n")}`
        : "I have all the details I need to prepare your custom quote and Square deposit invoice.",
      "",
      "Warmly,",
      "Melissa",
      "The Sweet Fork · Centerville, UT",
    ].join("\n");

  const reviewedBy =
    storedFlagsMatchLive && storedIntake?.reviewedBy === "hydrogen" ? "hydrogen" : "instant-rules";

  return {
    attentionNotes,
    emailBody,
    emailSubject,
    generatedAt:
      (storedFlagsMatchLive ? readTrimmedString(storedIntake?.generatedAt) : null) ??
      new Date().toISOString(),
    mailtoHref: buildMailtoActionHref(params.clientEmail, emailSubject, emailBody),
    missingFlags,
    reviewedBy,
    smsDraft,
    smsHref: buildSmsActionHref(params.clientPhone, smsDraft),
    status: missingFlags.length > 0 ? "needs_follow_up" : "ready",
  };
}

const STUDIO_GCAL_SYNCED_MARKER_REGEX = /\[gcal:([^\s[\]]+)\]/i;
const STUDIO_GCAL_FUZZY_MARKER_REGEX = /\[gcal-match:([^\s[\]|]+)(?:\|([^\]]*))?\]/i;

export function resolveSkylightStatus(params: {
  calendarEntries: StudioBoardCalendarEntryRow[];
  inquiryId: string | null;
  orderId: string | null;
}): { label: string; status: SkylightSyncStatus } {
  const matching = params.calendarEntries.filter(
    (entry) =>
      (params.orderId && entry.order_id === params.orderId) ||
      (params.inquiryId && entry.inquiry_id === params.inquiryId),
  );

  if (matching.length === 0) {
    return { label: "Not on Skylight", status: "not_synced" };
  }

  // Only show "On Skylight" when an actual Google Calendar event ID marker is stored
  const hasSyncedGcalEvent = matching.some((entry) =>
    STUDIO_GCAL_SYNCED_MARKER_REGEX.test(entry.notes ?? ""),
  );

  if (hasSyncedGcalEvent) {
    return { label: "On Skylight", status: "synced" };
  }

  const hasFuzzy = matching.some((entry) => {
    const notes = entry.notes ?? "";
    const lower = notes.toLowerCase();
    return (
      STUDIO_GCAL_FUZZY_MARKER_REGEX.test(notes) ||
      lower.includes("gcal-fuzzy") ||
      lower.includes("fuzzy_match") ||
      lower.includes("fuzzy match")
    );
  });

  if (hasFuzzy) {
    return { label: "GCal Match", status: "fuzzy_match" };
  }

  return { label: "Not on Skylight", status: "not_synced" };
}

function resolveVipHistory(params: {
  clientEmail: string;
  clientId: string | null;
  clientPhone: string;
  currentOrderId: string | null;
  customerHistories: StudioBoardCustomerHistoryRow[];
}): { matchedCustomerId: string | null; vip: StudioTicketVipInfo } {
  const emailLower = params.clientEmail.trim().toLowerCase();
  const phoneDigits = normalizePhoneDigits(params.clientPhone);

  const matched = params.customerHistories.find((cust) => {
    if (params.clientId && cust.id === params.clientId) {
      return true;
    }
    if (emailLower && cust.email?.trim().toLowerCase() === emailLower) {
      return true;
    }
    if (phoneDigits.length >= 10 && normalizePhoneDigits(cust.phone) === phoneDigits) {
      return true;
    }
    return false;
  });

  if (!matched) {
    return {
      matchedCustomerId: params.clientId,
      vip: {
        badgeLabel: "",
        customerNotes: null,
        isReturningVip: false,
        lifetimeSpend: 0,
        pastFlavorNotes: [],
        pastOrderCount: 0,
      },
    };
  }

  const pastOrders = (matched.orders ?? []).filter(
    (order) =>
      order.status !== "cancelled" &&
      order.status !== "draft" &&
      order.id !== params.currentOrderId,
  );

  const pastOrderCount = pastOrders.length;
  const lifetimeSpend = roundMoney(
    pastOrders.reduce((sum, order) => sum + (order.total_amount ?? 0), 0),
  );

  const flavorSet = new Set<string>();
  for (const order of pastOrders) {
    for (const item of order.order_items ?? []) {
      const f = readTrimmedString(item.flavor_notes);
      if (f) {
        flavorSet.add(f);
      }
    }
  }

  const isReturningVip = pastOrderCount >= 1;
  const badgeLabel = isReturningVip
    ? `${pastOrderCount} past order${pastOrderCount === 1 ? "" : "s"}${lifetimeSpend > 0 ? ` · ${formatWholeCurrency(lifetimeSpend)}` : ""}`
    : "";

  return {
    matchedCustomerId: matched.id,
    vip: {
      badgeLabel,
      customerNotes: matched.notes,
      isReturningVip,
      lifetimeSpend,
      pastFlavorNotes: Array.from(flavorSet).slice(0, 4),
      pastOrderCount,
    },
  };
}

export function getLockBakingBlockers(input: {
  finalizedPrice: number | null | undefined;
  fulfillmentMethod: Enums<"fulfillment_method">;
  timeWindow: string | null | undefined;
  venueAddress: string | null | undefined;
}): string[] {
  const blockers: string[] = [];

  if (
    typeof input.finalizedPrice !== "number" ||
    !Number.isFinite(input.finalizedPrice) ||
    input.finalizedPrice <= 0
  ) {
    blockers.push("Quote needed");
  }

  if (!input.timeWindow || input.timeWindow.trim().length === 0) {
    blockers.push(
      input.fulfillmentMethod === "delivery" ? "Add delivery time" : "Add pickup time",
    );
  }

  if (
    input.fulfillmentMethod === "delivery" &&
    (!input.venueAddress || input.venueAddress.trim().length === 0)
  ) {
    blockers.push("Add delivery address");
  }

  return blockers;
}

export function shouldHidePickedUpOrderFromBoard(params: {
  completedAt?: string | null;
  eventDate: string;
  fulfilledAt?: string | null;
  metadata: Json | null | undefined;
  todayKey: string;
  windowDays?: number;
}): boolean {
  const windowDays = params.windowDays ?? PICKED_UP_BOARD_WINDOW_DAYS;
  const meta = isJsonRecord(params.metadata) ? params.metadata : null;
  if (meta && readTrimmedString(meta.boardDismissedAt)) {
    return true;
  }

  const completionTimestamp =
    readTrimmedString(params.completedAt) ?? readTrimmedString(params.fulfilledAt);
  const referenceDateKey = completionTimestamp
    ? completionTimestamp.slice(0, 10)
    : params.eventDate;

  const cutoffKey = shiftDateKey(params.todayKey, -windowDays);
  return referenceDateKey < cutoffKey;
}

export function buildStudioBoardTickets(params: {
  calendarEntries: StudioBoardCalendarEntryRow[];
  customerHistories: StudioBoardCustomerHistoryRow[];
  googleReviewUrl?: string;
  inquiries: StudioBoardInquirySource[];
  /** Inspiration links the customer submitted, keyed by inquiry id. */
  inquiryReferenceLinks?: ReadonlyMap<string, string[]>;
  orders: StudioBoardOrderSource[];
  reviewedCustomerIds?: Set<string>;
  reviewedNamesLower?: Set<string>;
  reviewedOrderIds?: Set<string>;
  todayKey: string;
}): StudioBoardTicket[] {
  const googleReviewUrl = params.googleReviewUrl || DEFAULT_GOOGLE_REVIEW_URL;
  const reviewedCustomerIds = params.reviewedCustomerIds ?? new Set<string>();
  const reviewedNamesLower = params.reviewedNamesLower ?? new Set<string>();
  const reviewedOrderIds = params.reviewedOrderIds ?? new Set<string>();

  // Only hide an inquiry from the Board once it has an active MAIN order (tasting/rental/other orders keep the inquiry visible)
  const convertedInquiryIds = new Set(
    params.orders
      .filter(
        (order) =>
          order.status !== "cancelled" &&
          Boolean(order.inquiry_id) &&
          (order.order_kind ?? "main") === "main",
      )
      .map((order) => order.inquiry_id as string),
  );

  // Sum applied tasting/auxiliary credits pointing to each target order
  const appliedCreditsByOrderId = new Map<string, number>();
  for (const order of params.orders) {
    if (
      order.status !== "cancelled" &&
      order.credit_toward_order_id &&
      typeof order.credit_amount === "number" &&
      order.credit_amount > 0
    ) {
      const prev = appliedCreditsByOrderId.get(order.credit_toward_order_id) ?? 0;
      appliedCreditsByOrderId.set(
        order.credit_toward_order_id,
        roundMoney(prev + order.credit_amount),
      );
    }
  }

  const tickets: StudioBoardTicket[] = [];

  for (const inquiry of params.inquiries) {
    if (inquiry.archived_at || convertedInquiryIds.has(inquiry.id)) {
      continue;
    }

    const stage = resolveInquiryStage(inquiry.status);
    if (!stage) {
      continue;
    }

    const sortedItems = [...(inquiry.inquiry_items ?? [])].sort(
      (a, b) => a.sort_order - b.sort_order,
    );
    const mappedItems: StudioTicketItemSummary[] = sortedItems.map(mapTicketItem);

    const currentQuote = (inquiry.inquiry_quotes ?? []).find(
      (q) => q.is_current && q.status === "finalized",
    );
    const totalAmount = currentQuote
      ? roundMoney(currentQuote.final_price)
      : inquiry.estimated_max ?? inquiry.estimated_min ?? 0;
    const depositDueAmount = currentQuote
      ? roundMoney(currentQuote.deposit_amount)
      : roundMoney(totalAmount * 0.5);

    const estimatedRangeLabel =
      inquiry.estimated_min !== null && inquiry.estimated_max !== null
        ? `${formatWholeCurrency(inquiry.estimated_min)}–${formatWholeCurrency(inquiry.estimated_max)}`
        : inquiry.estimated_min !== null
          ? `${formatWholeCurrency(inquiry.estimated_min)}+`
          : null;

    const pinnedNote =
      (inquiry.inquiry_notes ?? []).find((n) => n.is_pinned) ??
      (inquiry.inquiry_notes ?? [])[0] ??
      null;

    const timeWindow = inquiry.delivery_window ?? inquiry.event_time ?? "";
    const venueName = inquiry.venue_name ?? "";
    const venueAddress = inquiry.venue_address ?? "";
    const request = buildTicketRequestDetails({
      additionalNotes: inquiry.additional_notes,
      budgetMax: inquiry.budget_max,
      budgetMin: inquiry.budget_min,
      colorPalette: inquiry.color_palette,
      dietaryNotes: inquiry.dietary_notes,
      guestCount: inquiry.guest_count,
      howDidYouHear: inquiry.how_did_you_hear,
      inspirationLinks: params.inquiryReferenceLinks?.get(inquiry.id) ?? [],
      inspirationText: inquiry.inspiration_text,
      instagramHandle: inquiry.instagram_handle,
      metadata: inquiry.metadata,
      submittedAt: inquiry.submitted_at,
    });

    const intakeReview = buildFallbackIntakeReview({
      additionalNotes: inquiry.additional_notes,
      clientEmail: inquiry.customer_email,
      clientName: inquiry.customer_name,
      clientPhone: inquiry.customer_phone,
      dietaryNotes: inquiry.dietary_notes,
      eventDate: inquiry.event_date,
      eventType: inquiry.event_type,
      fulfillmentMethod: inquiry.fulfillment_method,
      items: mappedItems,
      requestedTimeWindow: request.requestedTimeWindow,
      requestedVenue: request.requestedVenue,
      storedMetadata: inquiry.metadata,
      timeWindow,
      todayKey: params.todayKey,
      venueAddress,
      venueName,
    });

    const skylight = resolveSkylightStatus({
      calendarEntries: params.calendarEntries,
      inquiryId: inquiry.id,
      orderId: null,
    });

    const { matchedCustomerId, vip } = resolveVipHistory({
      clientEmail: inquiry.customer_email,
      clientId: inquiry.customer_id,
      clientPhone: inquiry.customer_phone,
      currentOrderId: null,
      customerHistories: params.customerHistories,
    });

    const meta = isJsonRecord(inquiry.metadata) ? inquiry.metadata : null;
    const referenceCode =
      (meta && readTrimmedString(meta.referenceCode)) ??
      `SF-${inquiry.id.slice(0, 8).toUpperCase()}`;

    const { day: dateBadgeDay, month: dateBadgeMonth } = getDateBadgeParts(inquiry.event_date);
    const nextStageInfo = getNextStageInfo(stage, inquiry.fulfillment_method);
    const firstName = inquiry.customer_name.trim().split(/\s+/)[0] || "there";
    const reviewSmsDraft = `Hi ${firstName}! Thank you again for letting The Sweet Fork bake for your ${inquiry.event_type.toLowerCase()}! If you loved your treats, a quick Google review means the world to my small studio: ${googleReviewUrl}`;

    tickets.push({
      appliedCreditsTotal: 0,
      balanceDueAmount: totalAmount,
      clientEmail: inquiry.customer_email,
      clientId: matchedCustomerId,
      clientName: inquiry.customer_name,
      clientPhone: inquiry.customer_phone,
      creditAmount: 0,
      creditTowardOrderId: null,
      dateBadgeDay,
      dateBadgeMonth,
      depositDueAmount,
      designNotes:
        mappedItems
          .map((item) => item.designNotes)
          .filter(Boolean)
          .join(" · ") || "",
      estimatedRangeLabel,
      eventDate: inquiry.event_date,
      eventType: inquiry.event_type,
      flavorSummary:
        mappedItems
          .map((item) => item.flavorNotes)
          .filter(Boolean)
          .join(" · ") || "",
      fulfillmentMethod: inquiry.fulfillment_method,
      hasLeftReview:
        (matchedCustomerId !== null && reviewedCustomerIds.has(matchedCustomerId)) ||
        reviewedNamesLower.has(inquiry.customer_name.trim().toLowerCase()),
      id: `inq:${inquiry.id}`,
      inquiryId: inquiry.id,
      intakeReview,
      isPartialDeposit: false,
      isRentalOverdue: false,
      itemConciseSummary: buildConciseItemSummary(mappedItems, inquiry.internal_summary),
      items: mappedItems,
      kind: "inquiry",
      // Only Studio-written notes; the wizard's auto summary is not a kitchen note.
      kitchenNotes: pinnedNote?.note_body ?? "",
      lockBakingBlockers: getLockBakingBlockers({
        finalizedPrice: currentQuote?.final_price ?? 0,
        fulfillmentMethod: inquiry.fulfillment_method,
        timeWindow,
        venueAddress: inquiry.venue_address,
      }),
      nextStage: nextStageInfo.nextStage,
      nextStageActionLabel: nextStageInfo.actionLabel,
      orderId: null,
      orderKind: "main",
      paymentStatus: "unpaid",
      pinnedNoteId: pinnedNote?.id ?? null,
      preferredContact: inquiry.preferred_contact,
      primaryItemId: mappedItems[0]?.id ?? null,
      rawStatus: inquiry.status,
      referenceCode,
      relativeDateLabel: computeRelativeDateLabel(inquiry.event_date, params.todayKey),
      rentalDepositAmount: 0,
      request,
      rentalItem: "",
      rentalReturnBy: "",
      rentalReturned: false,
      reviewSmsDraft,
      reviewSmsHref: buildSmsActionHref(inquiry.customer_phone, reviewSmsDraft),
      skylightLabel: skylight.label,
      skylightStatus: skylight.status,
      squareInvoiceNumber: null,
      squareInvoiceUrl: null,
      squareProgressPercent: 0,
      squareStatus: null,
      squareSyncNeedsReview: false,
      squareSyncReviewReason: null,
      stage,
      timeWindow,
      totalAmount,
      totalPaidAmount: 0,
      venueAddress,
      venueName,
      vip,
    });
  }

  for (const order of params.orders) {
    const stage = resolveOrderStage(order.status);
    if (!stage) {
      continue;
    }

    if (
      stage === "picked-up" &&
      !(order.rental_item && !order.rental_returned) &&
      shouldHidePickedUpOrderFromBoard({
        completedAt: order.completed_at,
        eventDate: order.event_date,
        fulfilledAt: order.fulfilled_at,
        metadata: order.metadata,
        todayKey: params.todayKey,
      })
    ) {
      continue;
    }

    const sortedItems = [...(order.order_items ?? [])].sort(
      (a, b) => a.sort_order - b.sort_order,
    );
    const mappedItems: StudioTicketItemSummary[] = sortedItems.map(mapTicketItem);

    const effectiveDeposit =
      order.deposit_due_amount > 0
        ? order.deposit_due_amount
        : roundMoney(order.total_amount * 0.5);

    const paymentMetrics = computeTicketPaymentMetrics({
      depositDueAmount: order.deposit_due_amount,
      payments: order.payments ?? [],
      totalAmount: order.total_amount,
    });

    const orderMeta = isJsonRecord(order.metadata) ? order.metadata : null;
    const squareInvoiceNumber = orderMeta ? readTrimmedString(orderMeta.squareInvoiceNumber) : null;
    const squareInvoiceUrl = orderMeta ? readTrimmedString(orderMeta.squareInvoiceUrl) : null;
    const squareStatus = orderMeta ? readTrimmedString(orderMeta.squareInvoiceStatus) : null;
    const workflowDesignNotes = orderMeta ? readTrimmedString(orderMeta.designNotes) : null;

    const contactOverride =
      orderMeta && isRecord(orderMeta.contactOverride) ? orderMeta.contactOverride : null;
    const clientName =
      (contactOverride && readTrimmedString(contactOverride.name)) ??
      order.customers?.full_name ??
      "Sweet Fork Client";
    const clientEmail =
      (contactOverride && readTrimmedString(contactOverride.email)) ??
      order.customers?.email ??
      "";
    const clientPhone =
      (contactOverride && readTrimmedString(contactOverride.phone)) ??
      order.customers?.phone ??
      "";
    const preferredContact = order.customers?.preferred_contact ?? "text";

    const pinnedNote =
      (order.order_notes ?? []).find((n) => n.is_pinned) ??
      (order.order_notes ?? [])[0] ??
      null;

    const timeWindow = order.fulfillment_window ?? "";
    const venueName = order.venue_name ?? "";
    const venueAddress = order.venue_address ?? order.delivery_address ?? "";
    const linkedInquiry = order.inquiries;
    const request = buildTicketRequestDetails({
      additionalNotes: linkedInquiry?.additional_notes ?? null,
      budgetMax: linkedInquiry?.budget_max,
      budgetMin: linkedInquiry?.budget_min,
      colorPalette: linkedInquiry?.color_palette,
      dietaryNotes: linkedInquiry?.dietary_notes ?? null,
      guestCount: linkedInquiry?.guest_count,
      howDidYouHear: linkedInquiry?.how_did_you_hear,
      inspirationLinks: order.inquiry_id
        ? (params.inquiryReferenceLinks?.get(order.inquiry_id) ?? [])
        : [],
      inspirationText: linkedInquiry?.inspiration_text,
      instagramHandle: linkedInquiry?.instagram_handle ?? order.customers?.instagram_handle,
      metadata: linkedInquiry?.metadata ?? null,
      submittedAt: linkedInquiry?.submitted_at,
    });

    const intakeReview = buildFallbackIntakeReview({
      additionalNotes: order.inquiries?.additional_notes ?? null,
      clientEmail,
      clientName,
      clientPhone,
      dietaryNotes: order.inquiries?.dietary_notes ?? null,
      eventDate: order.event_date,
      eventType: order.event_type,
      fulfillmentMethod: order.fulfillment_method,
      items: mappedItems,
      requestedTimeWindow: request.requestedTimeWindow,
      requestedVenue: request.requestedVenue,
      storedMetadata: order.inquiries?.metadata ?? null,
      timeWindow,
      todayKey: params.todayKey,
      venueAddress,
      venueName,
    });

    const skylight = resolveSkylightStatus({
      calendarEntries: params.calendarEntries,
      inquiryId: order.inquiry_id,
      orderId: order.id,
    });

    const { matchedCustomerId, vip } = resolveVipHistory({
      clientEmail,
      clientId: order.customer_id,
      clientPhone,
      currentOrderId: order.id,
      customerHistories: params.customerHistories,
    });

    const inqMeta = isJsonRecord(order.inquiries?.metadata) ? order.inquiries.metadata : null;
    const referenceCode =
      (inqMeta && readTrimmedString(inqMeta.referenceCode)) ??
      `ORD-${order.id.slice(0, 8).toUpperCase()}`;

    const { day: dateBadgeDay, month: dateBadgeMonth } = getDateBadgeParts(order.event_date);
    const nextStageInfo = getNextStageInfo(stage, order.fulfillment_method);
    const firstName = clientName.trim().split(/\s+/)[0] || "there";
    const reviewSmsDraft = `Hi ${firstName}! Thank you so much for trusting The Sweet Fork with your ${order.event_type.toLowerCase()}! If you have 30 seconds, a Google review helps my Centerville bakery so much: ${googleReviewUrl}`;

    const orderKind: Enums<"order_kind"> = order.order_kind ?? "main";
    const appliedCreditsTotal = appliedCreditsByOrderId.get(order.id) ?? 0;
    const effectiveBalanceDue = Math.max(
      roundMoney(paymentMetrics.balanceDue - appliedCreditsTotal),
      0,
    );

    const rentalItem = order.rental_item?.trim() ?? "";
    const rentalReturnBy = order.rental_return_by?.trim() ?? "";
    const rentalReturned = Boolean(order.rental_returned);
    const isRentalOverdue = Boolean(
      rentalItem && !rentalReturned && rentalReturnBy && rentalReturnBy < params.todayKey,
    );

    const hasActiveRefund = (order.payments ?? []).some(
      (p) => p.status !== "voided" && (p.payment_type === "refund" || p.amount < 0),
    );
    const squareSyncNeedsReview =
      Boolean(orderMeta?.squareSyncNeedsReview) || hasActiveRefund;
    const squareSyncReviewReason =
      (orderMeta ? readTrimmedString(orderMeta.squareSyncReviewReason) : null) ??
      (hasActiveRefund
        ? "Order has a refund — automatic Square sync is paused; check Square manually for any new payments."
        : null);

    tickets.push({
      appliedCreditsTotal,
      balanceDueAmount: effectiveBalanceDue,
      clientEmail,
      clientId: matchedCustomerId,
      clientName,
      clientPhone,
      creditAmount: roundMoney(order.credit_amount ?? 0),
      creditTowardOrderId: order.credit_toward_order_id ?? null,
      dateBadgeDay,
      dateBadgeMonth,
      depositDueAmount: effectiveDeposit,
      designNotes:
        mappedItems
          .map((item) => item.designNotes)
          .filter(Boolean)
          .join(" · ") ||
        workflowDesignNotes ||
        "",
      estimatedRangeLabel: null,
      eventDate: order.event_date,
      eventType: order.event_type,
      flavorSummary:
        mappedItems
          .map((item) => item.flavorNotes)
          .filter(Boolean)
          .join(" · ") || "",
      fulfillmentMethod: order.fulfillment_method,
      hasLeftReview:
        reviewedOrderIds.has(order.id) ||
        (matchedCustomerId !== null && reviewedCustomerIds.has(matchedCustomerId)) ||
        reviewedNamesLower.has(clientName.trim().toLowerCase()),
      id: `ord:${order.id}`,
      inquiryId: order.inquiry_id,
      intakeReview,
      isPartialDeposit: paymentMetrics.isPartialDeposit,
      isRentalOverdue,
      itemConciseSummary: buildConciseItemSummary(mappedItems, order.internal_summary),
      items: mappedItems,
      kind: "order",
      // internal_summary is the customer-facing Square summary, not a kitchen note.
      kitchenNotes:
        pinnedNote?.note_body ??
        order.production_notes ??
        sortedItems[0]?.kitchen_notes ??
        "",
      lockBakingBlockers: getLockBakingBlockers({
        finalizedPrice: order.total_amount,
        fulfillmentMethod: order.fulfillment_method,
        timeWindow,
        venueAddress: order.delivery_address ?? order.venue_address,
      }),
      nextStage: nextStageInfo.nextStage,
      nextStageActionLabel: nextStageInfo.actionLabel,
      orderId: order.id,
      orderKind,
      paymentStatus: paymentMetrics.paymentStatus,
      pinnedNoteId: pinnedNote?.id ?? null,
      preferredContact,
      primaryItemId: mappedItems[0]?.id ?? null,
      rawStatus: order.status,
      referenceCode,
      relativeDateLabel: computeRelativeDateLabel(
        order.event_date,
        params.todayKey,
        order.status,
      ),
      rentalDepositAmount: roundMoney(order.rental_deposit_amount ?? 0),
      request,
      rentalItem,
      rentalReturnBy,
      rentalReturned,
      reviewSmsDraft,
      reviewSmsHref: buildSmsActionHref(clientPhone, reviewSmsDraft),
      skylightLabel: skylight.label,
      skylightStatus: skylight.status,
      squareInvoiceNumber,
      squareInvoiceUrl,
      squareProgressPercent: paymentMetrics.squareProgressPercent,
      squareStatus,
      squareSyncNeedsReview,
      squareSyncReviewReason,
      stage,
      timeWindow,
      totalAmount: order.total_amount,
      totalPaidAmount: paymentMetrics.totalPaid,
      venueAddress,
      venueName,
      vip,
    });
  }

  return tickets.sort((a, b) => {
    if (a.stage === "picked-up" && b.stage === "picked-up") {
      return b.eventDate.localeCompare(a.eventDate) || a.clientName.localeCompare(b.clientName);
    }
    return a.eventDate.localeCompare(b.eventDate) || a.clientName.localeCompare(b.clientName);
  });
}

export function resolveUpcomingWeekendWindow(referenceDate: Date | string): {
  fridayDate: string;
  sundayDate: string;
  windowLabel: string;
} {
  const baseKey =
    typeof referenceDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(referenceDate)
      ? referenceDate.slice(0, 10)
      : getBusinessDateKey(
          typeof referenceDate === "string" ? new Date(referenceDate) : referenceDate,
        );

  const utcNoon = parseDateOnlyUtc(baseKey);
  const dayOfWeek = utcNoon.getUTCDay(); // 0 = Sun, 1 = Mon ... 5 = Fri, 6 = Sat
  let daysToFriday = 0;

  if (dayOfWeek === 0) {
    daysToFriday = -2;
  } else if (dayOfWeek === 6) {
    daysToFriday = -1;
  } else {
    daysToFriday = 5 - dayOfWeek;
  }

  const fridayDate = shiftDateKey(baseKey, daysToFriday);
  const sundayDate = shiftDateKey(fridayDate, 2);

  const fmt = new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const windowLabel = `${fmt.format(parseDateOnlyUtc(fridayDate))} – ${fmt.format(parseDateOnlyUtc(sundayDate))}`;

  return {
    fridayDate,
    sundayDate,
    windowLabel,
  };
}

export function buildWeekendBakeSheetTally(
  tickets: StudioBoardTicket[],
  referenceDate: Date | string = new Date(),
): WeekendBakeSheetTally {
  const { fridayDate, sundayDate, windowLabel } = resolveUpcomingWeekendWindow(referenceDate);

  const weekendBaking = tickets.filter(
    (ticket) =>
      ticket.stage === "baking" &&
      ticket.eventDate >= fridayDate &&
      ticket.eventDate <= sundayDate,
  );

  let cakesCount = 0;
  let cakeServingsTotal = 0;
  let cupcakesCount = 0;
  let cookiesCount = 0;
  let macaronsCount = 0;
  let diyKitsCount = 0;
  let pickupCount = 0;
  let deliveryCount = 0;

  const flavorCounts = new Map<string, { count: number; label: string }>();

  for (const ticket of weekendBaking) {
    if (ticket.fulfillmentMethod === "delivery") {
      deliveryCount += 1;
    } else {
      pickupCount += 1;
    }

    for (const item of ticket.items) {
      if (item.productType === "custom-cake" || item.productType === "wedding-cake") {
        cakesCount += item.quantity || 1;
        cakeServingsTotal += item.weddingServings ?? item.servings ?? 0;
      } else if (item.productType === "cupcakes") {
        cupcakesCount += item.cupcakeCount ?? item.quantity * 12;
      } else if (item.productType === "sugar-cookies") {
        cookiesCount += item.cookieCount ?? item.quantity * 12;
      } else if (item.productType === "macarons") {
        macaronsCount += item.macaronCount ?? item.quantity * 12;
      } else if (item.productType === "diy-kit") {
        diyKitsCount += item.kitCount ?? item.quantity;
      }

      if (item.flavorNotes) {
        for (const token of item.flavorNotes.split(/[,;/·]+/)) {
          const cleaned = token.trim();
          if (!cleaned) {
            continue;
          }
          const key = cleaned.toLowerCase();
          const prev = flavorCounts.get(key);
          if (prev) {
            prev.count += 1;
          } else {
            flavorCounts.set(key, { count: 1, label: cleaned });
          }
        }
      }
    }
  }

  const cupcakesDozen = roundMoney(cupcakesCount / 12);
  const cookiesDozen = roundMoney(cookiesCount / 12);
  const macaronsDozen = roundMoney(macaronsCount / 12);

  const lines: WeekendBakeSheetLine[] = [];
  if (cakesCount > 0) {
    lines.push({
      category: "Cakes",
      countLabel: `${cakesCount} cake${cakesCount === 1 ? "" : "s"}`,
      detail: cakeServingsTotal > 0 ? `${cakeServingsTotal} total servings` : "Custom sizing",
    });
  }
  if (cupcakesCount > 0) {
    lines.push({
      category: "Cupcakes",
      countLabel: `${cupcakesDozen} doz`,
      detail: `${cupcakesCount} individual cupcakes`,
    });
  }
  if (cookiesCount > 0) {
    lines.push({
      category: "Sugar Cookies",
      countLabel: `${cookiesDozen} doz`,
      detail: `${cookiesCount} hand-iced cookies`,
    });
  }
  if (macaronsCount > 0) {
    lines.push({
      category: "Macarons",
      countLabel: `${macaronsDozen} doz`,
      detail: `${macaronsCount} French macarons`,
    });
  }
  if (diyKitsCount > 0) {
    lines.push({
      category: "DIY Kits",
      countLabel: `${diyKitsCount} kit${diyKitsCount === 1 ? "" : "s"}`,
      detail: "Boxed cookie decorating kits",
    });
  }

  const flavorBatches = Array.from(flavorCounts.values())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((entry) => ({ count: entry.count, flavor: entry.label }));

  return {
    cakesCount,
    cakeServingsTotal,
    cookiesCount,
    cookiesDozen,
    cupcakesCount,
    cupcakesDozen,
    deliveryCount,
    diyKitsCount,
    flavorBatches,
    fridayDate,
    lines,
    macaronsCount,
    macaronsDozen,
    pickupCount,
    sundayDate,
    totalOrders: weekendBaking.length,
    windowLabel,
  };
}

export function buildCopyForSquareSummary(params: {
  clientEmail: string;
  clientName: string;
  clientPhone: string;
  depositDueAmount: number;
  eventDate: string;
  eventType: string;
  fulfillmentMethod: Enums<"fulfillment_method">;
  itemSummary: string;
  timeWindow: string;
  totalAmount: number;
}): string {
  const balanceAmount = Math.max(roundMoney(params.totalAmount - params.depositDueAmount), 0);
  const balanceDueDate = shiftDateKey(params.eventDate, -1);

  return [
    `The Sweet Fork · Square Invoice Summary`,
    `Client: ${params.clientName}${params.clientEmail ? ` · ${params.clientEmail}` : ""}${params.clientPhone ? ` · ${params.clientPhone}` : ""}`,
    `Event: ${params.eventType} on ${params.eventDate} (${params.fulfillmentMethod === "delivery" ? "Delivery" : "Centerville Pickup"}${params.timeWindow ? ` · ${params.timeWindow}` : ""})`,
    `Items: ${params.itemSummary}`,
    `Total: ${formatWholeCurrency(params.totalAmount)}`,
    `50% Deposit Due Now: ${formatWholeCurrency(params.depositDueAmount)}`,
    `Remaining Balance (due ${balanceDueDate}): ${formatWholeCurrency(balanceAmount)}`,
  ].join("\n");
}

export async function getStudioBoardPageData(): Promise<StudioBoardPageData> {
  const todayKey = getBusinessDateKey();
  const squareConfigured = Boolean(process.env.SQUARE_ACCESS_TOKEN?.trim());

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const adminKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !adminKey) {
    const weekendTally = buildWeekendBakeSheetTally([], todayKey);
    return {
      countsByStage: {
        baking: 0,
        inquiries: 0,
        "picked-up": 0,
        quoted: 0,
      },
      googleReviewUrl: process.env.NEXT_PUBLIC_GOOGLE_REVIEW_URL?.trim() || DEFAULT_GOOGLE_REVIEW_URL,
      recipePresets: [...STUDIO_RECIPE_PRESETS],
      squareConfigured,
      tickets: [],
      todayKey,
      weekendTally,
    };
  }

  const supabase = createClient<Database>(url, adminKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const recentOrderCutoffKey = shiftDateKey(todayKey, -(PICKED_UP_BOARD_WINDOW_DAYS + 14));
  const recentOrderCutoffIso = `${recentOrderCutoffKey}T00:00:00.000Z`;

  const ordersSelectModern =
    "id, customer_id, inquiry_id, order_kind, credit_toward_order_id, credit_amount, rental_item, rental_deposit_amount, rental_return_by, rental_returned, completed_at, fulfilled_at, event_date, event_type, fulfillment_method, fulfillment_window, venue_name, venue_address, delivery_address, total_amount, deposit_due_amount, balance_due_amount, payment_status, status, internal_summary, production_notes, metadata, customers(id, full_name, email, phone, preferred_contact, notes, instagram_handle), inquiries(id, metadata, additional_notes, dietary_notes, guest_count, budget_min, budget_max, color_palette, inspiration_text, instagram_handle, how_did_you_hear, submitted_at), order_items(id, product_label, product_type, quantity, servings, wedding_servings, cupcake_count, cookie_count, macaron_count, kit_count, size_label, tiers, shape, icing_style, topper_text, color_palette, flavor_notes, design_notes, kitchen_notes, line_total, sort_order), order_notes(id, note_body, is_pinned, created_at), payments(amount, payment_type, status)";

  const ordersSelectLegacy =
    "id, customer_id, inquiry_id, completed_at, fulfilled_at, event_date, event_type, fulfillment_method, fulfillment_window, venue_name, venue_address, delivery_address, total_amount, deposit_due_amount, balance_due_amount, payment_status, status, internal_summary, production_notes, metadata, customers(id, full_name, email, phone, preferred_contact, notes, instagram_handle), inquiries(id, metadata, additional_notes, dietary_notes, guest_count, budget_min, budget_max, color_palette, inspiration_text, instagram_handle, how_did_you_hear, submitted_at), order_items(id, product_label, product_type, quantity, servings, wedding_servings, cupcake_count, cookie_count, macaron_count, kit_count, size_label, tiers, shape, icing_style, topper_text, color_palette, flavor_notes, design_notes, kitchen_notes, line_total, sort_order), order_notes(id, note_body, is_pinned, created_at), payments(amount, payment_type, status)";

  const [
    inquiriesRes,
    initialOrdersRes,
    customersRes,
    calendarRes,
    testimonialsRes,
    settingsRes,
    productPricesRes,
  ] = await Promise.all([
    supabase
      .from("inquiries")
      .select(
        "id, customer_id, customer_name, customer_email, customer_phone, preferred_contact, instagram_handle, how_did_you_hear, event_date, event_time, event_type, fulfillment_method, delivery_window, venue_name, venue_address, guest_count, budget_min, budget_max, estimated_min, estimated_max, color_palette, dietary_notes, additional_notes, inspiration_text, internal_summary, metadata, status, submitted_at, archived_at, inquiry_items(id, product_label, product_type, quantity, servings, wedding_servings, cupcake_count, cookie_count, macaron_count, kit_count, size_label, tiers, shape, icing_style, topper_text, color_palette, inspiration_notes, flavor_notes, design_notes, sort_order), inquiry_notes(id, note_body, is_pinned, created_at), inquiry_quotes(id, final_price, deposit_amount, is_current, status)",
      )
      .in("status", ["new", "reviewing", "quoted", "approved"])
      .is("archived_at", null)
      .order("event_date", { ascending: true }),
    supabase
      .from("orders")
      .select(ordersSelectModern)
      .neq("status", "cancelled")
      .or(
        `status.in.(draft,quoted,confirmed,in-production),completed_at.gte.${recentOrderCutoffIso},fulfilled_at.gte.${recentOrderCutoffIso},event_date.gte.${recentOrderCutoffKey},and(rental_item.not.is.null,rental_returned.eq.false)`,
      )
      .order("event_date", { ascending: true }),
    supabase
      .from("customers")
      .select(
        "id, full_name, email, phone, notes, orders(id, status, total_amount, order_items(flavor_notes, product_label))",
      ),
    supabase
      .from("calendar_entries")
      .select("id, entry_type, title, starts_at, order_id, inquiry_id, notes")
      .gte("starts_at", `${shiftDateKey(todayKey, -90)}T00:00:00.000Z`),
    supabase
      .from("testimonials")
      .select("id, customer_id, attribution_name"),
    supabase
      .from("site_settings")
      .select("setting_key, value_json")
      .in("setting_key", [
        "gbp.synced-reviews",
        "studio.google-review-url",
        MANUAL_REVIEWED_CLIENTS_KEY,
        UNMATCHED_SQUARE_INVOICES_KEY,
      ]),
    supabase
      .from("product_prices")
      .select(
        "id, label, minimum_amount, maximum_amount, unit_label, notes, is_active, products(name, product_type, display_order, is_active)",
      )
      .eq("is_active", true),
  ]);

  let migrationPending = false;
  let ordersData: unknown[] = (initialOrdersRes.data ?? []) as unknown[];
  const loadErrors: string[] = [];

  if (initialOrdersRes.error) {
    if (isMissingSchemaColumnError(initialOrdersRes.error)) {
      migrationPending = true;
      const fallbackOrdersRes = await supabase
        .from("orders")
        .select(ordersSelectLegacy)
        .neq("status", "cancelled")
        .or(
          `status.in.(draft,quoted,confirmed,in-production),completed_at.gte.${recentOrderCutoffIso},fulfilled_at.gte.${recentOrderCutoffIso},event_date.gte.${recentOrderCutoffKey}`,
        )
        .order("event_date", { ascending: true });
      if (fallbackOrdersRes.error) {
        loadErrors.push(`Orders query failed: ${fallbackOrdersRes.error.message}`);
      } else {
        ordersData = (fallbackOrdersRes.data ?? []) as unknown[];
      }
    } else {
      loadErrors.push(`Orders query failed: ${initialOrdersRes.error.message}`);
    }
  }

  if (inquiriesRes.error) {
    loadErrors.push(`Inquiries query failed: ${inquiriesRes.error.message}`);
  }
  if (customersRes.error) {
    loadErrors.push(`Customers query failed: ${customersRes.error.message}`);
  }
  if (calendarRes.error) {
    loadErrors.push(`Calendar query failed: ${calendarRes.error.message}`);
  }
  if (testimonialsRes.error) {
    loadErrors.push(`Testimonials query failed: ${testimonialsRes.error.message}`);
  }
  if (settingsRes.error) {
    loadErrors.push(`Settings query failed: ${settingsRes.error.message}`);
  }
  if (productPricesRes.error) {
    loadErrors.push(`Pricing presets query failed: ${productPricesRes.error.message}`);
  }

  const loadError =
    migrationPending && loadErrors.length === 0
      ? "Database migration pending: apply the latest Supabase migrations before using order kinds, tasting credits, or rental tracking."
      : loadErrors.length > 0
        ? loadErrors.join(" · ")
        : null;

  const reviewedCustomerIds = new Set<string>();
  const reviewedNamesLower = new Set<string>();
  const reviewedOrderIds = new Set<string>();
  const unmatchedSquareInvoices: UnmatchedSquareInvoice[] = [];

  for (const row of (testimonialsRes.data ?? []) as Array<
    Pick<TestimonialRow, "attribution_name" | "customer_id" | "id">
  >) {
    if (row.customer_id) {
      reviewedCustomerIds.add(row.customer_id);
    }
    if (row.attribution_name) {
      reviewedNamesLower.add(row.attribution_name.trim().toLowerCase());
    }
  }

  const envPlaceId = process.env.GOOGLE_PLACES_PLACE_ID?.trim().replace(/^places\//i, "");
  const placeWriteReviewUrl = envPlaceId
    ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(envPlaceId)}`
    : null;

  let googleReviewUrl =
    process.env.NEXT_PUBLIC_GOOGLE_REVIEW_URL?.trim() ||
    placeWriteReviewUrl ||
    DEFAULT_GOOGLE_REVIEW_URL;
  let explicitReviewUrlSet = false;

  for (const setting of (settingsRes.data ?? []) as Array<
    Pick<SiteSettingRow, "setting_key" | "value_json">
  >) {
    if (setting.setting_key === "studio.google-review-url") {
      if (typeof setting.value_json === "string" && setting.value_json.trim()) {
        googleReviewUrl = setting.value_json.trim();
        explicitReviewUrlSet = true;
      } else if (isJsonRecord(setting.value_json)) {
        const customUrl = readTrimmedString(setting.value_json.url);
        if (customUrl) {
          googleReviewUrl = customUrl;
          explicitReviewUrlSet = true;
        }
      }
    }

    if (setting.setting_key === "gbp.synced-reviews" && isJsonRecord(setting.value_json)) {
      if (!explicitReviewUrlSet) {
        const gbpUrl = readTrimmedString(setting.value_json.reviewRequestUrl);
        if (gbpUrl) {
          googleReviewUrl = gbpUrl;
        }
      }

      const reviews = Array.isArray(setting.value_json.reviews) ? setting.value_json.reviews : [];
      for (const rev of reviews) {
        if (isRecord(rev)) {
          const cid = readTrimmedString(rev.customerId);
          const rname = readTrimmedString(rev.reviewerName);
          if (cid) {
            reviewedCustomerIds.add(cid);
          }
          if (rname) {
            reviewedNamesLower.add(rname.toLowerCase());
          }
        }
      }
    }

    if (setting.setting_key === MANUAL_REVIEWED_CLIENTS_KEY && isJsonRecord(setting.value_json)) {
      const cids = Array.isArray(setting.value_json.customerIds)
        ? setting.value_json.customerIds
        : [];
      for (const cid of cids) {
        const trimmed = readTrimmedString(cid);
        if (trimmed) {
          reviewedCustomerIds.add(trimmed);
        }
      }
      const oids = Array.isArray(setting.value_json.orderIds)
        ? setting.value_json.orderIds
        : [];
      for (const oid of oids) {
        const trimmed = readTrimmedString(oid);
        if (trimmed) {
          reviewedOrderIds.add(trimmed);
        }
      }
    }

    if (setting.setting_key === UNMATCHED_SQUARE_INVOICES_KEY && isJsonRecord(setting.value_json)) {
      const rawInvoices = Array.isArray(setting.value_json.invoices)
        ? setting.value_json.invoices
        : [];
      for (const item of rawInvoices) {
        if (!isRecord(item)) {
          continue;
        }
        const invoiceId = readTrimmedString(item.invoiceId);
        const invoiceNumber = readTrimmedString(item.invoiceNumber);
        if (!invoiceId || !invoiceNumber) {
          continue;
        }
        unmatchedSquareInvoices.push({
          amountDollars: typeof item.amountDollars === "number" ? item.amountDollars : 0,
          completedDollars: typeof item.completedDollars === "number" ? item.completedDollars : 0,
          createdAt: readTrimmedString(item.createdAt),
          customerEmail: readTrimmedString(item.customerEmail),
          customerName: readTrimmedString(item.customerName) ?? "Square Customer",
          customerPhone: readTrimmedString(item.customerPhone),
          eventDate: readTrimmedString(item.eventDate),
          invoiceId,
          invoiceNumber,
          publicUrl: readTrimmedString(item.publicUrl),
          squareOrderId: readTrimmedString(item.squareOrderId),
          status: readTrimmedString(item.status) ?? "UNPAID",
          suggestedOrderId: readTrimmedString(item.suggestedOrderId),
          suggestedOrderSummary: readTrimmedString(item.suggestedOrderSummary),
          title: readTrimmedString(item.title) ?? `Square Invoice #${invoiceNumber}`,
        });
      }
    }
  }

  const inquiryRows = (inquiriesRes.data ?? []) as unknown as StudioBoardInquirySource[];
  const orderRows = ordersData as unknown as StudioBoardOrderSource[];

  // Inspiration links live in inquiry_assets. Loaded separately and non-fatal:
  // a failure here only hides links, never the Board.
  const inquiryReferenceLinks = new Map<string, string[]>();
  const linkedInquiryIds = Array.from(
    new Set([
      ...inquiryRows.map((row) => row.id),
      ...orderRows.map((row) => row.inquiry_id).filter((id): id is string => Boolean(id)),
    ]),
  );
  if (linkedInquiryIds.length > 0) {
    const { data: assetRows, error: assetsError } = await supabase
      .from("inquiry_assets")
      .select("inquiry_id, external_url, sort_order")
      .eq("asset_type", "reference-link")
      .in("inquiry_id", linkedInquiryIds)
      .order("sort_order", { ascending: true });
    if (!assetsError) {
      for (const asset of assetRows ?? []) {
        const url = readTrimmedString(asset.external_url);
        if (!url || !/^https?:\/\//i.test(url)) {
          continue;
        }
        const list = inquiryReferenceLinks.get(asset.inquiry_id) ?? [];
        list.push(url);
        inquiryReferenceLinks.set(asset.inquiry_id, list);
      }
    }
  }

  const tickets = buildStudioBoardTickets({
    calendarEntries: (calendarRes.data ?? []) as unknown as StudioBoardCalendarEntryRow[],
    customerHistories: (customersRes.data ?? []) as unknown as StudioBoardCustomerHistoryRow[],
    googleReviewUrl,
    inquiries: inquiryRows,
    inquiryReferenceLinks,
    orders: orderRows,
    reviewedCustomerIds,
    reviewedNamesLower,
    reviewedOrderIds,
    todayKey,
  });

  const countsByStage: Record<StudioBoardStage, number> = {
    baking: 0,
    inquiries: 0,
    "picked-up": 0,
    quoted: 0,
  };
  for (const ticket of tickets) {
    countsByStage[ticket.stage] += 1;
  }

  const weekendTally = buildWeekendBakeSheetTally(tickets, todayKey);
  const recipePresets = mapProductPricesToPresets(
    (productPricesRes.data ?? []) as unknown as ProductPricePresetSource[],
  );

  return {
    countsByStage,
    googleReviewUrl,
    loadError,
    migrationPending,
    recipePresets,
    squareConfigured,
    tickets,
    todayKey,
    unmatchedSquareInvoices,
    weekendTally,
  };
}
