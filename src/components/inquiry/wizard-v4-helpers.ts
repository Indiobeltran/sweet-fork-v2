import type { AnalyticsParams } from "@/lib/analytics/events";
import { getBudgetBucket, getLeadTimeBucket } from "@/lib/analytics/events";
import { getBusinessDateKey } from "@/lib/business-time";
import {
  faqItems,
  pricingMatrix,
  productPageContent,
  siteConfig,
} from "@/lib/content/site-content";
import {
  INQUIRY_STEP_ORDER_V4,
  buildV4DessertCardDetails,
  cakeShapeOptions,
  extractV4FlavorChipsForProduct,
  getV4ProductName,
  icingStyleOptions,
  resolveBudgetRangeValues,
  type InquiryWizardV4StepId,
  type V4DessertCardCatalogInput,
  type V4DessertCardDetails,
} from "@/lib/inquiries/config";
import type { InquirySubmissionResponse } from "@/lib/inquiries/types";
import {
  createEmptyInquiryValues,
  inquiryContactSchema,
  inquiryEventDetailsSchema,
  inquiryInspirationSchema,
  inquiryItemSchema,
  inquirySchema,
  inquirySelectionSchema,
  normalizeInquiryFormValues,
  type InquiryFormValues,
} from "@/lib/validations/inquiry";
import {
  MAX_INSPIRATION_NOTES_LENGTH,
  MAX_ITEM_COLOR_PALETTE_LENGTH,
  MAX_ORDER_ITEM_COUNT,
} from "@/lib/validations/inquiry-limits";
import { normalizeInspirationLinks } from "@/lib/validations/inspiration-links";
import { sanitizeOptionalTextValue } from "@/lib/validations/text";
import {
  budgetFlexibilityValues,
  budgetRangeValues,
  productTypes,
  type FulfillmentMethod,
  type InquiryProductItem,
  type ProductType,
} from "@/types/domain";
import { flattenIssues, type ErrorMap } from "@/components/inquiry/wizard-helpers";
import { parseWizardDraft, wizardDraftStorageKey } from "@/components/inquiry/wizard-state";

export const TIME_WINDOW_OPTIONS = [
  { value: "morning", label: "Morning (9 a.m. to 12 p.m.)", short: "Morning" },
  { value: "midday", label: "Midday (12 to 3 p.m.)", short: "Midday" },
  { value: "afternoon", label: "Afternoon (3 to 6 p.m.)", short: "Afternoon" },
  { value: "evening", label: "Evening (after 6 p.m.)", short: "Evening" },
] as const;

/** Character counters stay hidden until the customer is close to the limit. */
export const isNearLimit = (used: number, max: number) => used >= max * 0.8;

export type TimeWindowValue = (typeof TIME_WINDOW_OPTIONS)[number]["value"];

// Earlier v4 drafts stored dietary chips. They are read once and folded into the allergy note;
// the form no longer offers them because every order is made in a shared home kitchen.
const LEGACY_DIETARY_CHIP_OPTIONS = [
  "Gluten-free",
  "Nut-free",
  "Dairy-free",
  "Egg-free",
  "Vegan",
  "Other",
] as const;

export const MAX_VENUE_ADDRESS_LENGTH = 200;
export const MAX_ALLERGY_NOTES_LENGTH = 200;
export const MAX_ADDITIONAL_NOTES_LENGTH = 2000;
export const MAX_FLAVOR_NOTES_LENGTH = 600;

export const WIZARD_DRAFT_V2_STORAGE_KEY = `${wizardDraftStorageKey}:v2`;
export const WIZARD_DRAFT_V2_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const WIZARD_DRAFT_V2_VERSION = 2 as const;

export type WizardV4Logistics = {
  timeWindow?: TimeWindowValue;
  venueAddress?: string;
  allergyNotes?: string;
};

export type LeadTimeNotice = {
  primaryMessage: string;
  urgentLine?: string;
};

export type WizardDraftV2 = {
  version: typeof WIZARD_DRAFT_V2_VERSION;
  savedAt: string;
  currentStepId: InquiryWizardV4StepId;
  activeItemType: ProductType | null;
  values: InquiryFormValues;
  logistics: WizardV4Logistics;
  freeTextNote?: string;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PREFERRED_TIME_PREFIX = "Preferred time: ";
const DELIVERY_VENUE_PREFIX = "Delivery address or venue: ";
const ALLERGY_NOTES_PREFIX = "Allergy or ingredient notes: ";
const LEGACY_DIETARY_NEEDS_PREFIX = "Dietary needs: ";

const dateKeyPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const countFieldPattern =
  /^orderItems\.(\d+)\.(servings|weddingServings|cupcakeCount|cookieCount|macaronCount|kitCount)$/;

const timeWindowByValue = new Map<string, (typeof TIME_WINDOW_OPTIONS)[number]>(
  TIME_WINDOW_OPTIONS.map((option) => [option.value, option]),
);
const timeWindowByLabel = new Map<string, TimeWindowValue>(
  TIME_WINDOW_OPTIONS.map((option) => [option.label, option.value]),
);
const legacyDietaryChipSet = new Set<string>(LEGACY_DIETARY_CHIP_OPTIONS);
const v4StepIdSet = new Set<string>(INQUIRY_STEP_ORDER_V4);
const productTypeSet = new Set<string>(productTypes);
const budgetRangeSet = new Set<string>(budgetRangeValues);
const budgetFlexibilitySet = new Set<string>(budgetFlexibilityValues);
const fulfillmentMethodSet = new Set<string>(["pickup", "delivery"]);
const preferredContactSet = new Set<string>(["email", "text", "phone"]);

const V1_INDEX_TO_STEP_ID: readonly InquiryWizardV4StepId[] = [
  "event_details",
  "select_desserts",
  "customize_items",
  "style_inspiration",
  "review_submit",
];

export function getV4DessertCardDetails(
  productType: ProductType,
  catalogItem?: V4DessertCardCatalogInput,
): V4DessertCardDetails {
  return buildV4DessertCardDetails(productType, { pricingMatrix }, catalogItem);
}

export function getV4FlavorChipsForProduct(productType: ProductType): string[] {
  return extractV4FlavorChipsForProduct(productType, {
    productPageContent,
    faqItems,
  });
}

export function createInitialWizardV4Values(): InquiryFormValues {
  return {
    ...createEmptyInquiryValues(),
    preferredContact: "text",
  };
}

export function createEmptyWizardV4Logistics(): WizardV4Logistics {
  return {
    timeWindow: undefined,
    venueAddress: undefined,
    allergyNotes: undefined,
  };
}

function cleanAllergyNotes(value: string | undefined): string | undefined {
  const cleaned = sanitizeOptionalTextValue(value)
    ?.slice(0, MAX_ALLERGY_NOTES_LENGTH)
    .trim();
  return cleaned ? cleaned : undefined;
}

export function buildStructuredLogisticsLines(
  logistics: WizardV4Logistics,
  fulfillmentMethod: FulfillmentMethod,
): string[] {
  const lines: string[] = [];

  if (logistics.timeWindow) {
    const option = timeWindowByValue.get(logistics.timeWindow);
    if (option) {
      lines.push(`${PREFERRED_TIME_PREFIX}${option.label}`);
    }
  }

  if (fulfillmentMethod === "delivery") {
    const venue = sanitizeOptionalTextValue(logistics.venueAddress)
      ?.slice(0, MAX_VENUE_ADDRESS_LENGTH)
      .trim();
    if (venue) {
      lines.push(`${DELIVERY_VENUE_PREFIX}${venue}`);
    }
  }

  const allergyNotes = cleanAllergyNotes(logistics.allergyNotes);
  if (allergyNotes) {
    lines.push(`${ALLERGY_NOTES_PREFIX}${allergyNotes}`);
  }

  return lines;
}

function joinLinesWithinLimit(
  lines: readonly string[],
  maxLength: number,
): { text: string; overflow: boolean } {
  const full = lines.join("\n");
  if (full.length <= maxLength) {
    return { text: full, overflow: false };
  }

  const kept: string[] = [];
  let currentLength = 0;

  for (const line of lines) {
    const separatorLength = kept.length > 0 ? 1 : 0;
    if (currentLength + separatorLength + line.length <= maxLength) {
      kept.push(line);
      currentLength += separatorLength + line.length;
    } else {
      break;
    }
  }

  return { text: kept.join("\n"), overflow: true };
}

export function getAdditionalNotesRemainingLength(
  logistics: WizardV4Logistics,
  fulfillmentMethod: FulfillmentMethod,
): {
  maxFreeTextLength: number;
  structuredBlock: string;
  structuredOverflow: boolean;
} {
  const lines = buildStructuredLogisticsLines(logistics, fulfillmentMethod);

  if (lines.length === 0) {
    return {
      maxFreeTextLength: MAX_ADDITIONAL_NOTES_LENGTH,
      structuredBlock: "",
      structuredOverflow: false,
    };
  }

  const { text, overflow } = joinLinesWithinLimit(
    lines,
    MAX_ADDITIONAL_NOTES_LENGTH,
  );

  if (overflow || text.length + 2 >= MAX_ADDITIONAL_NOTES_LENGTH) {
    return {
      maxFreeTextLength: 0,
      structuredBlock: text,
      structuredOverflow: true,
    };
  }

  return {
    maxFreeTextLength: MAX_ADDITIONAL_NOTES_LENGTH - text.length - 2,
    structuredBlock: text,
    structuredOverflow: false,
  };
}

export function composeAdditionalNotes(
  logistics: WizardV4Logistics,
  fulfillmentMethod: FulfillmentMethod,
  freeText?: string,
): {
  value: string | undefined;
  freeTextTruncated: boolean;
  structuredOverflow: boolean;
} {
  const lines = buildStructuredLogisticsLines(logistics, fulfillmentMethod);
  const cleanFree = sanitizeOptionalTextValue(freeText, { multiline: true });

  if (lines.length === 0 && !cleanFree) {
    return {
      value: undefined,
      freeTextTruncated: false,
      structuredOverflow: false,
    };
  }

  if (lines.length === 0 && cleanFree) {
    const truncated = cleanFree.length > MAX_ADDITIONAL_NOTES_LENGTH;
    const value = cleanFree.slice(0, MAX_ADDITIONAL_NOTES_LENGTH).trim() || undefined;
    return {
      value,
      freeTextTruncated: truncated,
      structuredOverflow: false,
    };
  }

  const { text: structured, overflow } = joinLinesWithinLimit(
    lines,
    MAX_ADDITIONAL_NOTES_LENGTH,
  );

  if (!cleanFree) {
    return {
      value: structured || undefined,
      freeTextTruncated: false,
      structuredOverflow: overflow,
    };
  }

  if (overflow || structured.length + 2 >= MAX_ADDITIONAL_NOTES_LENGTH) {
    return {
      value: structured || undefined,
      freeTextTruncated: true,
      structuredOverflow: true,
    };
  }

  const remaining = MAX_ADDITIONAL_NOTES_LENGTH - structured.length - 2;
  if (cleanFree.length <= remaining) {
    return {
      value: `${structured}\n\n${cleanFree}`,
      freeTextTruncated: false,
      structuredOverflow: false,
    };
  }

  const truncatedFree = cleanFree.slice(0, remaining).trimEnd();
  return {
    value: truncatedFree ? `${structured}\n\n${truncatedFree}` : structured,
    freeTextTruncated: true,
    structuredOverflow: false,
  };
}

/** Turns a legacy "Dietary needs: " body (chips plus an optional "Other: " note) into plain note text. */
function convertLegacyDietaryBody(body: string): string | undefined {
  const parts = body
    .split(",")
    .map((part) => part.trim().replace(/^Other:\s*/, ""))
    .filter(Boolean);
  return cleanAllergyNotes(parts.join(", "));
}

export function parseAdditionalNotesToLogistics(additionalNotes?: string): {
  logistics: WizardV4Logistics;
  freeText: string;
} {
  const logistics = createEmptyWizardV4Logistics();

  if (!additionalNotes) {
    return { logistics, freeText: "" };
  }

  const rawLines = additionalNotes.replace(/\r\n?/g, "\n").split("\n");
  const remainingLines: string[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();

    if (!logistics.timeWindow && trimmed.startsWith(PREFERRED_TIME_PREFIX)) {
      const label = trimmed.slice(PREFERRED_TIME_PREFIX.length).trim();
      const matchedTime = timeWindowByLabel.get(label);
      if (matchedTime) {
        logistics.timeWindow = matchedTime;
        continue;
      }
    }

    if (!logistics.venueAddress && trimmed.startsWith(DELIVERY_VENUE_PREFIX)) {
      const venue = trimmed.slice(DELIVERY_VENUE_PREFIX.length).trim();
      if (venue.length > 0 && venue.length <= MAX_VENUE_ADDRESS_LENGTH) {
        logistics.venueAddress = venue;
        continue;
      }
    }

    if (!logistics.allergyNotes && trimmed.startsWith(ALLERGY_NOTES_PREFIX)) {
      const note = trimmed.slice(ALLERGY_NOTES_PREFIX.length).trim();
      if (note.length > 0 && note.length <= MAX_ALLERGY_NOTES_LENGTH) {
        logistics.allergyNotes = note;
        continue;
      }
    }

    if (!logistics.allergyNotes && trimmed.startsWith(LEGACY_DIETARY_NEEDS_PREFIX)) {
      const note = convertLegacyDietaryBody(
        trimmed.slice(LEGACY_DIETARY_NEEDS_PREFIX.length).trim(),
      );
      if (note) {
        logistics.allergyNotes = note;
        continue;
      }
    }

    remainingLines.push(line);
  }

  const freeText = remainingLines
    .join("\n")
    .replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "")
    .trim();

  return { logistics, freeText };
}

export function serializeFlavorNotes(
  selectedChips: readonly string[],
  customText: string,
): string | undefined {
  const seen = new Set<string>();
  const cleanChips: string[] = [];

  for (const chip of selectedChips) {
    const trimmed = chip.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      cleanChips.push(trimmed);
    }
  }

  const cleanCustom = customText.trim();
  const chipsPart = cleanChips.join(", ");

  let combined = "";
  if (chipsPart && cleanCustom) {
    combined = `${chipsPart}. ${cleanCustom}`;
  } else if (chipsPart) {
    combined = chipsPart;
  } else if (cleanCustom) {
    combined = cleanCustom;
  }

  const capped = combined.trim().slice(0, MAX_FLAVOR_NOTES_LENGTH).trim();
  return capped.length > 0 ? capped : undefined;
}

export function parseFlavorNotes(
  flavorNotes: string | undefined,
  chipOptions: readonly string[],
): { selectedChips: string[]; customText: string } {
  const trimmed = flavorNotes?.trim() ?? "";

  if (!trimmed) {
    return { selectedChips: [], customText: "" };
  }

  if (chipOptions.length === 0) {
    return { selectedChips: [], customText: trimmed };
  }

  const optionSet = new Set<string>(chipOptions);
  const parseExactChipList = (candidate: string): string[] | null => {
    const tokens = candidate.split(", ").map((token) => token.trim());
    if (tokens.length === 0) {
      return null;
    }

    const seen = new Set<string>();
    const matched: string[] = [];

    for (const token of tokens) {
      if (!optionSet.has(token)) {
        return null;
      }
      if (!seen.has(token)) {
        seen.add(token);
        matched.push(token);
      }
    }

    return matched;
  };

  const separatorIndex = trimmed.indexOf(". ");
  if (separatorIndex !== -1) {
    const prefix = trimmed.slice(0, separatorIndex);
    const matchedChips = parseExactChipList(prefix);
    if (matchedChips) {
      return {
        selectedChips: matchedChips,
        customText: trimmed.slice(separatorIndex + 2).trim(),
      };
    }
  }

  const allChips = parseExactChipList(trimmed);
  if (allChips) {
    return {
      selectedChips: allChips,
      customText: "",
    };
  }

  return {
    selectedChips: [],
    customText: trimmed,
  };
}

function parseCalendarDateKeyUtcMs(dateKey: string): number | null {
  const match = dateKeyPattern.exec(dateKey.trim());
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);

  if (
    Number.isNaN(utcMs) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return utcMs;
}

export function getLeadTimeNotice(
  eventDate: string,
  orderItems: InquiryFormValues["orderItems"],
  todayDateKey?: string,
): LeadTimeNotice | null {
  if (!eventDate) {
    return null;
  }

  const eventUtcMs = parseCalendarDateKeyUtcMs(eventDate);
  const todayUtcMs = parseCalendarDateKeyUtcMs(
    todayDateKey ?? getBusinessDateKey(),
  );

  if (eventUtcMs === null || todayUtcMs === null) {
    return null;
  }

  const daysOut = Math.round((eventUtcMs - todayUtcMs) / (24 * 60 * 60 * 1000));
  if (daysOut < 0) {
    return null;
  }

  const hasWedding = orderItems.some(
    (item) => item.productType === "wedding-cake",
  );

  const isRush = daysOut < 14;
  let primaryMessage: string | null = null;
  if (hasWedding && daysOut < 28) {
    primaryMessage = isRush
      ? "Wedding cakes are best booked 4 to 6 weeks ahead, and dates less than 2 weeks away are rush orders. Rush orders depend on availability and can include a rush fee of up to 25%. Send your request and I'll confirm quickly."
      : "Wedding cakes are best booked 4 to 6 weeks ahead. Send your request and I'll confirm availability.";
  } else if (isRush) {
    primaryMessage =
      "Your date is less than 2 weeks away, so this would be a rush order. Rush orders depend on availability and can include a rush fee of up to 25%. Send your request and I'll confirm quickly.";
  }

  if (!primaryMessage) {
    return null;
  }

  if (daysOut <= 2) {
    return {
      primaryMessage,
      urgentLine: `For events in the next 2 days, texting me at ${siteConfig.phone} is the fastest way to check.`,
    };
  }

  return { primaryMessage };
}

export function buildWizardV4Payload(
  values: InquiryFormValues,
  logistics: WizardV4Logistics,
  options: {
    linkFallbackEnabled: boolean;
    freeTextNote?: string;
  },
): {
  values: InquiryFormValues;
  linksPausedNoteVisible: boolean;
} {
  const overallPalette = values.colorPalette?.trim();
  const canPropagatePalette = Boolean(
    overallPalette && overallPalette.length <= MAX_ITEM_COLOR_PALETTE_LENGTH,
  );

  const orderItems = values.orderItems.map((item) => {
    if (canPropagatePalette && !item.colorPalette?.trim()) {
      return {
        ...item,
        colorPalette: overallPalette,
      };
    }

    return { ...item };
  });

  let inspirationLinks = values.inspirationLinks;
  let inspirationText = values.inspirationText;
  let linksPausedNoteVisible = false;

  if (!options.linkFallbackEnabled) {
    const existingLinks = normalizeInspirationLinks(values.inspirationLinks);
    inspirationLinks = [];

    if (existingLinks.length > 0) {
      const trimmedExistingText = values.inspirationText?.trim() ?? "";
      const candidateText = `${
        trimmedExistingText ? `${trimmedExistingText}\n\nLinks:\n` : "Links:\n"
      }${existingLinks.join("\n")}`;

      if (candidateText.length <= MAX_INSPIRATION_NOTES_LENGTH) {
        inspirationText = candidateText;
      } else {
        linksPausedNoteVisible = true;
      }
    }
  }

  const composedNotes = composeAdditionalNotes(
    logistics,
    values.fulfillmentMethod,
    options.freeTextNote ?? values.additionalNotes,
  );

  const normalized = normalizeInquiryFormValues({
    ...values,
    deliveryZip:
      values.fulfillmentMethod === "delivery" ? values.deliveryZip : undefined,
    orderItems,
    inspirationLinks,
    inspirationText,
    additionalNotes: composedNotes.value,
  });

  return {
    values: normalized,
    linksPausedNoteVisible,
  };
}

const ORDER_COUNT_CEILING_MESSAGE = `For more than ${MAX_ORDER_ITEM_COUNT.toLocaleString(
  "en-US",
)}, enter ${MAX_ORDER_ITEM_COUNT.toLocaleString(
  "en-US",
)} here and add the full number in your notes.`;

function getV4CountError(
  value: number | undefined,
  minimum: number,
  belowMinimumMessage: string,
): string | null {
  if (value === undefined || value < minimum) {
    return belowMinimumMessage;
  }

  if (value > MAX_ORDER_ITEM_COUNT) {
    return ORDER_COUNT_CEILING_MESSAGE;
  }

  return null;
}

function setV4CountError(errors: ErrorMap, key: string, message: string | null) {
  if (message) {
    errors[key] = message;
  }
}

function applyV4OrderItemValidation(
  orderItems: InquiryFormValues["orderItems"],
  errors: ErrorMap,
) {
  orderItems.forEach((item, index) => {
    const prefix = `orderItems.${index}`;
    const result = inquiryItemSchema.safeParse(item);

    if (!result.success) {
      const itemErrors = flattenIssues(result.error.issues);
      Object.entries(itemErrors).forEach(([key, message]) => {
        const fullKey = key ? `${prefix}.${key}` : prefix;
        if (!errors[fullKey]) {
          errors[fullKey] = message;
        }
      });
    }

    if (item.productType === "wedding-cake") {
      const weddingError = getV4CountError(
        item.weddingServings ?? item.servings,
        1,
        "Add an estimated serving count.",
      );
      if (weddingError) {
        delete errors[`${prefix}.servings`];
        errors[`${prefix}.weddingServings`] = weddingError;
      }
    } else if (item.productType === "custom-cake") {
      setV4CountError(
        errors,
        `${prefix}.servings`,
        getV4CountError(item.servings, 1, "Add an estimated serving count."),
      );
    } else if (item.productType === "cupcakes") {
      setV4CountError(
        errors,
        `${prefix}.cupcakeCount`,
        getV4CountError(item.cupcakeCount, 12, "Cupcakes start at 1 dozen (12)."),
      );
    } else if (item.productType === "sugar-cookies") {
      setV4CountError(
        errors,
        `${prefix}.cookieCount`,
        getV4CountError(
          item.cookieCount,
          12,
          "Cookies are made by the dozen. Enter 12 or more.",
        ),
      );
    } else if (item.productType === "macarons") {
      setV4CountError(
        errors,
        `${prefix}.macaronCount`,
        getV4CountError(item.macaronCount, 12, "Macarons start at 1 dozen (12)."),
      );
    } else if (item.productType === "diy-kit") {
      setV4CountError(
        errors,
        `${prefix}.kitCount`,
        getV4CountError(item.kitCount, 1, "Add how many kits you need."),
      );
    }
  });
}

export function validateWizardV4ContactFields(
  values: InquiryFormValues,
  logistics: WizardV4Logistics = createEmptyWizardV4Logistics(),
  options: { linkFallbackEnabled: boolean; freeTextNote?: string } = {
    linkFallbackEnabled: true,
  },
): ErrorMap {
  const { values: prepared } = buildWizardV4Payload(values, logistics, options);
  const result = inquiryContactSchema.safeParse({
    customerName: prepared.customerName,
    customerEmail: prepared.customerEmail,
    customerPhone: prepared.customerPhone,
    instagramHandle: prepared.instagramHandle,
    preferredContact: prepared.preferredContact,
    howDidYouHear: prepared.howDidYouHear,
    additionalNotes: prepared.additionalNotes,
  });

  return result.success ? {} : flattenIssues(result.error.issues);
}

export function validateWizardV4Step(
  stepId: InquiryWizardV4StepId,
  values: InquiryFormValues,
  logistics: WizardV4Logistics = createEmptyWizardV4Logistics(),
  options: { linkFallbackEnabled: boolean; freeTextNote?: string } = {
    linkFallbackEnabled: true,
  },
): ErrorMap {
  const { values: prepared } = buildWizardV4Payload(values, logistics, options);

  if (stepId === "select_desserts") {
    const result = inquirySelectionSchema.safeParse({
      orderItems: prepared.orderItems.map((item) => ({
        productType: item.productType,
      })),
    });

    return result.success ? {} : flattenIssues(result.error.issues);
  }

  if (stepId === "event_details") {
    const result = inquiryEventDetailsSchema.safeParse({
      eventType: prepared.eventType,
      eventDate: prepared.eventDate,
      guestCount: prepared.guestCount,
      fulfillmentMethod: prepared.fulfillmentMethod,
      deliveryZip: prepared.deliveryZip,
      budgetRange: prepared.budgetRange,
      budgetFlexibility: prepared.budgetFlexibility,
    });

    return result.success ? {} : flattenIssues(result.error.issues);
  }

  if (stepId === "customize_items") {
    if (prepared.orderItems.length === 0) {
      return { orderItems: "Select at least one product to continue." };
    }

    const errors: ErrorMap = {};
    applyV4OrderItemValidation(prepared.orderItems, errors);
    return errors;
  }

  if (stepId === "style_inspiration") {
    const result = inquiryInspirationSchema.safeParse({
      colorPalette: prepared.colorPalette,
      inspirationLinks: options.linkFallbackEnabled
        ? prepared.inspirationLinks
        : [],
      inspirationText: prepared.inspirationText,
    });

    const errors = result.success ? {} : flattenIssues(result.error.issues);
    if (!options.linkFallbackEnabled) {
      delete errors.inspirationLinks;
    }

    return errors;
  }

  const fullResult = inquirySchema.safeParse(prepared);
  const errors = fullResult.success
    ? {}
    : flattenIssues(fullResult.error.issues);

  if (prepared.orderItems.length > 0) {
    applyV4OrderItemValidation(prepared.orderItems, errors);
  }

  if (!options.linkFallbackEnabled) {
    delete errors.inspirationLinks;
  }

  return errors;
}

const V4_COUNT_FIELD_NOUNS: Record<string, string> = {
  servings: "servings",
  weddingServings: "servings",
  cupcakeCount: "cupcakes",
  cookieCount: "cookies",
  macaronCount: "macarons",
  kitCount: "kits",
};

const V4_ITEM_FIELD_KEY_PATTERN = /^orderItems\.(\d+)\.([A-Za-z]+)$/;

/** The answer an error key points at, read from the wizard values (used to tell "empty" from "invalid"). */
export function getV4ErrorFieldValue(values: InquiryFormValues, key: string): unknown {
  const itemMatch = V4_ITEM_FIELD_KEY_PATTERN.exec(key);
  if (itemMatch) {
    const item = values.orderItems[Number(itemMatch[1])];
    if (!item) {
      return undefined;
    }
    if (itemMatch[2] === "weddingServings") {
      return item.weddingServings ?? item.servings;
    }
    return (item as Record<string, unknown>)[itemMatch[2]];
  }

  if (key === "orderItems") {
    return values.orderItems.length > 0 ? values.orderItems : undefined;
  }

  return (values as Record<string, unknown>)[key];
}

export function hasV4ErrorFieldValue(values: InquiryFormValues, key: string): boolean {
  const value = getV4ErrorFieldValue(values, key);
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some((entry) =>
      typeof entry === "string" ? entry.trim().length > 0 : Boolean(entry),
    );
  }
  return value !== undefined && value !== null;
}

/**
 * Customer-facing wording for a validation error, applied only when an error is shown in the v4 UI.
 * The stored error map keeps the validator's message, so analytics error codes and the payload are unchanged.
 */
export function getV4ErrorDisplayMessage(
  key: string,
  message: string,
  values: InquiryFormValues,
): string {
  if (key === "orderItems") {
    return "Pick at least one dessert to continue.";
  }

  const hasValue = hasV4ErrorFieldValue(values, key);
  const itemMatch = V4_ITEM_FIELD_KEY_PATTERN.exec(key);
  if (itemMatch && V4_COUNT_FIELD_NOUNS[itemMatch[2]] && !hasValue) {
    return `Choose how many ${V4_COUNT_FIELD_NOUNS[itemMatch[2]]}.`;
  }

  switch (key) {
    case "deliveryZip":
      return hasValue
        ? "Enter a 5-digit ZIP code, like 84014."
        : "Add the ZIP code for delivery.";
    case "customerName":
      return hasValue ? "Add your full name." : "Add your name.";
    case "customerEmail":
      return hasValue
        ? "Check the email for a typo. It should look like name@example.com."
        : "Add your email address.";
    case "customerPhone":
      return hasValue
        ? "Enter a phone number with area code, like (801) 555-0123."
        : "Add a phone number with area code.";
    default:
      return message;
  }
}

/**
 * Short names for what a step still needs, shown on the action bar while the customer works
 * ("Still needed: Occasion, Event date"). Read from the same validator Continue uses, so the
 * list always matches what Continue will ask for.
 */
const V4_STILL_NEEDED_LABELS: Record<string, string> = {
  orderItems: "Dessert choice",
  eventType: "Occasion",
  eventDate: "Event date",
  guestCount: "Guest count",
  fulfillmentMethod: "Pickup or delivery",
  deliveryZip: "Delivery ZIP",
  budgetRange: "Budget",
  budgetFlexibility: "Budget flexibility",
  colorPalette: "Order colors",
  inspirationLinks: "Inspiration links",
  inspirationText: "Theme",
  customerName: "Your name",
  customerPhone: "Mobile phone",
  customerEmail: "Email",
  instagramHandle: "Instagram",
  preferredContact: "How to send your quote",
  howDidYouHear: "How you found me",
  additionalNotes: "Note",
};

/** When the field has an answer that isn't valid yet, say what would fix it. */
const V4_STILL_NEEDED_FIX_LABELS: Record<string, string> = {
  customerEmail: "A valid email",
  customerName: "Your full name",
  customerPhone: "A full phone number",
  deliveryZip: "A 5-digit ZIP",
  eventDate: "A valid event date",
};

const V4_ITEM_SHORT_NAMES: Record<ProductType, string> = {
  "custom-cake": "Cake",
  "wedding-cake": "Wedding cake",
  cupcakes: "Cupcake",
  "sugar-cookies": "Cookie",
  macarons: "Macaron",
  "diy-kit": "Kit",
};

function getV4StillNeededItemLabel(
  productType: ProductType | undefined,
  field: string,
): string {
  switch (field) {
    case "servings":
      return productType === "wedding-cake" ? "Wedding cake servings" : "Cake servings";
    case "weddingServings":
      return "Wedding cake servings";
    case "cupcakeCount":
      return "How many cupcakes";
    case "cookieCount":
      return "How many cookies";
    case "macaronCount":
      return "How many macarons";
    case "kitCount":
      return "How many kits";
    default:
      return productType ? `${V4_ITEM_SHORT_NAMES[productType]} details` : "Dessert details";
  }
}

export function getV4StillNeededLabel(key: string, values: InquiryFormValues): string {
  const itemMatch = V4_ITEM_FIELD_KEY_PATTERN.exec(key);
  if (itemMatch) {
    const item = values.orderItems[Number(itemMatch[1])];
    return getV4StillNeededItemLabel(item?.productType, itemMatch[2]);
  }

  const baseKey = key.split(".")[0] ?? key;
  if (baseKey !== "orderItems" && hasV4ErrorFieldValue(values, baseKey)) {
    const fixLabel = V4_STILL_NEEDED_FIX_LABELS[baseKey];
    if (fixLabel) {
      return fixLabel;
    }
  }
  return V4_STILL_NEEDED_LABELS[baseKey] ?? "A detail on this step";
}

/** Fields in the order the customer meets them on screen, so the list reads top to bottom. */
const V4_STILL_NEEDED_SCREEN_ORDER = [
  "orderItems",
  "eventType",
  "eventDate",
  "guestCount",
  "fulfillmentMethod",
  "deliveryZip",
  "budgetRange",
  "budgetFlexibility",
  "orderItems.",
  "colorPalette",
  "inspirationText",
  "inspirationLinks",
  "preferredContact",
  "customerName",
  "customerPhone",
  "customerEmail",
  "instagramHandle",
  "howDidYouHear",
  "additionalNotes",
];

function getV4ScreenOrder(key: string): number {
  // Item fields ("orderItems.0.servings") sort together, by item, after the event details.
  const index = key.startsWith("orderItems.")
    ? V4_STILL_NEEDED_SCREEN_ORDER.indexOf("orderItems.")
    : V4_STILL_NEEDED_SCREEN_ORDER.indexOf(key.split(".")[0] ?? key);
  return index === -1 ? V4_STILL_NEEDED_SCREEN_ORDER.length : index;
}

/** Unique labels for a step's open validation errors, in on-screen order. */
export function getV4StillNeededLabels(errors: ErrorMap, values: InquiryFormValues): string[] {
  const keys = Object.keys(errors).sort((left, right) => {
    const byScreen = getV4ScreenOrder(left) - getV4ScreenOrder(right);
    return byScreen !== 0 ? byScreen : left.localeCompare(right, "en", { numeric: true });
  });
  const labels: string[] = [];
  for (const key of keys) {
    const label = getV4StillNeededLabel(key, values);
    if (!labels.includes(label)) {
      labels.push(label);
    }
  }
  return labels;
}

/** "Occasion, Event date" or "Your name, Mobile phone +1 more" for a single line. */
export function formatV4StillNeeded(labels: readonly string[], maxShown = 2): string {
  if (labels.length <= maxShown) {
    return labels.join(", ");
  }
  return `${labels.slice(0, maxShown).join(", ")} +${labels.length - maxShown} more`;
}

/** "2 tiers · Round · Buttercream" for the review step, or null when none were chosen. */
export function formatV4CakeDetails(
  item: Pick<InquiryProductItem, "icingStyle" | "shape" | "tiers">,
): string | null {
  const parts = [
    typeof item.tiers === "number" && item.tiers > 0
      ? `${item.tiers} ${item.tiers === 1 ? "tier" : "tiers"}`
      : null,
    item.shape
      ? (cakeShapeOptions.find((option) => option.value === item.shape)?.label ?? item.shape)
      : null,
    item.icingStyle
      ? (icingStyleOptions.find((option) => option.value === item.icingStyle)?.label ??
        item.icingStyle)
      : null,
  ].filter((part): part is string => Boolean(part));

  return parts.length > 0 ? parts.join(" · ") : null;
}

export function isErrorForStepIdV4(
  fieldKey: string,
  stepId: InquiryWizardV4StepId,
): boolean {
  if (stepId === "select_desserts") {
    return fieldKey === "orderItems";
  }

  if (stepId === "event_details") {
    return (
      fieldKey.startsWith("event") ||
      fieldKey.startsWith("guestCount") ||
      fieldKey.startsWith("fulfillmentMethod") ||
      fieldKey.startsWith("deliveryZip") ||
      fieldKey.startsWith("budget")
    );
  }

  if (stepId === "customize_items") {
    return fieldKey.startsWith("orderItems.");
  }

  if (stepId === "style_inspiration") {
    return (
      fieldKey.startsWith("colorPalette") ||
      fieldKey.startsWith("inspiration")
    );
  }

  return (
    fieldKey.startsWith("customer") ||
    fieldKey.startsWith("instagram") ||
    fieldKey.startsWith("preferredContact") ||
    fieldKey.startsWith("howDidYouHear") ||
    fieldKey.startsWith("additionalNotes")
  );
}

export function findStepIdForErrorsV4(
  errors: ErrorMap,
): InquiryWizardV4StepId | null {
  const keys = Object.keys(errors);

  if (keys.length === 0) {
    return null;
  }

  for (const stepId of INQUIRY_STEP_ORDER_V4) {
    if (keys.some((key) => isErrorForStepIdV4(key, stepId))) {
      return stepId;
    }
  }

  return "review_submit";
}

function formatEnglishList(items: readonly string[]): string {
  if (items.length === 0) {
    return "";
  }
  if (items.length === 1) {
    return items[0];
  }
  if (items.length === 2) {
    return `${items[0]} and ${items[1]}`;
  }
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

export type V4BudgetGuidance = {
  startingPricesLine: string | null;
  belowRangeNote: string | null;
};

/**
 * Budget help tailored to the desserts in the request: their starting prices, and a calm note when the
 * chosen range sits below what those desserts start at (for example a wedding cake under $300).
 */
export function getV4BudgetGuidance(
  orderItems: InquiryFormValues["orderItems"],
  budgetRange: InquiryFormValues["budgetRange"],
  catalogMap: Partial<Record<ProductType, V4DessertCardCatalogInput>> = {},
): V4BudgetGuidance {
  const selectedTypes = productTypes.filter((productType) =>
    orderItems.some((item) => item.productType === productType),
  );

  if (selectedTypes.length === 0) {
    return { startingPricesLine: null, belowRangeNote: null };
  }

  const cards = selectedTypes.map((productType) => ({
    productType,
    details: getV4DessertCardDetails(productType, catalogMap[productType]),
  }));
  const priced = cards.filter(({ details }) => details.priceLine);
  const startingPricesLine =
    priced.length > 0
      ? `Starting prices: ${formatEnglishList(
          priced.map(
            ({ details }) => `${details.title} ${details.priceLine.replace(/^From /, "from ")}`,
          ),
        )}.`
      : null;

  const range = budgetRange ? resolveBudgetRangeValues(budgetRange) : null;
  const maximum = range?.maximum ?? null;

  if (maximum === null) {
    return { startingPricesLine, belowRangeNote: null };
  }

  const weddingAmount = cards.find(({ productType }) => productType === "wedding-cake")
    ?.details.startingAmount;

  if (weddingAmount !== undefined && weddingAmount > maximum) {
    return {
      startingPricesLine,
      belowRangeNote: `Wedding cakes start at $${weddingAmount.toLocaleString(
        "en-US",
      )}. I'll still review your request and suggest the best fit for your budget.`,
    };
  }

  const minimumTotal = cards.reduce(
    (total, { details }) => total + (details.startingAmount ?? 0),
    0,
  );

  if (cards.length > 1 && minimumTotal > maximum) {
    return {
      startingPricesLine,
      belowRangeNote: `Together, your selections start at about $${minimumTotal.toLocaleString(
        "en-US",
      )}. I'll suggest the best fit for your budget.`,
    };
  }

  if (cards.length === 1 && minimumTotal > maximum) {
    const [{ details }] = cards;
    return {
      startingPricesLine,
      belowRangeNote: `${details.title} start at $${minimumTotal.toLocaleString(
        "en-US",
      )}. I'll suggest the best fit for your budget.`,
    };
  }

  return { startingPricesLine, belowRangeNote: null };
}

export function getStepErrorMessageV4(
  stepId: InquiryWizardV4StepId,
  errors: ErrorMap = {},
  orderItems?: InquiryFormValues["orderItems"],
): string {
  switch (stepId) {
    case "select_desserts":
      return "Pick at least one dessert to continue.";
    case "event_details":
      return "Please review the event details below before continuing.";
    case "customize_items": {
      if (orderItems && orderItems.length > 0) {
        const failingProductTypes = new Set<ProductType>();

        for (const key of Object.keys(errors)) {
          const match = countFieldPattern.exec(key);
          if (!match) {
            continue;
          }

          const item = orderItems[Number(match[1])];
          if (item) {
            failingProductTypes.add(item.productType);
          }
        }

        if (failingProductTypes.size > 0) {
          const orderedTypes = productTypes.filter((productType) =>
            failingProductTypes.has(productType),
          );
          const phrases = orderedTypes.map((productType) => {
            const label = getV4ProductName(productType);
            return productType === "custom-cake" ||
              productType === "wedding-cake"
              ? `servings for ${label}`
              : `a count for ${label}`;
          });

          return `Add ${formatEnglishList(phrases)} before continuing.`;
        }
      }

      return "Please review the highlighted item details below before continuing.";
    }
    case "style_inspiration":
      return "Please review the inspiration details below before continuing.";
    case "review_submit":
    default:
      return "Please review the highlighted fields before submitting.";
  }
}

export function getStepCompletedAnalyticsParamsV4(
  stepId: InquiryWizardV4StepId,
  values: InquiryFormValues,
  leadTimeBucket?: string,
): AnalyticsParams {
  if (stepId === "event_details") {
    return {
      budget_bucket: getBudgetBucket(values.budgetRange),
      delivery_method: values.fulfillmentMethod,
      lead_time_bucket: leadTimeBucket ?? getLeadTimeBucket(values.eventDate),
    };
  }

  if (stepId === "style_inspiration") {
    return {
      selected_product_count: values.orderItems.length,
      has_inspiration_links: values.inspirationLinks.length > 0,
    };
  }

  return {
    selected_product_count: values.orderItems.length,
  };
}

function getRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function getSafeProductType(value: unknown): ProductType | null {
  return typeof value === "string" && productTypeSet.has(value)
    ? (value as ProductType)
    : null;
}

function getOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function getFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function getEnumValue<T extends string>(
  value: unknown,
  allowedValues: Set<string>,
  fallback: T,
): T {
  return typeof value === "string" && allowedValues.has(value)
    ? (value as T)
    : fallback;
}

function parseDraftV2OrderItem(
  value: unknown,
): InquiryFormValues["orderItems"][number] | null {
  const source = getRecord(value);
  const productType = getSafeProductType(source.productType);

  if (!productType) {
    return null;
  }

  return {
    productType,
    quantity: getFiniteNumber(source.quantity) ?? 1,
    servings: getFiniteNumber(source.servings),
    flavorNotes: getOptionalString(source.flavorNotes),
    designNotes: getOptionalString(source.designNotes),
    inspirationNotes: getOptionalString(source.inspirationNotes),
    sizeLabel: getOptionalString(source.sizeLabel),
    tiers: getFiniteNumber(source.tiers),
    shape: getOptionalString(source.shape) as InquiryFormValues["orderItems"][number]["shape"],
    icingStyle: getOptionalString(
      source.icingStyle,
    ) as InquiryFormValues["orderItems"][number]["icingStyle"],
    cupcakeCount: getFiniteNumber(source.cupcakeCount),
    cookieCount: getFiniteNumber(source.cookieCount),
    macaronCount: getFiniteNumber(source.macaronCount),
    kitCount: getFiniteNumber(source.kitCount),
    weddingServings: getFiniteNumber(source.weddingServings),
    topperText: getOptionalString(source.topperText),
    colorPalette: getOptionalString(source.colorPalette),
  };
}

function parseDraftV2Values(value: unknown): InquiryFormValues {
  const defaults = createInitialWizardV4Values();
  const source = getRecord(value);
  const orderItems = Array.isArray(source.orderItems)
    ? source.orderItems
        .map(parseDraftV2OrderItem)
        .filter((item): item is InquiryFormValues["orderItems"][number] =>
          Boolean(item),
        )
    : [];
  const inspirationLinks = Array.isArray(source.inspirationLinks)
    ? source.inspirationLinks.filter(
        (entry): entry is string => typeof entry === "string",
      )
    : [];

  return {
    ...defaults,
    eventType: typeof source.eventType === "string" ? source.eventType : "",
    eventDate: typeof source.eventDate === "string" ? source.eventDate : "",
    guestCount: getFiniteNumber(source.guestCount),
    fulfillmentMethod: getEnumValue(
      source.fulfillmentMethod,
      fulfillmentMethodSet,
      defaults.fulfillmentMethod,
    ),
    deliveryZip: getOptionalString(source.deliveryZip),
    budgetRange: getEnumValue(
      source.budgetRange,
      budgetRangeSet,
      defaults.budgetRange,
    ),
    budgetFlexibility: getEnumValue(
      source.budgetFlexibility,
      budgetFlexibilitySet,
      defaults.budgetFlexibility,
    ),
    orderItems,
    colorPalette: getOptionalString(source.colorPalette),
    inspirationLinks,
    inspirationText: getOptionalString(source.inspirationText),
    customerName:
      typeof source.customerName === "string" ? source.customerName : "",
    customerEmail:
      typeof source.customerEmail === "string" ? source.customerEmail : "",
    customerPhone:
      typeof source.customerPhone === "string" ? source.customerPhone : "",
    instagramHandle: getOptionalString(source.instagramHandle),
    preferredContact: getEnumValue(
      source.preferredContact,
      preferredContactSet,
      defaults.preferredContact,
    ),
    howDidYouHear: getOptionalString(source.howDidYouHear),
    additionalNotes: getOptionalString(source.additionalNotes),
  };
}

function parseDraftV2Logistics(value: unknown): WizardV4Logistics | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const source = value as Record<string, unknown>;
  const timeWindow =
    typeof source.timeWindow === "string" &&
    timeWindowByValue.has(source.timeWindow)
      ? (source.timeWindow as TimeWindowValue)
      : undefined;
  const venueAddress = getOptionalString(source.venueAddress)?.slice(
    0,
    MAX_VENUE_ADDRESS_LENGTH,
  );
  const allergyNotes =
    cleanAllergyNotes(getOptionalString(source.allergyNotes)) ??
    convertLegacyDraftDietary(source.dietaryChips, source.dietaryOther);

  return {
    timeWindow,
    venueAddress,
    allergyNotes,
  };
}

/** Folds dietary chips saved by earlier v4 drafts into the allergy note so nothing the customer typed is lost. */
function convertLegacyDraftDietary(
  chipsValue: unknown,
  otherValue: unknown,
): string | undefined {
  const chips = Array.isArray(chipsValue)
    ? Array.from(
        new Set(
          chipsValue.filter(
            (chip): chip is string =>
              typeof chip === "string" && legacyDietaryChipSet.has(chip) && chip !== "Other",
          ),
        ),
      )
    : [];
  const other =
    Array.isArray(chipsValue) && chipsValue.includes("Other")
      ? getOptionalString(otherValue)
      : undefined;

  return cleanAllergyNotes([...chips, other].filter(Boolean).join(", "));
}

function isLogisticsEmpty(logistics: WizardV4Logistics): boolean {
  return (
    !logistics.timeWindow &&
    !logistics.venueAddress?.trim() &&
    !logistics.allergyNotes?.trim()
  );
}

export function createWizardDraftV2({
  currentStepId,
  activeItemType,
  values,
  logistics,
  freeTextNote,
  savedAt,
}: {
  currentStepId: InquiryWizardV4StepId;
  activeItemType: ProductType | null;
  values: InquiryFormValues;
  logistics: WizardV4Logistics;
  freeTextNote?: string;
  savedAt?: string;
}): WizardDraftV2 {
  const selectedProductTypes = new Set(
    values.orderItems.map((item) => item.productType),
  );
  const safeActiveItemType =
    activeItemType && selectedProductTypes.has(activeItemType)
      ? activeItemType
      : null;

  return {
    version: WIZARD_DRAFT_V2_VERSION,
    savedAt: savedAt ?? new Date().toISOString(),
    currentStepId: v4StepIdSet.has(currentStepId)
      ? currentStepId
      : "select_desserts",
    activeItemType: safeActiveItemType,
    values: JSON.parse(JSON.stringify(values)) as InquiryFormValues,
    logistics: {
      timeWindow: logistics.timeWindow,
      venueAddress: logistics.venueAddress,
      allergyNotes: logistics.allergyNotes,
    },
    freeTextNote: freeTextNote || undefined,
  };
}

function getDefaultLocalStorage(): StorageLike | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function getDefaultSessionStorage(): StorageLike | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function writeStoredWizardDraftV2(
  draft: WizardDraftV2,
  options?: { localStorage?: StorageLike },
): boolean {
  const local = options?.localStorage ?? getDefaultLocalStorage();

  if (!local) {
    return false;
  }

  try {
    local.setItem(WIZARD_DRAFT_V2_STORAGE_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredWizardDraftV2(options?: {
  localStorage?: StorageLike;
  sessionStorage?: StorageLike;
}): void {
  const local = options?.localStorage ?? getDefaultLocalStorage();
  const session = options?.sessionStorage ?? getDefaultSessionStorage();

  try {
    local?.removeItem(WIZARD_DRAFT_V2_STORAGE_KEY);
  } catch {
    // Storage can be unavailable in private or restricted browser modes.
  }

  try {
    session?.removeItem(wizardDraftStorageKey);
  } catch {
    // Storage can be unavailable in private or restricted browser modes.
  }
}

export function readStoredWizardDraftV2(options?: {
  localStorage?: StorageLike;
  sessionStorage?: StorageLike;
  nowMs?: number;
}): WizardDraftV2 | null {
  const local = options?.localStorage ?? getDefaultLocalStorage();
  const session = options?.sessionStorage ?? getDefaultSessionStorage();
  const nowMs = options?.nowMs ?? Date.now();

  let rawV2: string | null = null;
  try {
    rawV2 = local?.getItem(WIZARD_DRAFT_V2_STORAGE_KEY) ?? null;
  } catch {
    rawV2 = null;
  }

  if (rawV2) {
    try {
      const parsed = JSON.parse(rawV2) as Partial<WizardDraftV2> & {
        values?: unknown;
        logistics?: unknown;
      };

      if (parsed.version === WIZARD_DRAFT_V2_VERSION && parsed.values) {
        const savedAtMs =
          typeof parsed.savedAt === "string" ? Date.parse(parsed.savedAt) : NaN;

        if (
          Number.isNaN(savedAtMs) ||
          nowMs - savedAtMs > WIZARD_DRAFT_V2_TTL_MS
        ) {
          try {
            local?.removeItem(WIZARD_DRAFT_V2_STORAGE_KEY);
          } catch {
            // Ignore cleanup failure in restricted storage modes.
          }
        } else {
          const values = parseDraftV2Values(parsed.values);
          const selectedProductTypes = new Set(
            values.orderItems.map((item) => item.productType),
          );
          const parsedActiveItem = getSafeProductType(parsed.activeItemType);
          const activeItemType =
            parsedActiveItem && selectedProductTypes.has(parsedActiveItem)
              ? parsedActiveItem
              : null;
          const currentStepId =
            typeof parsed.currentStepId === "string" &&
            v4StepIdSet.has(parsed.currentStepId)
              ? (parsed.currentStepId as InquiryWizardV4StepId)
              : "select_desserts";

          const parsedLogistics = parseDraftV2Logistics(parsed.logistics);
          let logistics = parsedLogistics ?? createEmptyWizardV4Logistics();
          let freeTextNote =
            typeof parsed.freeTextNote === "string"
              ? parsed.freeTextNote || undefined
              : undefined;

          if (!parsedLogistics || isLogisticsEmpty(logistics)) {
            const extracted = parseAdditionalNotesToLogistics(
              values.additionalNotes,
            );
            if (!isLogisticsEmpty(extracted.logistics)) {
              logistics = extracted.logistics;
              if (freeTextNote === undefined) {
                freeTextNote = extracted.freeText || undefined;
              }
            }
          }

          return {
            version: WIZARD_DRAFT_V2_VERSION,
            savedAt: parsed.savedAt!,
            currentStepId,
            activeItemType,
            values,
            logistics,
            freeTextNote,
          };
        }
      }
    } catch {
      // Malformed JSON in localStorage; fall through to v1 migration check.
    }
  }

  let rawV1: string | null = null;
  try {
    rawV1 = session?.getItem(wizardDraftStorageKey) ?? null;
  } catch {
    rawV1 = null;
  }

  if (!rawV1) {
    return null;
  }

  const parsedV1 = parseWizardDraft(rawV1);
  if (!parsedV1) {
    return null;
  }

  const migratedStepId =
    V1_INDEX_TO_STEP_ID[parsedV1.currentStep] ?? "select_desserts";
  const extracted = parseAdditionalNotesToLogistics(
    parsedV1.values.additionalNotes,
  );
  const migrated: WizardDraftV2 = {
    version: WIZARD_DRAFT_V2_VERSION,
    savedAt: parsedV1.savedAt,
    currentStepId: migratedStepId,
    activeItemType: parsedV1.activeItemType,
    values: parsedV1.values,
    logistics: extracted.logistics,
    freeTextNote: extracted.freeText || undefined,
  };

  writeStoredWizardDraftV2(migrated, { localStorage: local });

  try {
    session?.removeItem(wizardDraftStorageKey);
  } catch {
    // Ignore sessionStorage cleanup failure.
  }

  return migrated;
}

export function hasMeaningfulWizardV4State(
  values: InquiryFormValues,
  logistics?: WizardV4Logistics,
  freeTextNote?: string,
): boolean {
  return Boolean(
    values.eventType.trim() ||
      values.eventDate.trim() ||
      values.guestCount !== undefined ||
      values.fulfillmentMethod !== "pickup" ||
      values.deliveryZip?.trim() ||
      values.budgetRange !== "not-sure" ||
      values.budgetFlexibility !== "moderate" ||
      values.orderItems.length > 0 ||
      values.colorPalette?.trim() ||
      values.inspirationLinks.some((link) => link.trim().length > 0) ||
      values.inspirationText?.trim() ||
      values.customerName.trim() ||
      values.customerEmail.trim() ||
      values.customerPhone.trim() ||
      values.instagramHandle?.trim() ||
      values.preferredContact !== "text" ||
      values.howDidYouHear?.trim() ||
      values.additionalNotes?.trim() ||
      logistics?.timeWindow ||
      logistics?.venueAddress?.trim() ||
      logistics?.allergyNotes?.trim() ||
      freeTextNote?.trim(),
  );
}

export type WizardV4SubmissionResult =
  | InquirySubmissionResponse
  | {
      persisted: false;
      previewDryRun: true;
      referenceCode: string;
      inquiryId?: undefined;
    };

function isPersistedInquirySubmissionResponse(
  value: unknown,
): value is InquirySubmissionResponse {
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

export function isPreviewDryRunSubmissionResponse(
  value: unknown,
): value is Extract<WizardV4SubmissionResult, { previewDryRun: true }> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    candidate.persisted === false &&
    candidate.previewDryRun === true &&
    typeof candidate.referenceCode === "string" &&
    candidate.referenceCode.length > 0 &&
    candidate.inquiryId === undefined
  );
}

export async function submitWizardV4InquiryRequest(
  {
    values,
    honeypotValue,
    startedAt,
    intakeMode = "form",
  }: {
    values: InquiryFormValues;
    honeypotValue: string;
    startedAt: number;
    intakeMode?: "form" | "describe";
  },
  fetchImpl: typeof fetch = fetch,
): Promise<WizardV4SubmissionResult> {
  const response = await fetchImpl("/api/inquiries", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      payload: values,
      startedAt,
      website: honeypotValue,
      intakeMode,
    }),
  });
  const responseText = await response.text();
  let payload: unknown = null;

  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    throw new Error(
      payload &&
        typeof payload === "object" &&
        "error" in payload &&
        typeof payload.error === "string"
        ? payload.error
        : "We could not submit the inquiry right now.",
    );
  }

  if (
    isPersistedInquirySubmissionResponse(payload) ||
    isPreviewDryRunSubmissionResponse(payload)
  ) {
    return payload;
  }

  throw new Error("We could not confirm that the inquiry was saved.");
}
