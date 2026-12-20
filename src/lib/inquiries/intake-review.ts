// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { BUSINESS_TIME_ZONE } from "../business-time.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { getProductDisplayLabel } from "../pricing.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { getBudgetFlexibilityLabel, getBudgetRangeLabel, resolveBudgetRangeValues } from "./config.ts";
import type { InquiryEstimate, InquiryProductItem } from "@/types/domain";
import type { InquiryFormValues } from "@/lib/validations/inquiry";

export type InquiryIntakeReview = {
  status: "ready" | "needs_follow_up";
  missingFlags: string[];
  attentionNotes: string[];
  smsDraft: string;
  emailSubject: string;
  emailBody: string;
  generatedAt: string;
  reviewedBy: "instant-rules" | "hydrogen";
};

const ALLERGEN_MENTION_PATTERN =
  /allerg|celiac|gluten|dietary|almond[ -]flour|\b(?:dairy|milk|eggs?|nuts?|wheat|soy|peanuts?|vegan)[ -]?free\b|\bfree[ -]from\b/i;

const COMPLEXITY_CUE_PATTERN =
  /\b(?:sculpt(?:ed|ing)?|3d|carved|fondant|sugar\s+flowers?|gumpaste|gum\s+paste|hand[- ]painted|figurines?|tiered\s+heart|gravity[- ]defying|wafer\s+paper|gold\s+leaf|lambeth|intricate)\b/i;

const VENUE_OR_ADDRESS_PATTERN =
  /\b(?:venue|manor|hall|barn|hotel|club|center|church|park|garden|lodge|ranch|estate|house|home|residence|country\s+club|reception|deliver\s+to|drop\s*off|setup\s+at|st|street|ave|avenue|rd|road|dr|drive|blvd|ln|lane|way|ct|court|pkwy)\b|\b\d{2,5}\s+[a-z]/i;

const SHARED_KITCHEN_POLICY_SENTENCE =
  "As a quick kitchen note, all items are baked in our home kitchen that processes wheat, eggs, dairy, nuts, soy, and peanuts, so our desserts are not suitable for celiac disease or severe allergies.";

function parseDateKeyUtcNoon(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));

  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date;
}

function getReferenceBusinessDateKey(referenceDate: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
  }).formatToParts(referenceDate);

  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";

  return `${year}-${month}-${day}`;
}

function computeDaysUntilEvent(eventDate: string, referenceDate: Date): number | null {
  const target = parseDateKeyUtcNoon(eventDate);
  const reference = parseDateKeyUtcNoon(getReferenceBusinessDateKey(referenceDate));

  if (!target || !reference) {
    return null;
  }

  return Math.round((target.getTime() - reference.getTime()) / (1000 * 60 * 60 * 24));
}

function formatReadableEventDate(eventDate: string): string {
  const parsed = parseDateKeyUtcNoon(eventDate);
  if (!parsed) {
    return eventDate;
  }

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(parsed);
}

function extractFirstName(fullName: string): string {
  const trimmed = fullName.trim();
  if (!trimmed) {
    return "there";
  }

  const [first] = trimmed.split(/\s+/);
  return first || trimmed;
}

function hasSharedStyleDirection(values: InquiryFormValues, item: InquiryProductItem): boolean {
  return Boolean(
    item.designNotes?.trim() ||
      item.inspirationNotes?.trim() ||
      item.colorPalette?.trim() ||
      values.colorPalette?.trim() ||
      values.inspirationText?.trim() ||
      values.inspirationLinks.length > 0,
  );
}

function pushUnique(list: string[], value: string) {
  if (!list.includes(value)) {
    list.push(value);
  }
}

export function normalizeSmsPhone(phone: string): string {
  const trimmed = phone.trim();
  if (!trimmed) {
    return "";
  }

  const digits = trimmed.replace(/\D/g, "");
  if (!digits) {
    return "";
  }

  if (digits.length === 10) {
    return `+1${digits}`;
  }

  if (digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }

  if (trimmed.startsWith("+")) {
    return `+${digits}`;
  }

  return `+1${digits}`;
}

export function buildSmsHref(phone: string, body: string): string {
  const normalizedPhone = normalizeSmsPhone(phone);
  const encodedBody = encodeURIComponent(body);

  return normalizedPhone
    ? `sms:${normalizedPhone}&body=${encodedBody}`
    : `sms:?body=${encodedBody}`;
}

export function buildMailtoHref(email: string, subject: string, body: string): string {
  const cleanEmail = email.trim();
  const params = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return `mailto:${cleanEmail}?${params}`;
}

export function buildInquiryIntakeReview(
  values: InquiryFormValues,
  estimate: InquiryEstimate,
  referenceDate = new Date(),
): InquiryIntakeReview {
  const missingFlags: string[] = [];
  const attentionNotes: string[] = [];

  for (const item of values.orderItems) {
    const productLabel = getProductDisplayLabel(item.productType);

    switch (item.productType) {
      case "custom-cake": {
        if (!item.flavorNotes?.trim()) {
          pushUnique(missingFlags, `Flavor & filling preference for ${productLabel}`);
        }
        if (!item.tiers && !item.sizeLabel?.trim()) {
          pushUnique(missingFlags, `Tier count or cake size for ${productLabel}`);
        }
        if (!hasSharedStyleDirection(values, item)) {
          pushUnique(missingFlags, `Design or color direction for ${productLabel}`);
        }
        break;
      }
      case "wedding-cake": {
        if (!item.flavorNotes?.trim()) {
          pushUnique(missingFlags, `Flavor & filling selection for ${productLabel}`);
        }
        if (!item.tiers && !item.sizeLabel?.trim()) {
          pushUnique(missingFlags, `Tier count or size structure for ${productLabel}`);
        }
        if (!hasSharedStyleDirection(values, item)) {
          pushUnique(missingFlags, `Design, floral, or finish notes for ${productLabel}`);
        }
        break;
      }
      case "cupcakes": {
        if (!item.flavorNotes?.trim()) {
          pushUnique(missingFlags, `Flavor assortment for ${productLabel}`);
        }
        break;
      }
      case "macarons": {
        if (!item.flavorNotes?.trim()) {
          pushUnique(missingFlags, `Flavor selection for ${productLabel}`);
        }
        break;
      }
      case "sugar-cookies": {
        if (!hasSharedStyleDirection(values, item)) {
          pushUnique(missingFlags, `Theme, shapes, or color palette for ${productLabel}`);
        }
        break;
      }
      case "diy-kit": {
        if (!hasSharedStyleDirection(values, item) && !values.additionalNotes?.trim()) {
          pushUnique(missingFlags, `Theme preference for ${productLabel}`);
        }
        break;
      }
    }
  }

  const combinedFreeText = [
    values.additionalNotes ?? "",
    values.inspirationText ?? "",
    values.colorPalette ?? "",
    ...values.orderItems.flatMap((item) => [
      item.flavorNotes ?? "",
      item.designNotes ?? "",
      item.inspirationNotes ?? "",
      item.topperText ?? "",
    ]),
  ]
    .filter(Boolean)
    .join(" \n ");

  if (values.fulfillmentMethod === "delivery") {
    if (!values.deliveryZip?.trim()) {
      pushUnique(missingFlags, "Delivery ZIP code");
    }
    if (!VENUE_OR_ADDRESS_PATTERN.test(combinedFreeText)) {
      pushUnique(missingFlags, "Delivery venue or address & setup time window");
    }
  }

  const daysUntilEvent = computeDaysUntilEvent(values.eventDate, referenceDate);
  const hasWeddingCake = values.orderItems.some((item) => item.productType === "wedding-cake");
  const hasCustomCake = values.orderItems.some((item) => item.productType === "custom-cake");
  let isShortLead = false;

  if (daysUntilEvent !== null) {
    if (hasWeddingCake && daysUntilEvent < 28) {
      isShortLead = true;
      pushUnique(
        attentionNotes,
        `Short-lead wedding notice (${daysUntilEvent}d out, <28d standard): confirm weekend capacity before quoting.`,
      );
    } else if (hasCustomCake && daysUntilEvent < 14) {
      isShortLead = true;
      pushUnique(
        attentionNotes,
        `Short-lead cake notice (${daysUntilEvent}d out, <14d standard): verify kitchen capacity and rush policy.`,
      );
    } else if (daysUntilEvent < 7) {
      isShortLead = true;
      pushUnique(
        attentionNotes,
        `Rush timeline (${daysUntilEvent}d out): confirm bake schedule capacity before quoting.`,
      );
    }
  }

  const hasFondantIcing = values.orderItems.some((item) => item.icingStyle === "fondant");
  if (hasFondantIcing || COMPLEXITY_CUE_PATTERN.test(combinedFreeText)) {
    pushUnique(
      attentionNotes,
      "Sculpted, fondant, or intricate detail cue in notes: review custom decorating hours before quoting.",
    );
  }

  const hasAllergenCue = ALLERGEN_MENTION_PATTERN.test(combinedFreeText);
  if (hasAllergenCue) {
    pushUnique(
      attentionNotes,
      "Allergen/dietary mention: include shared home-kitchen policy disclosure (wheat, eggs, dairy, nuts, soy, peanuts; not suitable for celiac or severe allergies).",
    );
  }

  const budgetBounds = resolveBudgetRangeValues(values.budgetRange);
  const hasFirmBudgetBelowMin =
    values.budgetFlexibility === "firm" &&
    budgetBounds.maximum !== null &&
    budgetBounds.maximum < estimate.minimum;

  if (hasFirmBudgetBelowMin) {
    pushUnique(
      attentionNotes,
      `Firm budget (${getBudgetRangeLabel(values.budgetRange)}) is below estimated minimum ($${Math.round(estimate.minimum)}): offer a scaled-down option or confirm flexibility.`,
    );
  }

  const status: InquiryIntakeReview["status"] =
    missingFlags.length > 0 || hasAllergenCue || hasFirmBudgetBelowMin || isShortLead
      ? "needs_follow_up"
      : "ready";

  const firstName = extractFirstName(values.customerName);
  const formattedDate = formatReadableEventDate(values.eventDate);
  const eventSummary = values.eventType.trim() || "celebration";

  const smsParts: string[] = [
    `Hi ${firstName}! This is Melissa at The Sweet Fork. Thank you so much for your ${eventSummary.toLowerCase()} inquiry for ${formattedDate}.`,
  ];

  if (missingFlags.length > 0) {
    const conciseFlags = missingFlags
      .map((flag) => flag.replace(/\s+for\s+Custom cake$/i, " (cake)").toLowerCase())
      .join(", ");
    smsParts.push(
      `Before I put together your custom quote, could you share your ${conciseFlags}?`,
    );
  } else {
    smsParts.push("I have everything I need to start putting together your custom quote and will follow up shortly!");
  }

  if (hasAllergenCue) {
    smsParts.push(SHARED_KITCHEN_POLICY_SENTENCE);
  }

  if (hasFirmBudgetBelowMin) {
    smsParts.push(
      `I can also share a simplified sizing option closer to ${getBudgetRangeLabel(values.budgetRange)} if helpful.`,
    );
  }

  const smsDraft = smsParts.join(" ");
  const emailSubject = `Your ${eventSummary} inquiry with The Sweet Fork (${formattedDate})`;

  const emailLines: string[] = [
    `Hi ${firstName},`,
    "",
    `Thank you so much for reaching out to The Sweet Fork about your ${eventSummary.toLowerCase()} on ${formattedDate}!`,
  ];

  if (missingFlags.length > 0) {
    emailLines.push(
      "",
      "To make sure your quote is tailored accurately, could you share a few quick details when you have a moment?",
      ...missingFlags.map((flag) => `- ${flag}`),
    );
  } else {
    emailLines.push(
      "",
      "Thank you for sharing such clear details. I am reviewing our bake schedule and putting together your custom quote now.",
    );
  }

  if (hasAllergenCue) {
    emailLines.push("", SHARED_KITCHEN_POLICY_SENTENCE);
  }

  if (hasFirmBudgetBelowMin) {
    emailLines.push(
      "",
      `I noticed you noted ${getBudgetRangeLabel(values.budgetRange)} (${getBudgetFlexibilityLabel(values.budgetFlexibility).toLowerCase()}). Our starting estimate for the current selection begins around $${Math.round(estimate.minimum)}, so I would be happy to include both your requested setup and a scaled-down option closer to your target range.`,
    );
  }

  emailLines.push("", "Warmly,", "Melissa", "The Sweet Fork");

  return {
    status,
    missingFlags,
    attentionNotes,
    smsDraft,
    emailSubject,
    emailBody: emailLines.join("\n"),
    generatedAt: referenceDate.toISOString(),
    reviewedBy: "instant-rules",
  };
}

/** "describe" when a "Describe your order" read filled the form; anything else is the classic form. */
export type InquiryIntakeMode = "form" | "describe";

export function buildInquirySubmissionMetadata(params: {
  values: InquiryFormValues;
  referenceCode: string;
  signals: {
    clarity: string;
    priority: string;
    urgency: string;
    daysUntilEvent: number;
  };
  intakeReview: InquiryIntakeReview;
  intakeMode?: InquiryIntakeMode;
  secondsToSend?: number | null;
}) {
  const { values, referenceCode, signals, intakeReview, intakeMode = "form", secondsToSend = null } = params;

  return {
    source: "start-order-wizard",
    referenceCode,
    deliveryZip: values.deliveryZip ?? null,
    budgetRange: values.budgetRange,
    budgetRangeLabel: getBudgetRangeLabel(values.budgetRange),
    budgetFlexibility: values.budgetFlexibility,
    budgetFlexibilityLabel: getBudgetFlexibilityLabel(values.budgetFlexibility),
    placeholderSignals: signals,
    linkCount: values.inspirationLinks.length,
    intakeReview,
    intakeMode,
    secondsToSend,
  };
}
