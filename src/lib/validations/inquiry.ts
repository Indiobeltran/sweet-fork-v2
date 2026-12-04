import { z } from "zod";

import {
  budgetFlexibilityValues,
  budgetRangeValues,
  productTypes,
} from "@/types/domain";
import { BUSINESS_TIME_ZONE } from "@/lib/business-time";
import {
  MAX_COLOR_PALETTE_LENGTH,
  MAX_GUEST_COUNT,
  MAX_INSPIRATION_NOTES_LENGTH,
  MAX_ITEM_COLOR_PALETTE_LENGTH,
  MAX_ORDER_ITEM_COUNT,
} from "@/lib/validations/inquiry-limits";
import {
  sanitizeOptionalTextValue,
  sanitizeTextValue,
} from "@/lib/validations/text";
import {
  MAX_INSPIRATION_LINKS,
  getInvalidInspirationLinkIndex,
  normalizeInspirationLinks,
} from "@/lib/validations/inspiration-links";

const dateInputPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const instagramHandlePattern = /^@?[a-z0-9._]{1,30}$/i;
const instagramUrlPattern =
  /^https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9._]{1,30})(?:[/?#].*)?$/i;
const zipCodePattern = /^\d{5}(?:-\d{4})?$/;
const phoneAllowedPattern = /^[+\d().\-\s]+$/;
export const MAX_INQUIRY_PAYLOAD_SIZE_BYTES = 75_000;

const trimmedOptionalString = (max: number) =>
  z.string().trim().max(max).optional().or(z.literal(""));

function getDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
  }).formatToParts(date);

  return {
    day: parts.find((part) => part.type === "day")?.value ?? "01",
    month: parts.find((part) => part.type === "month")?.value ?? "01",
    year: parts.find((part) => part.type === "year")?.value ?? "1970",
  };
}

function parseDateInput(value: string) {
  const match = dateInputPattern.exec(value);

  if (!match) {
    return null;
  }

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }

  return parsed;
}

function countPhoneDigits(value: string) {
  return value.replace(/\D/g, "").length;
}

function getRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toFiniteNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();

    if (trimmed.length === 0) {
      return undefined;
    }

    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

function normalizeDeliveryZip(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.replace(/\s+/g, "").trim();
  return normalized.length > 0 ? normalized.slice(0, 10) : undefined;
}

function normalizeInstagramHandle(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }

  const sanitized = sanitizeTextValue(value);

  if (sanitized.length === 0) {
    return undefined;
  }

  const urlMatch = instagramUrlPattern.exec(sanitized);
  const candidate = urlMatch?.[1] ?? sanitized.replace(/^@+/, "");
  const handle = candidate.replace(/[^a-z0-9._]/gi, "").slice(0, 30);

  return handle.length > 0 ? `@${handle}` : undefined;
}

export function getMinimumInquiryDate(referenceDate = new Date()) {
  const { day, month, year } = getDateParts(referenceDate);
  return `${year}-${month}-${day}`;
}

const futureDateSchema = z
  .string()
  .trim()
  .min(1, "Choose your event date.")
  .refine((value) => Boolean(parseDateInput(value)), {
    message: "Enter a valid event date.",
  })
  .refine((value) => value >= getMinimumInquiryDate(), "Event date cannot be in the past.");

export const inquiryItemSchema = z
  .object({
    productType: z.enum(productTypes),
    quantity: z.coerce.number().int().min(1).max(100),
    servings: z.coerce.number().int().min(1).max(MAX_ORDER_ITEM_COUNT).optional(),
    flavorNotes: trimmedOptionalString(600),
    designNotes: trimmedOptionalString(1200),
    inspirationNotes: trimmedOptionalString(MAX_INSPIRATION_NOTES_LENGTH),
    sizeLabel: trimmedOptionalString(80),
    tiers: z.coerce.number().int().min(1).max(6).optional(),
    shape: z.enum(["round", "heart", "sheet", "tiered", "mini", "assorted"]).optional(),
    icingStyle: z.enum(["buttercream", "fondant", "textured", "painted", "mixed"]).optional(),
    cupcakeCount: z.coerce.number().int().min(12).max(MAX_ORDER_ITEM_COUNT).optional(),
    cookieCount: z.coerce.number().int().min(12).max(MAX_ORDER_ITEM_COUNT).optional(),
    macaronCount: z.coerce.number().int().min(12).max(MAX_ORDER_ITEM_COUNT).optional(),
    kitCount: z.coerce.number().int().min(1).max(MAX_ORDER_ITEM_COUNT).optional(),
    weddingServings: z.coerce.number().int().min(1).max(MAX_ORDER_ITEM_COUNT).optional(),
    topperText: trimmedOptionalString(240),
    colorPalette: trimmedOptionalString(MAX_ITEM_COLOR_PALETTE_LENGTH),
  })
  .superRefine((value, ctx) => {
    if (
      (value.productType === "custom-cake" || value.productType === "wedding-cake") &&
      !value.servings &&
      !value.weddingServings
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["servings"],
        message: "Cake selections need an estimated serving count.",
      });
    }

    if (value.productType === "cupcakes" && !value.cupcakeCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cupcakeCount"],
        message: "Cupcake count is required.",
      });
    }

    if (value.productType === "sugar-cookies" && !value.cookieCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cookieCount"],
        message: "Cookie count is required.",
      });
    }

    if (value.productType === "macarons" && !value.macaronCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["macaronCount"],
        message: "Macaron count is required.",
      });
    }

    if (value.productType === "diy-kit" && !value.kitCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["kitCount"],
        message: "DIY kit quantity is required.",
      });
    }
  });

const inquiryEventDetailsBaseSchema = z.object({
  eventType: z.string().trim().min(2, "Tell me what you're celebrating.").max(80),
  eventDate: futureDateSchema,
  guestCount: z.coerce.number().int().min(1).max(MAX_GUEST_COUNT).optional(),
  fulfillmentMethod: z.enum(["pickup", "delivery"]),
  deliveryZip: z.string().trim().optional(),
  budgetRange: z.enum(budgetRangeValues, {
    errorMap: () => ({ message: "Choose the overall budget range." }),
  }),
  budgetFlexibility: z.enum(budgetFlexibilityValues, {
    errorMap: () => ({ message: "Choose how flexible the budget is." }),
  }),
});

function addEventRefinements<Schema extends z.ZodTypeAny>(
  schema: Schema,
): z.ZodEffects<Schema, z.output<Schema>, z.input<Schema>> {
  return schema.superRefine((value, ctx) => {
    const eventValue = value as z.infer<typeof inquiryEventDetailsBaseSchema>;

    if (eventValue.fulfillmentMethod === "delivery") {
      if (!eventValue.deliveryZip) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["deliveryZip"],
          message: "Delivery requests need a ZIP code.",
        });
      } else if (!zipCodePattern.test(eventValue.deliveryZip)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["deliveryZip"],
          message: "Enter a valid ZIP code.",
        });
      }
    }
  }) as z.ZodEffects<Schema, z.output<Schema>, z.input<Schema>>;
}

export const inquiryEventDetailsSchema = addEventRefinements(
  inquiryEventDetailsBaseSchema,
);

export const inquirySelectionSchema = z.object({
  orderItems: z
    .array(
      z.object({
        productType: z.enum(productTypes),
      }),
    )
    .min(1, "Select at least one product to continue."),
});

export const inquiryItemDetailsSchema = z.object({
  orderItems: z.array(inquiryItemSchema).min(1),
});

export const inquiryInspirationSchema = z.object({
  colorPalette: trimmedOptionalString(MAX_COLOR_PALETTE_LENGTH),
  inspirationLinks: z
    .array(z.string())
    .max(MAX_INSPIRATION_LINKS, `Add no more than ${MAX_INSPIRATION_LINKS} inspiration links.`)
    .superRefine((links, ctx) => {
      const invalidIndex = getInvalidInspirationLinkIndex(links);

      if (invalidIndex !== -1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Review inspiration link ${invalidIndex + 1}. Paste a public website address such as pinterest.com/your-board.`,
        });
      }
    }),
  inspirationText: trimmedOptionalString(MAX_INSPIRATION_NOTES_LENGTH),
});

export const inquiryContactSchema = z.object({
  customerName: z.string().trim().min(2, "Enter your name.").max(120),
  customerEmail: z.string().trim().email("Enter a valid email address."),
  customerPhone: z
    .string()
    .trim()
    .min(10, "Enter a valid phone number with area code.")
    .max(30)
    .refine((value) => phoneAllowedPattern.test(value), {
      message: "Use numbers and standard phone punctuation only.",
    })
    .refine((value) => {
      const digits = countPhoneDigits(value);
      return digits >= 10 && digits <= 15;
    }, "Enter a valid phone number with area code."),
  instagramHandle: z
    .string()
    .trim()
    .max(31)
    .optional()
    .or(z.literal(""))
    .refine((value) => !value || instagramHandlePattern.test(value), {
      message: "Use an Instagram handle like @sweetfork.",
    }),
  preferredContact: z.enum(["email", "text", "phone"]),
  howDidYouHear: trimmedOptionalString(120),
  additionalNotes: trimmedOptionalString(2000),
});

export const inquirySchema = addEventRefinements(
  inquiryEventDetailsBaseSchema
    .merge(inquiryItemDetailsSchema)
    .merge(inquiryInspirationSchema)
    .merge(inquiryContactSchema),
);

export type InquiryFormValues = z.infer<typeof inquirySchema>;

export function normalizeInquiryFormValues(values: unknown): InquiryFormValues {
  const source = getRecord(values);
  const orderItems = Array.isArray(source.orderItems)
    ? source.orderItems
        .map((item) =>
          item && typeof item === "object"
            ? (item as Partial<InquiryFormValues["orderItems"][number]>)
            : null,
        )
        .filter(
          (
            item,
          ): item is Partial<InquiryFormValues["orderItems"][number]> & {
            productType: string;
          } => Boolean(item && typeof item.productType === "string"),
        )
    : [];
  return {
    eventType: sanitizeTextValue(
      typeof source.eventType === "string" ? source.eventType : "",
    ),
    eventDate: typeof source.eventDate === "string" ? source.eventDate.trim() : "",
    guestCount:
      toFiniteNumber(source.guestCount),
    fulfillmentMethod:
      typeof source.fulfillmentMethod === "string"
        ? (source.fulfillmentMethod as InquiryFormValues["fulfillmentMethod"])
        : ("" as InquiryFormValues["fulfillmentMethod"]),
    deliveryZip: normalizeDeliveryZip(source.deliveryZip),
    budgetRange:
      typeof source.budgetRange === "string"
        ? (source.budgetRange as InquiryFormValues["budgetRange"])
        : ("" as InquiryFormValues["budgetRange"]),
    budgetFlexibility:
      typeof source.budgetFlexibility === "string"
        ? (source.budgetFlexibility as InquiryFormValues["budgetFlexibility"])
        : ("" as InquiryFormValues["budgetFlexibility"]),
    colorPalette:
      typeof source.colorPalette === "string"
        ? sanitizeOptionalTextValue(source.colorPalette, { multiline: true })
        : undefined,
    inspirationLinks: normalizeInspirationLinks(source.inspirationLinks),
    inspirationText:
      typeof source.inspirationText === "string"
        ? sanitizeOptionalTextValue(source.inspirationText, { multiline: true })
        : undefined,
    customerName: sanitizeTextValue(
      typeof source.customerName === "string" ? source.customerName : "",
    ),
    customerEmail:
      typeof source.customerEmail === "string"
        ? source.customerEmail.trim().toLowerCase()
        : "",
    customerPhone: sanitizeTextValue(
      typeof source.customerPhone === "string" ? source.customerPhone : "",
    ),
    instagramHandle: normalizeInstagramHandle(source.instagramHandle),
    preferredContact:
      typeof source.preferredContact === "string"
        ? (source.preferredContact as InquiryFormValues["preferredContact"])
        : ("" as InquiryFormValues["preferredContact"]),
    howDidYouHear:
      typeof source.howDidYouHear === "string"
        ? sanitizeOptionalTextValue(source.howDidYouHear)
        : undefined,
    additionalNotes:
      typeof source.additionalNotes === "string"
        ? sanitizeOptionalTextValue(source.additionalNotes, { multiline: true })
        : undefined,
    orderItems: orderItems.map((item) => ({
      productType: item.productType as InquiryFormValues["orderItems"][number]["productType"],
      quantity: toFiniteNumber(item.quantity) ?? 1,
      servings: toFiniteNumber(item.servings),
      flavorNotes:
        typeof item.flavorNotes === "string"
          ? sanitizeOptionalTextValue(item.flavorNotes, { multiline: true })
          : undefined,
      designNotes:
        typeof item.designNotes === "string"
          ? sanitizeOptionalTextValue(item.designNotes, { multiline: true })
          : undefined,
      inspirationNotes:
        typeof item.inspirationNotes === "string"
          ? sanitizeOptionalTextValue(item.inspirationNotes, { multiline: true })
          : undefined,
      sizeLabel:
        typeof item.sizeLabel === "string" ? sanitizeOptionalTextValue(item.sizeLabel) : undefined,
      tiers: toFiniteNumber(item.tiers),
      shape:
        typeof item.shape === "string"
          ? (item.shape as InquiryFormValues["orderItems"][number]["shape"])
          : undefined,
      icingStyle:
        typeof item.icingStyle === "string"
          ? (item.icingStyle as InquiryFormValues["orderItems"][number]["icingStyle"])
          : undefined,
      cupcakeCount: toFiniteNumber(item.cupcakeCount),
      cookieCount: toFiniteNumber(item.cookieCount),
      macaronCount: toFiniteNumber(item.macaronCount),
      kitCount: toFiniteNumber(item.kitCount),
      weddingServings: toFiniteNumber(item.weddingServings),
      topperText:
        typeof item.topperText === "string"
          ? sanitizeOptionalTextValue(item.topperText, { multiline: true })
          : undefined,
      colorPalette:
        typeof item.colorPalette === "string"
          ? sanitizeOptionalTextValue(item.colorPalette, { multiline: true })
          : undefined,
    })),
  };
}

export function createEmptyInquiryValues(): InquiryFormValues {
  return {
    eventType: "",
    eventDate: "",
    guestCount: undefined,
    fulfillmentMethod: "pickup",
    deliveryZip: undefined,
    budgetRange: "not-sure",
    budgetFlexibility: "moderate",
    orderItems: [],
    colorPalette: undefined,
    inspirationLinks: [],
    inspirationText: undefined,
    customerName: "",
    customerEmail: "",
    customerPhone: "",
    instagramHandle: undefined,
    preferredContact: "email",
    howDidYouHear: undefined,
    additionalNotes: undefined,
  };
}
