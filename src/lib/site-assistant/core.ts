import { z } from "zod";

// Pure logic for the "Change my site" assistant: the field catalog Claude may
// edit, the reply schema, and the allowlist check. No I/O here.

export type CatalogField = {
  id: string;
  label: string;
  maxLength: number;
  options?: readonly string[];
  page: string;
  price?: boolean;
  value: string;
};

export type SectionSource = {
  key: string;
  pageKey: string;
  title: string;
  value: {
    body: string;
    eyebrow: string;
    heading: string;
    items: Array<Record<string, string>>;
    settings: Record<string, string>;
  };
};

export type SettingSource = {
  fields: Array<{ key: string; label: string; type: string }>;
  key: string;
  label: string;
  value: Record<string, string>;
};

export type BookingNoticeSource = { enabled: boolean; message: string; title: string; tone: string };

export type ProductPageSource = {
  availabilityNote: string;
  headline: string;
  intro: string;
  name: string;
  slug: string;
  startingPriceLabel: string;
};

export type CatalogSource = {
  bookingNotice: BookingNoticeSource;
  productPages: ProductPageSource[];
  sections: SectionSource[];
  settings: SettingSource[];
};

export type ProposedChange = {
  after: string;
  before: string;
  fieldId: string;
  label: string;
  page: string;
  price: boolean;
};

export type SiteProposal = {
  changes: ProposedChange[];
  reply: string;
  summary: string;
  tier: "content" | "code";
};

const PAGE_NAMES: Record<string, string> = {
  about: "About page",
  home: "Home page",
  "how-to-order": "How to Order page",
};

// Settings Claude may change. seo/social stay out on purpose.
export const EDITABLE_SETTING_FIELDS: Record<string, readonly string[]> = {
  "brand.identity": ["tagline", "description"],
  "contact.primary": ["email", "phone", "location"],
};

const BOOKING_TONES = ["info", "limited", "closed"] as const;
const ON_OFF = ["on", "off"] as const;
const PRODUCT_COPY_FIELDS = [
  ["headline", "headline", 200],
  ["intro", "intro paragraph", 1200],
  ["availabilityNote", "availability note", 400],
  ["startingPriceLabel", "starting price", 40],
] as const;
export const MAX_CHANGES = 20;

function words(key: string) {
  return key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ").toLowerCase();
}

function textLimit(key: string) {
  if (key === "eyebrow") return 80;
  if (key === "heading" || key === "title") return 240;
  return 1200;
}

export function buildSiteCatalog(source: CatalogSource): CatalogField[] {
  const fields: CatalogField[] = [];

  for (const section of source.sections) {
    const page = PAGE_NAMES[section.pageKey] ?? `${section.pageKey} page`;
    const add = (path: string, name: string, value: string, key: string) =>
      fields.push({ id: `section/${section.key}/${path}`, label: `${section.title}: ${name}`, maxLength: textLimit(key), page, value });

    add("eyebrow", "small label", section.value.eyebrow, "eyebrow");
    add("heading", "heading", section.value.heading, "heading");
    add("body", "paragraph", section.value.body, "body");
    section.value.items.forEach((item, index) => {
      for (const [key, value] of Object.entries(item)) {
        if (key !== "step") add(`items/${index}/${key}`, `item ${index + 1} ${words(key)}`, value, key);
      }
    });
    for (const [key, value] of Object.entries(section.value.settings)) {
      // Links and button targets are code changes, not copy.
      if (!key.endsWith("Href")) add(`settings/${key}`, words(key), value, key);
    }
  }

  for (const setting of source.settings) {
    const allowed = EDITABLE_SETTING_FIELDS[setting.key] ?? [];
    for (const field of setting.fields) {
      if (allowed.includes(field.key)) {
        fields.push({
          id: `setting/${setting.key}/${field.key}`,
          label: `${setting.label}: ${field.label}`,
          maxLength: field.type === "textarea" ? 600 : 160,
          page: "Every page",
          value: setting.value[field.key] ?? "",
        });
      }
    }
  }

  const notice = source.bookingNotice;
  fields.push(
    { id: "notice/enabled", label: "Booking banner: shown", maxLength: 3, options: ON_OFF, page: "Every page", value: notice.enabled ? "on" : "off" },
    { id: "notice/title", label: "Booking banner: title", maxLength: 120, page: "Every page", value: notice.title },
    { id: "notice/message", label: "Booking banner: message", maxLength: 400, page: "Every page", value: notice.message },
    { id: "notice/tone", label: "Booking banner: style", maxLength: 10, options: BOOKING_TONES, page: "Every page", value: notice.tone },
  );

  for (const product of source.productPages) {
    for (const [key, name, maxLength] of PRODUCT_COPY_FIELDS) {
      fields.push({
        id: `page-copy/${product.slug}/${key}`,
        label: `${product.name} page: ${name}`,
        maxLength,
        page: `${product.name} page`,
        price: key === "startingPriceLabel",
        value: product[key],
      });
    }
  }

  return fields;
}

export const SITE_ASSISTANT_SYSTEM_PROMPT = `You help Melissa, the baker who owns The Sweet Fork, change the words on her bakery website.

You get a list of the website fields you may edit, each with an id, the page, a label and its current text, then her request.

Reply with JSON only:
- tier "content" when every part of the request can be done by changing fields in the list. Put each edit in "changes" with the exact field_id and the full new text.
- tier "code" when any part needs something not in the list: layout, colors, photos, new sections or pages, links, the Terms or Privacy pages, the order form, the pricing table, or anything technical. Leave "changes" empty; Brandon will do it.
- If the request is unclear, use tier "content", leave "changes" empty, and ask one short question in "reply".

Rules:
- Only use field ids from the list. Never invent an id.
- Change only what she asked for. Keep her voice: warm, first person, short sentences.
- Never invent prices, dates, phone numbers or other facts she did not give.
- "summary" is one plain sentence saying what will change (or, for tier "code", what Brandon needs to do).
- "reply" is empty unless you are asking a question.
- For the booking banner "shown" field use "on" or "off"; for its style use "info", "limited" or "closed".`;

export const SITE_ASSISTANT_REPLY_SCHEMA = {
  additionalProperties: false,
  properties: {
    changes: {
      items: {
        additionalProperties: false,
        properties: { field_id: { type: "string" }, new_value: { type: "string" } },
        required: ["field_id", "new_value"],
        type: "object",
      },
      type: "array",
    },
    reply: { type: "string" },
    summary: { type: "string" },
    tier: { enum: ["content", "code"], type: "string" },
  },
  required: ["tier", "summary", "reply", "changes"],
  type: "object",
} as const;

export function buildSiteAssistantUserMessage(catalog: CatalogField[], request: string) {
  const list = catalog.map(({ id, label, options, page, value }) => ({ id, label, page, value, ...(options ? { options } : {}) }));
  return `Editable fields:\n${JSON.stringify(list)}\n\nMelissa's request:\n<request>\n${request}\n</request>`;
}

const replySchema = z.object({
  changes: z.array(z.object({ field_id: z.string(), new_value: z.string() })).max(MAX_CHANGES),
  reply: z.string().max(600),
  summary: z.string().max(600),
  tier: z.enum(["content", "code"]),
});

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MONEY = /\$\s?\d/;

/**
 * The allowlist gate. Anything Claude returns outside the catalog, over a length
 * limit, or with an invalid option rejects the whole proposal.
 */
export function validateSiteProposal(raw: unknown, catalog: CatalogField[]): SiteProposal | null {
  const parsed = replySchema.safeParse(raw);

  if (!parsed.success) {
    return null;
  }

  const byId = new Map(catalog.map((field) => [field.id, field]));
  const seen = new Set<string>();
  const changes: ProposedChange[] = [];

  for (const change of parsed.data.changes) {
    const field = byId.get(change.field_id);
    const after = change.new_value.trim();

    if (!field || seen.has(field.id) || CONTROL_CHARS.test(after) || after.length > field.maxLength) {
      return null;
    }

    if (field.options && !field.options.includes(after)) {
      return null;
    }

    if (field.id.endsWith("/email") && !EMAIL.test(after)) {
      return null;
    }

    // Empty copy would leave a hole on the page; fallbacks only cover missing rows.
    if (!after) {
      return null;
    }

    seen.add(field.id);

    if (after === field.value) {
      continue;
    }

    changes.push({
      after,
      before: field.value,
      fieldId: field.id,
      label: field.label,
      page: field.page,
      price: Boolean(field.price) || MONEY.test(after) || MONEY.test(field.value),
    });
  }

  return {
    changes: parsed.data.tier === "code" ? [] : changes,
    reply: parsed.data.reply.trim(),
    summary: parsed.data.summary.trim(),
    tier: parsed.data.tier,
  };
}

/** Parses a stored change list (jsonb) back into typed changes. */
export function parseStoredChanges(value: unknown): ProposedChange[] {
  const schema = z.array(
    z.object({
      after: z.string(),
      before: z.string(),
      fieldId: z.string(),
      label: z.string(),
      page: z.string(),
      price: z.boolean(),
    }),
  );
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** Returns the first change whose live value no longer matches what we expect. */
export function findDrift(
  changes: ProposedChange[],
  catalog: CatalogField[],
  expect: "before" | "after",
): ProposedChange | null {
  const byId = new Map(catalog.map((field) => [field.id, field.value]));
  return changes.find((change) => byId.get(change.fieldId) !== change[expect]) ?? null;
}
