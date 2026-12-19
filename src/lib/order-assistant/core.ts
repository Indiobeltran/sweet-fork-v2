// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { getStatusTransitionPatch } from "../admin/order-status.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { getOrderRelativeDateLabel } from "../admin/order-list-view.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { formatBusinessDate } from "../business-time.ts";

/**
 * "Update details" assistant: the only inquiry/order columns Claude may change.
 * Pure (no I/O) so the allowlist and the write list are unit-tested.
 */

export type EntityType = "inquiry" | "order";
export type DetailTable = "inquiries" | "inquiry_items" | "order_items" | "orders";
type FieldKind = "date" | "enum" | "text";

export type DetailField = {
  column: string;
  id: string;
  kind: FieldKind;
  label: string;
  maxLength: number;
  options?: readonly string[];
  rowId: string;
  table: DetailTable;
  value: string;
};

export type DetailItem = {
  design_notes: string | null;
  flavor_notes: string | null;
  id: string;
  product_label: string;
};

type Row = Record<string, unknown> & { id: string };

export type DetailSource = { items: DetailItem[]; row: Row; type: EntityType };

export const INQUIRY_STATUSES = ["new", "reviewing", "quoted", "approved", "declined", "archived"] as const;
export const ORDER_STATUSES = [
  "draft",
  "quoted",
  "confirmed",
  "in-production",
  "fulfilled",
  "completed",
  "cancelled",
] as const;
const FULFILLMENT = ["pickup", "delivery"] as const;

type ColumnDef = { column: string; kind: FieldKind; label: string; maxLength: number; options?: readonly string[] };

// The allowlist. Prices, totals, payments, customer contact info and deletes are not here.
const ENTITY_COLUMNS: Record<EntityType, ColumnDef[]> = {
  inquiry: [
    { column: "event_date", kind: "date", label: "Event date", maxLength: 10 },
    { column: "event_time", kind: "text", label: "Event time", maxLength: 80 },
    { column: "delivery_window", kind: "text", label: "Pickup/delivery time", maxLength: 120 },
    { column: "fulfillment_method", kind: "enum", label: "Pickup or delivery", maxLength: 20, options: FULFILLMENT },
    { column: "internal_summary", kind: "text", label: "Your notes", maxLength: 4000 },
    { column: "status", kind: "enum", label: "Status", maxLength: 20, options: INQUIRY_STATUSES },
  ],
  order: [
    { column: "event_date", kind: "date", label: "Event date", maxLength: 10 },
    { column: "fulfillment_window", kind: "text", label: "Pickup/delivery time", maxLength: 120 },
    { column: "fulfillment_method", kind: "enum", label: "Pickup or delivery", maxLength: 20, options: FULFILLMENT },
    { column: "production_notes", kind: "text", label: "Kitchen notes", maxLength: 4000 },
    { column: "internal_summary", kind: "text", label: "Your notes", maxLength: 4000 },
    { column: "status", kind: "enum", label: "Status", maxLength: 20, options: ORDER_STATUSES },
  ],
};

const ITEM_COLUMNS: ColumnDef[] = [
  { column: "flavor_notes", kind: "text", label: "flavors", maxLength: 1000 },
  { column: "design_notes", kind: "text", label: "design details", maxLength: 2000 },
];

// Order columns a linked inquiry mirrors (same as the order edit form does).
const INQUIRY_MIRROR: Record<string, string> = {
  event_date: "event_date",
  fulfillment_method: "fulfillment_method",
  fulfillment_window: "delivery_window",
  internal_summary: "internal_summary",
};

// Plain words for stored values, matching the Board's stage names.
const VALUE_LABELS: Record<string, string> = {
  approved: "Quoted (approved)",
  archived: "Archived",
  cancelled: "Cancelled",
  completed: "Picked up (done)",
  confirmed: "Baking (confirmed)",
  declined: "Declined",
  delivery: "Delivery",
  draft: "Quoted (draft)",
  fulfilled: "Picked up",
  "in-production": "Baking",
  new: "New inquiry",
  pickup: "Pickup",
  quoted: "Quoted",
  reviewing: "Inquiry (reviewing)",
};

/** "Sat, Dec 19 · tomorrow" for dates, plain labels for enum values, text as-is. */
export function formatDetailValue(kind: FieldKind, value: string, today: string) {
  if (!value) return value;
  if (kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const day = formatBusinessDate(value, { day: "numeric", month: "short", weekday: "short" });
    return `${day} · ${getOrderRelativeDateLabel(value, today)}`;
  }
  return kind === "enum" ? (VALUE_LABELS[value] ?? value) : value;
}

export const CONFIRM_MESSAGE = "Updates admin only, not Square; Forky will check.";

const asText = (value: unknown) => (value === null || value === undefined ? "" : String(value));

export function buildDetailCatalog(source: DetailSource): DetailField[] {
  const table: DetailTable = source.type === "inquiry" ? "inquiries" : "orders";
  const itemTable: DetailTable = source.type === "inquiry" ? "inquiry_items" : "order_items";
  const fields: DetailField[] = ENTITY_COLUMNS[source.type].map((def) => ({
    ...def,
    id: def.column,
    rowId: source.row.id,
    table,
    value: asText(source.row[def.column]),
  }));

  source.items.forEach((item, index) => {
    for (const def of ITEM_COLUMNS) {
      fields.push({
        ...def,
        id: `item/${index}/${def.column}`,
        label: `${item.product_label}: ${def.label}`,
        rowId: item.id,
        table: itemTable,
        value: asText(item[def.column as "design_notes" | "flavor_notes"]),
      });
    }
  });

  return fields;
}

export const ORDER_ASSISTANT_SYSTEM_PROMPT = `You update one bakery inquiry or order for Melissa, the baker, from a short note she typed or dictated.

You get the editable fields (id, label, current value, allowed options) and her note. Return only the fields that should change.

Rules:
- Use only field ids from the list. Never invent fields. You cannot change prices, totals, payments, customer contact details, or delete anything.
- Dates are YYYY-MM-DD. Resolve words like "Saturday" or "tomorrow" from today's date given below; if a date is unclear, ask instead.
- Times go in the pickup/delivery time field as Melissa would write them, e.g. "10:00 AM" or "10:30–11 AM".
- Notes fields: keep the existing text and add the new line at the end; never drop what is there.
- "Close out" an inquiry with no reply means status "declined" (or "archived" if she says archive). For orders, "cancel" means "cancelled".
- If she mentions a payment or a price, do not invent money fields: add a short line to "Your notes" so Forky can check it.
- If the note is unclear or nothing should change, return no changes and ask one short question in "reply".
- "summary" is one short plain sentence of what will change, e.g. "Pickup set to 10:00 AM."`;

export const ORDER_ASSISTANT_REPLY_SCHEMA = {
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
  },
  required: ["summary", "reply", "changes"],
  type: "object",
} as const;

export function buildOrderAssistantUserMessage(input: {
  catalog: DetailField[];
  customerName: string;
  note: string;
  today: string;
  type: EntityType;
}) {
  const fields = input.catalog.map((field) => ({
    id: field.id,
    label: field.label,
    value: field.value,
    ...(field.options ? { options: field.options } : {}),
  }));

  return `Today is ${input.today}. This is ${input.type === "inquiry" ? "an inquiry" : "an order"} for ${input.customerName}.

Editable fields:
${JSON.stringify(fields, null, 2)}

<note>
${input.note}
</note>`;
}

export type DetailChange = { after: string; before: string; fieldId: string; label: string };
export type ConfirmReason = "payment" | "price" | "status";
export type DetailProposal = {
  changes: DetailChange[];
  confirmReasons: ConfirmReason[];
  reply: string;
  summary: string;
};

const MAX_CHANGES = 12;
// Notes may contain line breaks and tabs; nothing else below 0x20.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const PAYMENT_WORDS = /\b(paid|pay|pays|payment|deposit|refund\w*|venmo|zelle|cash app|invoice|balance)\b/i;
const PRICE_WORDS = /\$\s?\d|\b(price|total|discount|charge|cost)\b/i;

function isRealDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validValue(field: DetailField, value: string) {
  if (value.length > field.maxLength || CONTROL_CHARS.test(value)) return false;
  if (field.kind === "date") return isRealDate(value);
  if (field.kind === "enum") return field.options?.includes(value) ?? false;
  return true;
}

/**
 * Checks Claude's reply against the allowlist. Any unknown field, bad value or
 * duplicate rejects the whole proposal (null). No-op changes are dropped.
 */
export function validateDetailProposal(raw: unknown, catalog: DetailField[], note: string): DetailProposal | null {
  if (!raw || typeof raw !== "object") return null;
  const { changes, reply, summary } = raw as Record<string, unknown>;
  if (typeof summary !== "string" || typeof reply !== "string" || !Array.isArray(changes)) return null;
  if (changes.length > MAX_CHANGES) return null;

  const byId = new Map(catalog.map((field) => [field.id, field]));
  const seen = new Set<string>();
  const accepted: DetailChange[] = [];

  for (const change of changes) {
    if (!change || typeof change !== "object") return null;
    const { field_id: fieldId, new_value: newValue } = change as Record<string, unknown>;
    if (typeof fieldId !== "string" || typeof newValue !== "string") return null;
    const field = byId.get(fieldId);
    if (!field || seen.has(fieldId)) return null;
    seen.add(fieldId);

    const after = field.kind === "text" ? newValue.trim() : newValue.trim().toLowerCase();
    if (!validValue(field, after)) return null;
    if (after === field.value) continue;
    accepted.push({ after, before: field.value, fieldId, label: field.label });
  }

  const reasons = new Set<ConfirmReason>();
  const afterText = accepted.map((change) => change.after).join("\n");
  if (accepted.some((change) => change.fieldId === "status")) reasons.add("status");
  if (PAYMENT_WORDS.test(note) || PAYMENT_WORDS.test(afterText)) reasons.add("payment");
  if (PRICE_WORDS.test(note) || PRICE_WORDS.test(afterText)) reasons.add("price");

  return {
    changes: accepted,
    confirmReasons: [...reasons].sort(),
    reply: reply.trim().slice(0, 500),
    summary: summary.trim().slice(0, 300),
  };
}

export type DetailWrite = {
  after: string | null;
  before: string | null;
  column: string;
  rowId: string;
  table: DetailTable;
};

const toDb = (value: string) => (value === "" ? null : value);
const fromDb = (value: unknown) => (value === null || value === undefined ? null : String(value));

/**
 * Every column the change touches, with before/after, including the side effects
 * the normal edit screens apply (status timestamps, linked-inquiry mirror).
 */
export function buildDetailWrites(input: {
  catalog: DetailField[];
  changes: DetailChange[];
  linkedInquiry: Row | null;
  now: string;
  row: Row;
  type: EntityType;
}): DetailWrite[] {
  const byId = new Map(input.catalog.map((field) => [field.id, field]));
  const writes: DetailWrite[] = [];
  const add = (write: DetailWrite) => {
    if (write.before !== write.after) writes.push(write);
  };

  for (const change of input.changes) {
    const field = byId.get(change.fieldId);
    if (!field) continue;
    add({ after: toDb(change.after), before: toDb(change.before), column: field.column, rowId: field.rowId, table: field.table });
  }

  const status = input.changes.find((change) => change.fieldId === "status")?.after;
  const row = input.row;

  if (status && input.type === "order") {
    const patch = getStatusTransitionPatch(status as (typeof ORDER_STATUSES)[number], {
      cancelled_at: fromDb(row.cancelled_at),
      completed_at: fromDb(row.completed_at),
      confirmed_at: fromDb(row.confirmed_at),
      fulfilled_at: fromDb(row.fulfilled_at),
      quoted_at: fromDb(row.quoted_at),
    });
    for (const [column, value] of Object.entries(patch)) {
      add({ after: fromDb(value), before: fromDb(row[column]), column, rowId: row.id, table: "orders" });
    }
  }

  if (status && input.type === "inquiry") {
    // Same rules as the inquiry status form.
    add({
      after: status === "archived" ? input.now : null,
      before: fromDb(row.archived_at),
      column: "archived_at",
      rowId: row.id,
      table: "inquiries",
    });
    if (status !== "new" && !row.reviewed_at) {
      add({ after: input.now, before: null, column: "reviewed_at", rowId: row.id, table: "inquiries" });
    }
  }

  const inquiry = input.linkedInquiry;
  if (input.type === "order" && inquiry && (row.order_kind ?? "main") === "main") {
    for (const change of input.changes) {
      const target = INQUIRY_MIRROR[change.fieldId];
      if (!target) continue;
      add({ after: toDb(change.after), before: fromDb(inquiry[target]), column: target, rowId: inquiry.id, table: "inquiries" });
    }
  }

  return writes;
}

export function parseStoredWrites(value: unknown): DetailWrite[] {
  if (!Array.isArray(value)) return [];
  const tables = new Set<string>(["inquiries", "inquiry_items", "order_items", "orders"]);
  const isNullableText = (entry: unknown) => entry === null || typeof entry === "string";
  return value.filter(
    (entry): entry is DetailWrite =>
      Boolean(entry) &&
      typeof entry === "object" &&
      tables.has((entry as DetailWrite).table) &&
      typeof (entry as DetailWrite).rowId === "string" &&
      typeof (entry as DetailWrite).column === "string" &&
      isNullableText((entry as DetailWrite).before) &&
      isNullableText((entry as DetailWrite).after),
  );
}

/** Compares a live value with what a write expects ("before" to apply, "after" to undo). */
export function sameDbValue(live: unknown, expected: string | null) {
  const value = fromDb(live);
  if (value === expected) return true;
  // Timestamps come back from Postgres in a different text form than we stored.
  if (value && expected && /^\d{4}-\d{2}-\d{2}T/.test(expected)) {
    return new Date(value).getTime() === new Date(expected).getTime();
  }
  return false;
}
