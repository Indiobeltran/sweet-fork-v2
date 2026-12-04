import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { buildOrderCalendarTimestamps } from "../business-time.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { isGoogleCalendarConfigured, pushOrderToGoogleCalendar } from "./google-calendar-sync.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { calculateOrderPaymentSnapshot } from "./order-payments.ts";
// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { customerSafeSummary } from "../inquiries/wizard-readback.ts";
import type { Database, Enums, Json, Tables, TablesInsert, TablesUpdate } from "@/types/supabase.generated";

type OrderRow = Tables<"orders">;
type OrderItemRow = Tables<"order_items">;
type CustomerRow = Tables<"customers">;
type PaymentRow = Tables<"payments">;
type JsonRecord = Record<string, Json>;

export type SquareEnvironment = "production" | "sandbox";

export type SquareConfig = {
  accessToken: string | null;
  environment: SquareEnvironment;
  locationId: string | null;
  webhookNotificationUrl: string | null;
  webhookSignatureKey: string | null;
};

export type PushOrderDraftResult =
  | {
      invoiceId: string;
      invoiceNumber: string;
      invoiceUrl: string;
      message: string;
      ok: true;
      status: string;
    }
  | {
      message: string;
      ok: false;
      reason: "api_error" | "invalid_amount" | "not_configured" | "not_found";
    };

export type ProcessSquareWebhookResult = {
  eventType: string;
  flaggedForReview?: boolean;
  handled: boolean;
  message: string;
  ok: boolean;
  orderId: string | null;
  paymentInserted: boolean;
  paymentStatus: Enums<"payment_status"> | null;
  promotedToBaking: boolean;
  squareStatus: string | null;
};

export const UNMATCHED_SQUARE_INVOICES_SETTING_KEY = "square.unmatched-invoices";

export type UnmatchedSquareInvoice = {
  amountDollars: number;
  completedDollars: number;
  createdAt: string | null;
  customerEmail: string | null;
  customerName: string;
  customerPhone: string | null;
  eventDate: string | null;
  invoiceId: string;
  invoiceNumber: string;
  publicUrl: string | null;
  squareOrderId: string | null;
  status: string;
  suggestedOrderId?: string | null;
  suggestedOrderSummary?: string | null;
  title: string;
};

export type SyncSquareInvoicesResult =
  | {
      flaggedOrderIds?: string[];
      message: string;
      ok: true;
      syncedCount: number;
      unmatchedInvoices?: UnmatchedSquareInvoice[];
      updatedOrderIds: string[];
    }
  | {
      flaggedOrderIds?: string[];
      message: string;
      ok: false;
      reason: "api_error" | "not_configured";
      syncedCount: number;
      unmatchedInvoices?: UnmatchedSquareInvoice[];
      updatedOrderIds: string[];
    };

export type SquareTenderRecord = {
  amountCents: number;
  createdAt: string | null;
  id: string;
  method: Enums<"payment_method">;
  tipCents: number;
};

export type SquareOrderBundle = Pick<
  OrderRow,
  | "balance_due_amount"
  | "confirmed_at"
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
  | "status"
  | "total_amount"
  | "venue_address"
  | "venue_name"
> & {
  customers: Pick<CustomerRow, "email" | "full_name" | "id" | "phone"> | null;
  order_items: Array<
    Pick<
      OrderItemRow,
      | "cookie_count"
      | "cupcake_count"
      | "design_notes"
      | "flavor_notes"
      | "id"
      | "kit_count"
      | "line_total"
      | "macaron_count"
      | "product_label"
      | "product_type"
      | "quantity"
      | "servings"
      | "wedding_servings"
    >
  > | null;
  payments: Array<
    Pick<
      PaymentRow,
      "amount" | "id" | "payment_type" | "provider_intent_id" | "reference_code" | "status"
    > & {
      paid_at?: string | null;
      provider_name?: string | null;
    }
  > | null;
};

export interface SquarePersistenceAdapter {
  ensureOrderCalendarEntry(order: {
    customerId: string;
    customerName: string;
    eventDate: string;
    eventType: string;
    fulfillmentMethod: Enums<"fulfillment_method">;
    fulfillmentWindow: string | null;
    inquiryId: string | null;
    orderId: string;
    venueAddress: string | null;
    venueName: string | null;
  }): Promise<void>;
  findOrderForSquareInvoice(lookup: {
    invoiceId: string | null;
    invoiceNumber: string | null;
    orderReferenceId: string | null;
  }): Promise<SquareOrderBundle | null>;
  insertPayment(payment: TablesInsert<"payments">): Promise<void>;
  listCandidateOrdersForSync(): Promise<SquareOrderBundle[]>;
  loadOrderById(orderId: string): Promise<SquareOrderBundle | null>;
  saveUnmatchedInvoices?(invoices: UnmatchedSquareInvoice[], syncedAtIso: string): Promise<void>;
  touchCustomerLastOrderAt(customerId: string, isoTimestamp: string): Promise<void>;
  updateOrder(orderId: string, patch: TablesUpdate<"orders">): Promise<void>;
}

export type SquareRuntimeOptions = {
  adapter?: SquarePersistenceAdapter;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
};

const SQUARE_API_VERSION = "2025-01-23";
const BUSINESS_TIME_ZONE = "America/Denver";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isJsonRecord(value: Json | null | undefined): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function getBusinessDateKey(date: Date): string {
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

function shiftDateKeyDays(dateKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) {
    return dateKey;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays, 12));
  return shifted.toISOString().slice(0, 10);
}

function roundMoney(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function toCents(amount: number): number {
  return Math.max(0, Math.round((amount + Number.EPSILON) * 100));
}

function normalizeMatchName(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ");
}

function daysBetweenDateKeys(a: string, b: string): number | null {
  const ma = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a.trim());
  const mb = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b.trim());
  if (!ma || !mb) {
    return null;
  }
  const ta = Date.UTC(Number(ma[1]), Number(ma[2]) - 1, Number(ma[3]));
  const tb = Date.UTC(Number(mb[1]), Number(mb[2]) - 1, Number(mb[3]));
  return Math.abs(Math.round((ta - tb) / (24 * 60 * 60 * 1000)));
}

function findSoftMatchingOrderForInvoice(
  invoice: {
    completedCents: number;
    customerEmail: string | null;
    customerName: string;
    eventDate: string | null;
    requestedCents: number;
  },
  candidateOrders: SquareOrderBundle[],
): SquareOrderBundle | null {
  const invEmail = (invoice.customerEmail ?? "").trim().toLowerCase();
  const invName = normalizeMatchName(invoice.customerName);
  const invFirst = invName.split(" ")[0] ?? "";
  const invRequested = roundMoney(invoice.requestedCents / 100);
  const invCompleted = roundMoney(invoice.completedCents / 100);

  for (const order of candidateOrders) {
    const custEmail = (order.customers?.email ?? "").trim().toLowerCase();
    const custName = normalizeMatchName(order.customers?.full_name);
    const custFirst = custName.split(" ")[0] ?? "";

    const emailMatch = Boolean(invEmail && custEmail && invEmail === custEmail);
    const fullNameMatch = Boolean(invName && custName && invName === custName);
    const firstNameMatch = Boolean(
      invFirst && custFirst && invFirst.length >= 3 && invFirst === custFirst,
    );

    if (!emailMatch && !fullNameMatch && !firstNameMatch) {
      continue;
    }

    const dateDiff =
      invoice.eventDate && order.event_date
        ? daysBetweenDateKeys(invoice.eventDate, order.event_date)
        : null;
    const dateMatches = dateDiff !== null && dateDiff <= 7;

    const snapshot = calculateOrderPaymentSnapshot(order, order.payments ?? []);
    const amountMatches =
      (invRequested > 0 && Math.abs(order.total_amount - invRequested) <= 1.01) ||
      (invCompleted > 0 && Math.abs(order.total_amount - invCompleted) <= 1.01) ||
      (invCompleted > 0 && Math.abs(snapshot.totalPaid - invCompleted) <= 1.01);

    if (dateMatches || amountMatches) {
      return order;
    }
  }

  return null;
}

export function getSquareConfig(env: NodeJS.ProcessEnv = process.env): SquareConfig {
  const rawEnv = env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  const environment: SquareEnvironment = rawEnv === "sandbox" ? "sandbox" : "production";

  return {
    accessToken: readTrimmedString(env.SQUARE_ACCESS_TOKEN),
    environment,
    locationId: readTrimmedString(env.SQUARE_LOCATION_ID),
    webhookNotificationUrl: readTrimmedString(env.SQUARE_WEBHOOK_NOTIFICATION_URL),
    webhookSignatureKey: readTrimmedString(env.SQUARE_WEBHOOK_SIGNATURE_KEY),
  };
}

export function isSquareConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(getSquareConfig(env).accessToken);
}

function getSquareBaseUrl(environment: SquareEnvironment): string {
  return environment === "sandbox"
    ? "https://connect.squareupsandbox.com"
    : "https://connect.squareup.com";
}

function getSquareDashboardInvoiceUrl(invoiceId: string, environment: SquareEnvironment): string {
  return environment === "sandbox"
    ? `https://squareupsandbox.com/dashboard/invoices/${invoiceId}`
    : `https://squareup.com/dashboard/invoices/${invoiceId}`;
}

function mergeSquareOrderMetadata(
  current: Json,
  patch: {
    squareCustomerId?: string | null;
    squareInvoiceId?: string | null;
    squareInvoiceNumber?: string | null;
    squareInvoiceStatus?: string | null;
    squareInvoiceUrl?: string | null;
    squareOrderId?: string | null;
    squareSyncNeedsReview?: boolean | null;
    squareSyncReviewReason?: string | null;
  },
): Json {
  const next: JsonRecord = isJsonRecord(current) ? { ...current } : {};

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    if (typeof value === "boolean") {
      next[key] = value;
    } else if (value === null || value.trim().length === 0) {
      delete next[key];
    } else {
      next[key] = value.trim();
    }
  }

  return next;
}

function createDefaultSupabasePersistenceAdapter(): SquarePersistenceAdapter {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const adminKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !adminKey) {
    throw new Error("Supabase admin credentials are not configured.");
  }

  const supabase = createClient<Database>(url, adminKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const orderSelect =
    "id, customer_id, inquiry_id, event_date, event_type, fulfillment_method, fulfillment_window, venue_name, venue_address, delivery_address, total_amount, deposit_due_amount, balance_due_amount, payment_status, status, confirmed_at, internal_summary, metadata, customers(id, full_name, email, phone), order_items(id, product_label, product_type, quantity, servings, cupcake_count, cookie_count, macaron_count, kit_count, wedding_servings, flavor_notes, design_notes, line_total), payments(id, amount, payment_type, status, provider_name, provider_intent_id, reference_code, paid_at)";

  return {
    async ensureOrderCalendarEntry(input) {
      const { allDay, endsAtIso, startsAtIso } = buildOrderCalendarTimestamps(
        input.eventDate,
        input.fulfillmentWindow,
      );
      const locationText =
        input.fulfillmentMethod === "delivery"
          ? input.venueName ?? input.venueAddress ?? "Northern Utah delivery"
          : "Centerville studio pickup";
      const title = `${input.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup"}: ${input.customerName} · ${input.eventType}`;

      const { data: existing, error: existingError } = await supabase
        .from("calendar_entries")
        .select("id")
        .eq("order_id", input.orderId)
        .limit(1)
        .maybeSingle();

      if (existingError) {
        throw existingError;
      }

      if (existing?.id) {
        const { error: updateError } = await supabase
          .from("calendar_entries")
          .update({
            all_day: allDay,
            ends_at: endsAtIso,
            entry_type: input.fulfillmentMethod === "delivery" ? "delivery" : "pickup",
            location_text: locationText,
            starts_at: startsAtIso,
            title,
          })
          .eq("id", existing.id);
        if (updateError) {
          throw updateError;
        }
      } else {
        const { error: insertError } = await supabase.from("calendar_entries").insert({
          all_day: allDay,
          customer_id: input.customerId,
          ends_at: endsAtIso,
          entry_type: input.fulfillmentMethod === "delivery" ? "delivery" : "pickup",
          inquiry_id: input.inquiryId,
          is_private: false,
          location_text: locationText,
          notes: input.fulfillmentWindow
            ? `Window: ${input.fulfillmentWindow}`
            : "Auto-scheduled when Square deposit locked Baking.",
          order_id: input.orderId,
          starts_at: startsAtIso,
          title,
        });
        if (insertError) {
          throw insertError;
        }
      }

      if (isGoogleCalendarConfigured()) {
        await pushOrderToGoogleCalendar(input.orderId).catch(() => {
          // Non-fatal: local calendar entry is saved; manual Reconcile/Push can retry.
        });
      }
    },

    async findOrderForSquareInvoice(lookup) {
      if (lookup.orderReferenceId && /^[0-9a-f-]{36}$/i.test(lookup.orderReferenceId)) {
        const { data } = await supabase
          .from("orders")
          .select(orderSelect)
          .eq("id", lookup.orderReferenceId)
          .maybeSingle();
        if (data) {
          return data as unknown as SquareOrderBundle;
        }
      }

      const { data: candidates, error } = await supabase
        .from("orders")
        .select(orderSelect)
        .neq("status", "cancelled")
        .order("updated_at", { ascending: false })
        .limit(200);

      if (error || !candidates) {
        return null;
      }

      const bundles = candidates as unknown as SquareOrderBundle[];
      return (
        bundles.find((row) => {
          const meta = isJsonRecord(row.metadata) ? row.metadata : null;
          if (!meta) {
            return false;
          }
          const metaInvoiceId = readTrimmedString(meta.squareInvoiceId);
          const metaInvoiceNumber = readTrimmedString(meta.squareInvoiceNumber);

          return (
            (lookup.invoiceId !== null && metaInvoiceId === lookup.invoiceId) ||
            (lookup.invoiceNumber !== null && metaInvoiceNumber === lookup.invoiceNumber)
          );
        }) ?? null
      );
    },

    async insertPayment(payment) {
      const { error } = await supabase.from("payments").insert(payment);
      if (error) {
        // Ignore unique constraint violation on provider_intent_id (idempotent replay)
        if (error.code === "23505") {
          return;
        }
        throw error;
      }
    },

    async listCandidateOrdersForSync() {
      const { data, error } = await supabase
        .from("orders")
        .select(orderSelect)
        .neq("status", "cancelled")
        .order("updated_at", { ascending: false })
        .limit(1000);

      if (error || !data) {
        return [];
      }

      return data as unknown as SquareOrderBundle[];
    },

    async loadOrderById(orderId) {
      const { data, error } = await supabase
        .from("orders")
        .select(orderSelect)
        .eq("id", orderId)
        .maybeSingle();

      if (error || !data) {
        return null;
      }

      return data as unknown as SquareOrderBundle;
    },

    async saveUnmatchedInvoices(invoices, syncedAtIso) {
      await supabase.from("site_settings").upsert(
        {
          category_key: "integrations",
          description: "Recent Square invoices not yet linked to a Studio order.",
          is_public: false,
          label: "Unmatched Square Invoices",
          setting_key: UNMATCHED_SQUARE_INVOICES_SETTING_KEY,
          value_json: {
            invoices: invoices as unknown as Json,
            lastSyncedAt: syncedAtIso,
          },
        },
        { onConflict: "setting_key" },
      );
    },

    async touchCustomerLastOrderAt(customerId, isoTimestamp) {
      await supabase
        .from("customers")
        .update({ last_order_at: isoTimestamp })
        .eq("id", customerId);
    },

    async updateOrder(orderId, patch) {
      const { error } = await supabase.from("orders").update(patch).eq("id", orderId);
      if (error) {
        throw error;
      }
    },
  };
}

async function squareFetchJson(
  path: string,
  init: {
    accessToken: string;
    body?: Record<string, unknown>;
    environment: SquareEnvironment;
    fetchImpl: typeof fetch;
    method: "GET" | "POST" | "PUT";
  },
): Promise<{ data: Record<string, unknown>; ok: boolean; status: number }> {
  const response = await init.fetchImpl(`${getSquareBaseUrl(init.environment)}${path}`, {
    body: init.body ? JSON.stringify(init.body) : undefined,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${init.accessToken}`,
      "Content-Type": "application/json",
      "Square-Version": SQUARE_API_VERSION,
    },
    method: init.method,
  });

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      const json = JSON.parse(text) as unknown;
      if (isRecord(json)) {
        parsed = json;
      }
    } catch {
      parsed = {};
    }
  }

  return {
    data: parsed,
    ok: response.ok,
    status: response.status,
  };
}

function extractSquareErrorMessage(data: Record<string, unknown>, fallback: string): string {
  const errors = Array.isArray(data.errors) ? data.errors : [];
  const first = errors[0];
  if (isRecord(first)) {
    const detail = readTrimmedString(first.detail);
    if (detail) {
      return detail;
    }
  }
  return fallback;
}

async function resolveSquareLocationId(
  config: SquareConfig,
  fetchImpl: typeof fetch,
): Promise<string> {
  if (config.locationId) {
    return config.locationId;
  }

  const res = await squareFetchJson("/v2/locations", {
    accessToken: config.accessToken!,
    environment: config.environment,
    fetchImpl,
    method: "GET",
  });

  if (!res.ok) {
    throw new Error(
      extractSquareErrorMessage(res.data, "Unable to read Square location list."),
    );
  }

  const locations = Array.isArray(res.data.locations) ? res.data.locations : [];
  const active =
    locations.find((loc) => isRecord(loc) && loc.status === "ACTIVE" && typeof loc.id === "string") ??
    locations.find((loc) => isRecord(loc) && typeof loc.id === "string");

  if (!isRecord(active) || typeof active.id !== "string") {
    throw new Error("No active Square location was found on this Square account.");
  }

  return active.id;
}

function splitCustomerName(fullName: string): { familyName?: string; givenName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { givenName: "Sweet Fork Client" };
  }
  if (parts.length === 1) {
    return { givenName: parts[0] };
  }
  return {
    familyName: parts.slice(1).join(" "),
    givenName: parts[0],
  };
}

function normalizeE164Phone(phone: string | null | undefined): string | undefined {
  if (!phone) {
    return undefined;
  }
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) {
    return `+1${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }
  return undefined;
}

async function ensureSquareCustomerId(params: {
  accessToken: string;
  customer: Pick<CustomerRow, "email" | "full_name" | "id" | "phone"> | null;
  environment: SquareEnvironment;
  existingSquareCustomerId: string | null;
  fetchImpl: typeof fetch;
}): Promise<{ hasEmail: boolean; squareCustomerId: string }> {
  const email = readTrimmedString(params.customer?.email ?? null);
  const fullName = params.customer?.full_name ?? "Sweet Fork Client";
  const phone = normalizeE164Phone(params.customer?.phone);

  if (params.existingSquareCustomerId) {
    return {
      hasEmail: Boolean(email),
      squareCustomerId: params.existingSquareCustomerId,
    };
  }

  if (email) {
    const searchRes = await squareFetchJson("/v2/customers/search", {
      accessToken: params.accessToken,
      body: {
        limit: 1,
        query: {
          filter: {
            email_address: {
              exact: email,
            },
          },
        },
      },
      environment: params.environment,
      fetchImpl: params.fetchImpl,
      method: "POST",
    });

    if (searchRes.ok && Array.isArray(searchRes.data.customers)) {
      const matched = searchRes.data.customers[0];
      if (isRecord(matched) && typeof matched.id === "string") {
        return {
          hasEmail: true,
          squareCustomerId: matched.id,
        };
      }
    }
  }

  const { familyName, givenName } = splitCustomerName(fullName);
  const createRes = await squareFetchJson("/v2/customers", {
    accessToken: params.accessToken,
    body: {
      ...(email ? { email_address: email } : {}),
      ...(familyName ? { family_name: familyName } : {}),
      given_name: givenName,
      idempotency_key: randomUUID(),
      ...(phone ? { phone_number: phone } : {}),
      ...(params.customer?.id ? { reference_id: params.customer.id } : {}),
    },
    environment: params.environment,
    fetchImpl: params.fetchImpl,
    method: "POST",
  });

  if (!createRes.ok || !isRecord(createRes.data.customer) || typeof createRes.data.customer.id !== "string") {
    throw new Error(
      extractSquareErrorMessage(createRes.data, "Square customer creation failed."),
    );
  }

  return {
    hasEmail: Boolean(email),
    squareCustomerId: createRes.data.customer.id,
  };
}

function summarizeOrderItemForInvoice(
  item: NonNullable<SquareOrderBundle["order_items"]>[number],
): string {
  const details: string[] = [];
  if (item.product_type === "custom-cake" || item.product_type === "wedding-cake") {
    const servings = item.wedding_servings ?? item.servings;
    if (servings) {
      details.push(`${servings} servings`);
    }
  } else if (item.product_type === "cupcakes" && item.cupcake_count) {
    details.push(`${item.cupcake_count} cupcakes`);
  } else if (item.product_type === "sugar-cookies" && item.cookie_count) {
    details.push(`${item.cookie_count} cookies`);
  } else if (item.product_type === "macarons" && item.macaron_count) {
    details.push(`${item.macaron_count} macarons`);
  } else if (item.product_type === "diy-kit" && item.kit_count) {
    details.push(`${item.kit_count} kits`);
  }

  if (item.flavor_notes) {
    details.push(item.flavor_notes);
  }
  if (item.design_notes) {
    details.push(item.design_notes);
  }

  return details.join(" · ");
}

function buildSquareOrderLineItems(order: SquareOrderBundle): Array<Record<string, unknown>> {
  const totalCents = toCents(order.total_amount);
  const items = order.order_items ?? [];

  if (items.length === 0) {
    return [
      {
        base_price_money: {
          amount: totalCents,
          currency: "USD",
        },
        name: `Custom ${order.event_type} Order`,
        ...(customerSafeSummary(order.internal_summary)
          ? { note: customerSafeSummary(order.internal_summary) }
          : {}),
        quantity: "1",
      },
    ];
  }

  const explicitSumCents = items.reduce(
    (sum, item) => sum + (item.line_total !== null ? toCents(item.line_total) : 0),
    0,
  );

  if (explicitSumCents === totalCents && items.every((item) => item.line_total !== null)) {
    return items.map((item) => {
      const note = summarizeOrderItemForInvoice(item);
      return {
        base_price_money: {
          amount: toCents(item.line_total ?? 0),
          currency: "USD",
        },
        name: item.product_label || "Custom Bakery Item",
        ...(note ? { note } : {}),
        quantity: "1",
      };
    });
  }

  const shareFloor = Math.floor(totalCents / items.length);
  const remainder = totalCents - shareFloor * items.length;

  return items.map((item, index) => {
    const note = summarizeOrderItemForInvoice(item);
    return {
      base_price_money: {
        amount: shareFloor + (index === 0 ? remainder : 0),
        currency: "USD",
      },
      name: item.product_label || "Custom Bakery Item",
      ...(note ? { note } : {}),
      quantity: "1",
    };
  });
}

export function buildSquarePaymentRequests(params: {
  depositDueAmount: number;
  eventDate: string;
  todayKey: string;
  totalAmount: number;
}): {
  depositAmountDollars: number;
  paymentRequests: Array<Record<string, unknown>>;
} {
  const totalCents = toCents(params.totalAmount);
  const requestedDepositCents =
    params.depositDueAmount > 0 && params.depositDueAmount < params.totalAmount
      ? toCents(params.depositDueAmount)
      : params.depositDueAmount >= params.totalAmount
        ? totalCents
        : Math.round(totalCents * 0.5);

  const dayBeforeEvent = shiftDateKeyDays(params.eventDate.slice(0, 10), -1);
  const balanceDueDate =
    dayBeforeEvent >= params.todayKey
      ? dayBeforeEvent
      : params.eventDate.slice(0, 10) >= params.todayKey
        ? params.eventDate.slice(0, 10)
        : params.todayKey;
  const depositDueDate = params.todayKey <= balanceDueDate ? params.todayKey : balanceDueDate;

  if (requestedDepositCents > 0 && requestedDepositCents < totalCents) {
    return {
      depositAmountDollars: roundMoney(requestedDepositCents / 100),
      paymentRequests: [
        {
          due_date: depositDueDate,
          fixed_amount_requested_money: {
            amount: requestedDepositCents,
            currency: "USD",
          },
          request_type: "DEPOSIT",
          tipping_enabled: false,
        },
        {
          due_date: balanceDueDate,
          request_type: "BALANCE",
          tipping_enabled: true,
        },
      ],
    };
  }

  return {
    depositAmountDollars: roundMoney(totalCents / 100),
    paymentRequests: [
      {
        due_date: balanceDueDate,
        request_type: "BALANCE",
        tipping_enabled: true,
      },
    ],
  };
}

export async function pushOrderDraftToSquare(
  orderId: string,
  options: SquareRuntimeOptions = {},
): Promise<PushOrderDraftResult> {
  const config = getSquareConfig(options.env);
  if (!config.accessToken) {
    return {
      message:
        "Square API is not connected yet. Add SQUARE_ACCESS_TOKEN in environment settings or use Copy for Square.",
      ok: false,
      reason: "not_configured",
    };
  }

  const adapter = options.adapter ?? createDefaultSupabasePersistenceAdapter();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? new Date();
  const order = await adapter.loadOrderById(orderId);

  if (!order) {
    return {
      message: "Order could not be found in Studio.",
      ok: false,
      reason: "not_found",
    };
  }

  if (!Number.isFinite(order.total_amount) || order.total_amount <= 0) {
    return {
      message: "Enter an order total greater than $0 before pushing a Square draft invoice.",
      ok: false,
      reason: "invalid_amount",
    };
  }

  try {
    const locationId = await resolveSquareLocationId(config, fetchImpl);
    const currentMeta = isJsonRecord(order.metadata) ? order.metadata : {};
    const existingSquareCustomerId = readTrimmedString(currentMeta.squareCustomerId);

    const { hasEmail, squareCustomerId } = await ensureSquareCustomerId({
      accessToken: config.accessToken,
      customer: order.customers,
      environment: config.environment,
      existingSquareCustomerId,
      fetchImpl,
    });

    const squareOrderRes = await squareFetchJson("/v2/orders", {
      accessToken: config.accessToken,
      body: {
        idempotency_key: randomUUID(),
        order: {
          customer_id: squareCustomerId,
          line_items: buildSquareOrderLineItems(order),
          location_id: locationId,
          reference_id: order.id,
        },
      },
      environment: config.environment,
      fetchImpl,
      method: "POST",
    });

    if (
      !squareOrderRes.ok ||
      !isRecord(squareOrderRes.data.order) ||
      typeof squareOrderRes.data.order.id !== "string"
    ) {
      return {
        message: extractSquareErrorMessage(
          squareOrderRes.data,
          "Square order creation failed.",
        ),
        ok: false,
        reason: "api_error",
      };
    }

    const squareOrderId = squareOrderRes.data.order.id;
    const todayKey = getBusinessDateKey(now);
    const { depositAmountDollars, paymentRequests } = buildSquarePaymentRequests({
      depositDueAmount: order.deposit_due_amount,
      eventDate: order.event_date,
      todayKey,
      totalAmount: order.total_amount,
    });

    const fulfillmentSummary =
      order.fulfillment_method === "delivery"
        ? `Delivery${order.venue_name ? ` to ${order.venue_name}` : ""}${order.fulfillment_window ? ` (${order.fulfillment_window})` : ""}`
        : `Centerville Pickup${order.fulfillment_window ? ` (${order.fulfillment_window})` : ""}`;

    const invoiceRes = await squareFetchJson("/v2/invoices", {
      accessToken: config.accessToken,
      body: {
        idempotency_key: randomUUID(),
        invoice: {
          accepted_payment_methods: {
            bank_account: true,
            buy_now_pay_later: false,
            card: true,
            cash_app_pay: true,
            square_gift_card: false,
          },
          delivery_method: hasEmail ? "EMAIL" : "SHARE_MANUALLY",
          description: [
            `${order.event_type} · ${order.event_date}`,
            fulfillmentSummary,
            // Never send the wizard's Studio-only summary (budget, signals) to the customer.
            customerSafeSummary(order.internal_summary),
          ]
            .filter(Boolean)
            .join(" — "),
          location_id: locationId,
          order_id: squareOrderId,
          payment_requests: paymentRequests,
          primary_recipient: {
            customer_id: squareCustomerId,
          },
          sale_or_service_date: order.event_date.slice(0, 10),
          title: `The Sweet Fork · ${order.event_type}`,
        },
      },
      environment: config.environment,
      fetchImpl,
      method: "POST",
    });

    if (
      !invoiceRes.ok ||
      !isRecord(invoiceRes.data.invoice) ||
      typeof invoiceRes.data.invoice.id !== "string"
    ) {
      return {
        message: extractSquareErrorMessage(
          invoiceRes.data,
          "Square draft invoice creation failed.",
        ),
        ok: false,
        reason: "api_error",
      };
    }

    const invoiceObj = invoiceRes.data.invoice;
    const invoiceId = invoiceObj.id as string;
    const invoiceNumber =
      readTrimmedString(invoiceObj.invoice_number) ?? `SQ-${invoiceId.slice(0, 8).toUpperCase()}`;
    const status = readTrimmedString(invoiceObj.status) ?? "DRAFT";
    const invoiceUrl =
      readTrimmedString(invoiceObj.public_url) ??
      getSquareDashboardInvoiceUrl(invoiceId, config.environment);

    const updatedMetadata = mergeSquareOrderMetadata(order.metadata, {
      squareCustomerId,
      squareInvoiceId: invoiceId,
      squareInvoiceNumber: invoiceNumber,
      squareInvoiceStatus: status,
      squareInvoiceUrl: invoiceUrl,
      squareOrderId,
    });

    await adapter.updateOrder(order.id, {
      ...(order.deposit_due_amount <= 0 && depositAmountDollars < order.total_amount
        ? { deposit_due_amount: depositAmountDollars }
        : {}),
      metadata: updatedMetadata,
      ...(order.status === "draft" ? { quoted_at: now.toISOString(), status: "quoted" } : {}),
    });

    return {
      invoiceId,
      invoiceNumber,
      invoiceUrl,
      message: `Draft invoice #${invoiceNumber} created in Square for review.`,
      ok: true,
      status,
    };
  } catch (error) {
    const safeMessage =
      error instanceof Error && error.message
        ? error.message
        : "Square invoice request could not be completed.";
    return {
      message: safeMessage,
      ok: false,
      reason: "api_error",
    };
  }
}

export function verifySquareWebhookSignature({
  notificationUrl,
  rawBody,
  signatureHeader,
  signatureKey,
}: {
  notificationUrl: string;
  rawBody: string;
  signatureHeader: string | null | undefined;
  signatureKey: string | null | undefined;
}): boolean {
  const trimmedSig = readTrimmedString(signatureHeader);
  const trimmedKey = readTrimmedString(signatureKey);
  const trimmedUrl = readTrimmedString(notificationUrl);

  if (!trimmedSig || !trimmedKey || !trimmedUrl) {
    return false;
  }

  const expectedBase64 = createHmac("sha256", trimmedKey)
    .update(`${trimmedUrl}${rawBody}`, "utf8")
    .digest("base64");

  const expectedBuf = Buffer.from(expectedBase64, "utf8");
  const receivedBuf = Buffer.from(trimmedSig, "utf8");

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, receivedBuf);
}

function mapSquareTenderMethod(rawType: string | null): Enums<"payment_method"> {
  switch ((rawType ?? "").toUpperCase()) {
    case "CARD":
    case "WALLET":
      return "card";
    case "CASH":
      return "cash";
    case "BANK_ACCOUNT":
      return "bank-transfer";
    case "CHECK":
      return "check";
    default:
      return "invoice";
  }
}

function parseSquareTendersFromArray(rawTenders: unknown): SquareTenderRecord[] {
  if (!Array.isArray(rawTenders)) {
    return [];
  }

  const parsed: SquareTenderRecord[] = [];
  for (const item of rawTenders) {
    if (!isRecord(item)) {
      continue;
    }

    const paymentId = readTrimmedString(item.payment_id) ?? readTrimmedString(item.id);
    if (!paymentId) {
      continue;
    }

    const amountCents =
      isRecord(item.amount_money) &&
      typeof item.amount_money.amount === "number" &&
      Number.isFinite(item.amount_money.amount)
        ? Math.round(item.amount_money.amount)
        : 0;
    const tipCents =
      isRecord(item.tip_money) &&
      typeof item.tip_money.amount === "number" &&
      Number.isFinite(item.tip_money.amount)
        ? Math.round(item.tip_money.amount)
        : 0;

    if (amountCents <= 0) {
      continue;
    }

    parsed.push({
      amountCents,
      createdAt: readTrimmedString(item.created_at),
      id: paymentId,
      method: mapSquareTenderMethod(readTrimmedString(item.type)),
      tipCents: Math.max(0, tipCents),
    });
  }

  return parsed;
}

async function fetchSquareOrderTenders(params: {
  accessToken: string;
  environment: SquareEnvironment;
  fetchImpl: typeof fetch;
  squareOrderId: string;
}): Promise<SquareTenderRecord[]> {
  const res = await squareFetchJson(`/v2/orders/${encodeURIComponent(params.squareOrderId)}`, {
    accessToken: params.accessToken,
    environment: params.environment,
    fetchImpl: params.fetchImpl,
    method: "GET",
  });

  if (!res.ok || !isRecord(res.data.order)) {
    return [];
  }

  return parseSquareTendersFromArray(res.data.order.tenders);
}

export function parseEventDateFromSquareInvoice(
  saleOrServiceDate: string | null,
  invoiceNumber: string | null,
): string | null {
  if (saleOrServiceDate && /^\d{4}-\d{2}-\d{2}/.test(saleOrServiceDate)) {
    return saleOrServiceDate.slice(0, 10);
  }
  if (invoiceNumber) {
    const slashMatch = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/.exec(
      invoiceNumber,
    );
    if (slashMatch) {
      const month = slashMatch[1].padStart(2, "0");
      const day = slashMatch[2].padStart(2, "0");
      const year = slashMatch[3];
      return `${year}-${month}-${day}`;
    }
    const isoMatch = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/.exec(invoiceNumber);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }
  }
  return null;
}

function parseSquareInvoiceObject(invoice: Record<string, unknown>): {
  completedCents: number;
  createdAt: string | null;
  customerEmail: string | null;
  customerName: string;
  customerPhone: string | null;
  eventDate: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  orderReferenceId: string | null;
  paymentRequests: Array<{
    completedCents: number;
    requestType: string;
    uid: string;
  }>;
  publicUrl: string | null;
  requestedCents: number;
  squareOrderId: string | null;
  status: string;
  tenders: SquareTenderRecord[];
  title: string;
  updatedAt: string | null;
} {
  const invoiceId = readTrimmedString(invoice.id);
  const invoiceNumber = readTrimmedString(invoice.invoice_number);
  const status = (readTrimmedString(invoice.status) ?? "UNKNOWN").toUpperCase();
  const publicUrl = readTrimmedString(invoice.public_url);
  const squareOrderId = readTrimmedString(invoice.order_id);
  const createdAt = readTrimmedString(invoice.created_at);
  const updatedAt = readTrimmedString(invoice.updated_at) ?? createdAt;
  const title = readTrimmedString(invoice.title) ?? `Square Invoice ${invoiceNumber ?? ""}`.trim();
  const saleDate = readTrimmedString(invoice.sale_or_service_date);
  const eventDate = parseEventDateFromSquareInvoice(saleDate, invoiceNumber);

  const recipient = isRecord(invoice.primary_recipient) ? invoice.primary_recipient : null;
  const givenName = recipient ? readTrimmedString(recipient.given_name) : null;
  const familyName = recipient ? readTrimmedString(recipient.family_name) : null;
  const companyName = recipient ? readTrimmedString(recipient.company_name) : null;
  const customerName =
    [givenName, familyName].filter(Boolean).join(" ").trim() ||
    companyName ||
    "Square Customer";
  const customerEmail = recipient ? readTrimmedString(recipient.email_address) : null;
  const customerPhone = recipient ? readTrimmedString(recipient.phone_number) : null;

  let orderReferenceId = readTrimmedString(invoice.order_reference);

  if (!orderReferenceId && Array.isArray(invoice.custom_fields)) {
    for (const field of invoice.custom_fields) {
      if (isRecord(field) && readTrimmedString(field.label)?.toLowerCase() === "studio order") {
        orderReferenceId = readTrimmedString(field.value);
      }
    }
  }

  let completedCents = 0;
  let requestedCents = 0;
  const paymentRequests: Array<{
    completedCents: number;
    requestType: string;
    uid: string;
  }> = [];

  if (Array.isArray(invoice.payment_requests)) {
    for (const req of invoice.payment_requests) {
      if (!isRecord(req)) {
        continue;
      }
      const cents =
        isRecord(req.total_completed_amount_money) &&
        typeof req.total_completed_amount_money.amount === "number" &&
        Number.isFinite(req.total_completed_amount_money.amount) &&
        req.total_completed_amount_money.amount > 0
          ? Math.round(req.total_completed_amount_money.amount)
          : 0;
      completedCents += cents;

      const reqAmount =
        isRecord(req.computed_amount_money) &&
        typeof req.computed_amount_money.amount === "number" &&
        Number.isFinite(req.computed_amount_money.amount) &&
        req.computed_amount_money.amount > 0
          ? Math.round(req.computed_amount_money.amount)
          : isRecord(req.fixed_amount_requested_money) &&
              typeof req.fixed_amount_requested_money.amount === "number" &&
              Number.isFinite(req.fixed_amount_requested_money.amount) &&
              req.fixed_amount_requested_money.amount > 0
            ? Math.round(req.fixed_amount_requested_money.amount)
            : 0;
      requestedCents += reqAmount;

      const uid = readTrimmedString(req.uid);
      if (uid) {
        paymentRequests.push({
          completedCents: cents,
          requestType: (readTrimmedString(req.request_type) ?? "BALANCE").toUpperCase(),
          uid,
        });
      }
    }
  }

  const tenders = parseSquareTendersFromArray(invoice.tenders);

  return {
    completedCents,
    createdAt,
    customerEmail,
    customerName,
    customerPhone,
    eventDate,
    invoiceId,
    invoiceNumber,
    orderReferenceId,
    paymentRequests,
    publicUrl,
    requestedCents: Math.max(requestedCents, completedCents),
    squareOrderId,
    status,
    tenders,
    title,
    updatedAt,
  };
}

function orderHasRefundRows(
  payments: Array<Pick<PaymentRow, "amount" | "payment_type" | "status">>,
): boolean {
  return payments.some(
    (payment) =>
      payment.status !== "voided" &&
      (payment.payment_type === "refund" ||
        payment.status === "refunded" ||
        payment.amount < 0),
  );
}

async function reconcileSquareInvoiceWithOrder(params: {
  adapter: SquarePersistenceAdapter;
  invoice: ReturnType<typeof parseSquareInvoiceObject>;
  now: Date;
  order: SquareOrderBundle;
  tenders?: SquareTenderRecord[];
}): Promise<{
  flaggedForReview: boolean;
  paymentInserted: boolean;
  paymentStatus: Enums<"payment_status">;
  promotedToBaking: boolean;
  squareStatus: string;
}> {
  const { adapter, invoice, now, order } = params;
  const existingPayments = [...(order.payments ?? [])];
  const isCanceled = invoice.status === "CANCELED" || invoice.status === "CANCELLED";

  // Never auto-adjust or re-insert payments on orders with refund rows; flag for owner review instead.
  if (orderHasRefundRows(existingPayments)) {
    const currentSnapshot = calculateOrderPaymentSnapshot(order, existingPayments);
    const flaggedMetadata = mergeSquareOrderMetadata(order.metadata, {
      ...(invoice.invoiceId ? { squareInvoiceId: invoice.invoiceId } : {}),
      ...(invoice.invoiceNumber ? { squareInvoiceNumber: invoice.invoiceNumber } : {}),
      squareInvoiceStatus: invoice.status,
      ...(invoice.publicUrl ? { squareInvoiceUrl: invoice.publicUrl } : {}),
      ...(invoice.squareOrderId ? { squareOrderId: invoice.squareOrderId } : {}),
      squareSyncNeedsReview: true,
      squareSyncReviewReason:
        "Order has refund records — review Square payments manually rather than auto-syncing.",
    });

    await adapter.updateOrder(order.id, {
      metadata: flaggedMetadata,
    });

    return {
      flaggedForReview: true,
      paymentInserted: false,
      paymentStatus: currentSnapshot.paymentStatus,
      promotedToBaking: false,
      squareStatus: invoice.status,
    };
  }

  let paymentInserted = false;
  let latestPaidAtIso: string | null = null;

  const orderMeta = isJsonRecord(order.metadata) ? order.metadata : null;
  const knownSquareOrderIds = new Set(
    [readTrimmedString(orderMeta?.squareOrderId), invoice.squareOrderId].filter(
      (v): v is string => Boolean(v),
    ),
  );

  // Track which existing rows have already been adopted by a Square tender/request
  const adoptedPaymentIds = new Set<string>();
  const activeExistingPayments = () =>
    existingPayments.filter(
      (payment) =>
        payment.status !== "voided" &&
        payment.status !== "failed" &&
        payment.status !== "pending",
    );

  const hasMatchingPrincipalRow = (paramsMatch: {
    amountDollars: number;
    candidateKeys: string[];
    referenceIds?: string[];
  }): boolean => {
    const lowerKeys = new Set(paramsMatch.candidateKeys.map((k) => k.trim().toLowerCase()));
    const lowerRefs = new Set((paramsMatch.referenceIds ?? []).map((r) => r.trim().toLowerCase()));

    for (const payment of activeExistingPayments()) {
      if (payment.payment_type === "tip" || payment.payment_type === "refund") {
        continue;
      }

      const intentKey = payment.provider_intent_id?.trim().toLowerCase() ?? "";
      const refCode = payment.reference_code?.trim().toLowerCase() ?? "";

      // 1) Direct key match on provider_intent_id (sq-pay:<id>, raw <id>, sq-req:...)
      if (intentKey && lowerKeys.has(intentKey)) {
        adoptedPaymentIds.add(payment.id);
        return true;
      }

      // 2) Legacy reference_code match (past Square rows stored tender/payment id in reference_code)
      if (refCode && (lowerKeys.has(refCode) || lowerRefs.has(refCode))) {
        adoptedPaymentIds.add(payment.id);
        return true;
      }
    }

    // 3) Legacy Square ORDER id in provider_intent_id matched by principal amount
    for (const payment of activeExistingPayments()) {
      if (
        adoptedPaymentIds.has(payment.id) ||
        payment.payment_type === "tip" ||
        payment.payment_type === "refund"
      ) {
        continue;
      }

      const intentKey = payment.provider_intent_id?.trim() ?? "";
      const matchesLegacyOrderId = Boolean(intentKey && knownSquareOrderIds.has(intentKey));
      const matchesInvoiceNumber = Boolean(
        invoice.invoiceNumber &&
          payment.reference_code?.trim() === invoice.invoiceNumber.trim(),
      );

      if (
        (matchesLegacyOrderId || matchesInvoiceNumber) &&
        Math.abs(payment.amount - paramsMatch.amountDollars) <= 0.01
      ) {
        adoptedPaymentIds.add(payment.id);
        return true;
      }
    }

    return false;
  };

  const hasMatchingTipRow = (tender: SquareTenderRecord, tipDollars: number): boolean => {
    const tipKey = `sq-tip:${tender.id}`.toLowerCase();
    const tenderIdLower = tender.id.toLowerCase();
    const tenderDate = tender.createdAt ? tender.createdAt.slice(0, 10) : null;

    return activeExistingPayments().some((payment) => {
      if (payment.payment_type !== "tip") {
        return false;
      }
      const intentKey = payment.provider_intent_id?.trim().toLowerCase() ?? "";
      const refCode = payment.reference_code?.trim().toLowerCase() ?? "";
      if (intentKey === tipKey || refCode === tenderIdLower) {
        return true;
      }
      if (Math.abs(payment.amount - tipDollars) <= 0.01) {
        const payDate = payment.paid_at ? payment.paid_at.slice(0, 10) : null;
        if (!tenderDate || !payDate || tenderDate === payDate) {
          return true;
        }
      }
      return false;
    });
  };

  const resolvedTenders =
    params.tenders && params.tenders.length > 0 ? params.tenders : invoice.tenders;

  // Principal-total guard: if existing net principal paid (excluding tips, net of refunds)
  // already covers Square's completed principal total for this invoice/order, insert nothing.
  const squareCompletedPrincipalDollars =
    resolvedTenders.length > 0
      ? roundMoney(
          resolvedTenders.reduce(
            (sum, t) => sum + Math.max(0, t.amountCents - Math.max(0, t.tipCents)),
            0,
          ) / 100,
        )
      : roundMoney(invoice.completedCents / 100);

  const initialSnapshot = calculateOrderPaymentSnapshot(order, existingPayments);
  const principalAlreadyCovered =
    squareCompletedPrincipalDollars > 0 &&
    initialSnapshot.netPrincipalPaid + 0.01 >= squareCompletedPrincipalDollars;

  if (!isCanceled && resolvedTenders.length > 0) {
    // Record each individual Square tender/payment ID idempotently — never infer from a balance delta.
    // Split tender amount (which includes tip) into principal (`sq-pay:<id>`) and tip (`sq-tip:<id>`).
    // The tip branch runs independently of `principalAlreadyCovered` (deduped by key) so past tips on
    // fully paid orders are back-filled without touching principal.
    for (const tender of resolvedTenders) {
      if (tender.amountCents <= 0) {
        continue;
      }

      const tipCents = Math.max(0, tender.tipCents);
      const principalCents = Math.max(0, tender.amountCents - tipCents);
      const principalDollars = roundMoney(principalCents / 100);
      const tipDollars = roundMoney(tipCents / 100);
      const paidAtIso = tender.createdAt ?? invoice.updatedAt ?? now.toISOString();

      if (!principalAlreadyCovered && principalDollars > 0) {
        const principalIntentId = `sq-pay:${tender.id}`;
        const principalAlreadyRecorded = hasMatchingPrincipalRow({
          amountDollars: principalDollars,
          candidateKeys: [principalIntentId, tender.id],
          referenceIds: [tender.id, principalIntentId],
        });

        if (!principalAlreadyRecorded) {
          const runningSnapshot = calculateOrderPaymentSnapshot(order, existingPayments);
          if (runningSnapshot.netPrincipalPaid + 0.01 < squareCompletedPrincipalDollars) {
            const paymentType: Enums<"payment_type"> =
              runningSnapshot.totalPaid === 0 &&
              order.total_amount > 0 &&
              principalDollars + 1e-6 >= order.total_amount
                ? "full"
                : runningSnapshot.totalPaid === 0 && principalDollars < order.total_amount
                  ? "deposit"
                  : "balance";

            const newPayment: TablesInsert<"payments"> = {
              amount: principalDollars,
              currency_code: "USD",
              customer_id: order.customer_id,
              method: tender.method,
              notes: `Synced from Square payment ${tender.id}${invoice.invoiceNumber ? ` (Invoice #${invoice.invoiceNumber})` : ""}`.trim(),
              order_id: order.id,
              paid_at: paidAtIso,
              payment_type: paymentType,
              provider_intent_id: principalIntentId,
              provider_name: "square",
              reference_code: tender.id,
              status: "paid",
            };

            await adapter.insertPayment(newPayment);
            existingPayments.push({
              amount: principalDollars,
              id: principalIntentId,
              paid_at: paidAtIso,
              payment_type: paymentType,
              provider_intent_id: principalIntentId,
              provider_name: "square",
              reference_code: tender.id,
              status: "paid",
            });
            paymentInserted = true;
            latestPaidAtIso = paidAtIso;
          }
        }
      }

      if (tipDollars > 0 && !hasMatchingTipRow(tender, tipDollars)) {
        const tipIntentId = `sq-tip:${tender.id}`;
        const tipPayment: TablesInsert<"payments"> = {
          amount: tipDollars,
          currency_code: "USD",
          customer_id: order.customer_id,
          method: tender.method,
          notes: `Synced tip from Square payment ${tender.id}${invoice.invoiceNumber ? ` (Invoice #${invoice.invoiceNumber})` : ""}`.trim(),
          order_id: order.id,
          paid_at: paidAtIso,
          payment_type: "tip",
          provider_intent_id: tipIntentId,
          provider_name: "square",
          reference_code: tender.id,
          status: "paid",
        };

        await adapter.insertPayment(tipPayment);
        existingPayments.push({
          amount: tipDollars,
          id: tipIntentId,
          paid_at: paidAtIso,
          payment_type: "tip",
          provider_intent_id: tipIntentId,
          provider_name: "square",
          reference_code: tender.id,
          status: "paid",
        });
        paymentInserted = true;
        latestPaidAtIso = paidAtIso;
      }
    }
  } else if (!isCanceled && !principalAlreadyCovered && invoice.paymentRequests.length > 0) {
    // Fallback for invoice webhooks without order tenders: record only per-request UID (never a balance delta),
    // protected by both legacy adoption and the principal-total guard.
    for (const req of invoice.paymentRequests) {
      if (req.completedCents <= 0 || !req.uid) {
        continue;
      }

      const providerIntentId = `sq-req:${invoice.invoiceId ?? order.id}:${req.uid}`;
      const amountDollars = roundMoney(req.completedCents / 100);

      if (
        hasMatchingPrincipalRow({
          amountDollars,
          candidateKeys: [providerIntentId],
          referenceIds: [req.uid],
        })
      ) {
        continue;
      }

      const runningSnapshot = calculateOrderPaymentSnapshot(order, existingPayments);
      if (runningSnapshot.netPrincipalPaid + 0.01 >= squareCompletedPrincipalDollars) {
        break;
      }

      const paymentType: Enums<"payment_type"> =
        req.requestType === "DEPOSIT"
          ? "deposit"
          : runningSnapshot.totalPaid === 0 &&
              order.total_amount > 0 &&
              amountDollars + 1e-6 >= order.total_amount
            ? "full"
            : "balance";

      const paidAtIso = invoice.updatedAt ?? now.toISOString();
      const newPayment: TablesInsert<"payments"> = {
        amount: amountDollars,
        currency_code: "USD",
        customer_id: order.customer_id,
        method: "invoice",
        notes: `Synced from Square Invoice ${invoice.invoiceNumber ? `#${invoice.invoiceNumber}` : ""} (${req.requestType.toLowerCase()})`.trim(),
        order_id: order.id,
        paid_at: paidAtIso,
        payment_type: paymentType,
        provider_intent_id: providerIntentId,
        provider_name: "square",
        reference_code: invoice.invoiceNumber ?? invoice.invoiceId,
        status: "paid",
      };

      await adapter.insertPayment(newPayment);
      existingPayments.push({
        amount: amountDollars,
        id: providerIntentId,
        paid_at: paidAtIso,
        payment_type: paymentType,
        provider_intent_id: providerIntentId,
        provider_name: "square",
        reference_code: invoice.invoiceNumber ?? invoice.invoiceId,
        status: "paid",
      });
      paymentInserted = true;
      latestPaidAtIso = paidAtIso;
    }
  }

  const nextSnapshot = calculateOrderPaymentSnapshot(order, existingPayments);
  const shouldPromoteToConfirmed =
    !isCanceled &&
    (nextSnapshot.paymentStatus === "deposit-paid" || nextSnapshot.paymentStatus === "paid") &&
    (order.status === "draft" || order.status === "quoted");

  const nextOrderStatus: Enums<"order_status"> = shouldPromoteToConfirmed
    ? "confirmed"
    : order.status;

  const nextMetadata = mergeSquareOrderMetadata(order.metadata, {
    ...(invoice.invoiceId ? { squareInvoiceId: invoice.invoiceId } : {}),
    ...(invoice.invoiceNumber ? { squareInvoiceNumber: invoice.invoiceNumber } : {}),
    squareInvoiceStatus: invoice.status,
    ...(invoice.publicUrl ? { squareInvoiceUrl: invoice.publicUrl } : {}),
    ...(invoice.squareOrderId ? { squareOrderId: invoice.squareOrderId } : {}),
    squareSyncNeedsReview: false,
    squareSyncReviewReason: null,
  });

  await adapter.updateOrder(order.id, {
    balance_due_amount: nextSnapshot.balanceDue,
    ...(shouldPromoteToConfirmed
      ? { confirmed_at: order.confirmed_at ?? latestPaidAtIso ?? now.toISOString() }
      : {}),
    metadata: nextMetadata,
    payment_status: nextSnapshot.paymentStatus,
    status: nextOrderStatus,
  });

  if (shouldPromoteToConfirmed) {
    await adapter.ensureOrderCalendarEntry({
      customerId: order.customer_id,
      customerName: order.customers?.full_name ?? "Sweet Fork Client",
      eventDate: order.event_date,
      eventType: order.event_type,
      fulfillmentMethod: order.fulfillment_method,
      fulfillmentWindow: order.fulfillment_window,
      inquiryId: order.inquiry_id,
      orderId: order.id,
      venueAddress: order.venue_address ?? order.delivery_address,
      venueName: order.venue_name,
    });
  }

  if (paymentInserted) {
    await adapter.touchCustomerLastOrderAt(order.customer_id, latestPaidAtIso ?? now.toISOString());
  }

  return {
    flaggedForReview: false,
    paymentInserted,
    paymentStatus: nextSnapshot.paymentStatus,
    promotedToBaking: shouldPromoteToConfirmed,
    squareStatus: invoice.status,
  };
}

export async function processSquareWebhookPayload(
  payload: unknown,
  options: SquareRuntimeOptions = {},
): Promise<ProcessSquareWebhookResult> {
  if (!isRecord(payload)) {
    return {
      eventType: "unknown",
      handled: false,
      message: "Webhook payload must be a JSON object.",
      ok: false,
      orderId: null,
      paymentInserted: false,
      paymentStatus: null,
      promotedToBaking: false,
      squareStatus: null,
    };
  }

  const rawType = readTrimmedString(payload.type) ?? "unknown";
  const normalizedType = rawType.toLowerCase();

  const supportedEvents = new Set([
    "invoice.payment_made",
    "invoice.updated",
    "invoice.canceled",
    "invoice.published",
    "invoice.scheduled_charge_failed",
  ]);

  if (!supportedEvents.has(normalizedType)) {
    return {
      eventType: rawType,
      handled: false,
      message: `Ignored unsupported Square webhook event type: ${rawType}.`,
      ok: true,
      orderId: null,
      paymentInserted: false,
      paymentStatus: null,
      promotedToBaking: false,
      squareStatus: null,
    };
  }

  const dataRecord = isRecord(payload.data) ? payload.data : null;
  const objectRecord = dataRecord && isRecord(dataRecord.object) ? dataRecord.object : null;
  const rawInvoice =
    objectRecord && isRecord(objectRecord.invoice)
      ? objectRecord.invoice
      : isRecord(payload.invoice)
        ? payload.invoice
        : null;

  if (!rawInvoice) {
    return {
      eventType: rawType,
      handled: false,
      message: "Webhook event did not include an invoice object.",
      ok: true,
      orderId: null,
      paymentInserted: false,
      paymentStatus: null,
      promotedToBaking: false,
      squareStatus: null,
    };
  }

  const parsedInvoice = parseSquareInvoiceObject(rawInvoice);
  if (normalizedType === "invoice.canceled" && parsedInvoice.status === "UNKNOWN") {
    parsedInvoice.status = "CANCELED";
  }

  const adapter = options.adapter ?? createDefaultSupabasePersistenceAdapter();
  const now = options.now ?? new Date();
  const matchedOrder = await adapter.findOrderForSquareInvoice({
    invoiceId: parsedInvoice.invoiceId,
    invoiceNumber: parsedInvoice.invoiceNumber,
    orderReferenceId: parsedInvoice.orderReferenceId,
  });

  if (!matchedOrder) {
    return {
      eventType: rawType,
      handled: false,
      message: "No matching Studio order was found for this Square invoice.",
      ok: true,
      orderId: null,
      paymentInserted: false,
      paymentStatus: null,
      promotedToBaking: false,
      squareStatus: parsedInvoice.status,
    };
  }

  const config = getSquareConfig(options.env);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  let tenders: SquareTenderRecord[] = parsedInvoice.tenders;

  if (
    tenders.length === 0 &&
    config.accessToken &&
    parsedInvoice.squareOrderId &&
    !orderHasRefundRows(matchedOrder.payments ?? [])
  ) {
    try {
      tenders = await fetchSquareOrderTenders({
        accessToken: config.accessToken,
        environment: config.environment,
        fetchImpl,
        squareOrderId: parsedInvoice.squareOrderId,
      });
    } catch {
      tenders = [];
    }
  }

  const outcome = await reconcileSquareInvoiceWithOrder({
    adapter,
    invoice: parsedInvoice,
    now,
    order: matchedOrder,
    tenders,
  });

  return {
    eventType: rawType,
    flaggedForReview: outcome.flaggedForReview,
    handled: true,
    message: outcome.flaggedForReview
      ? "Order has refund rows — flagged for manual review instead of auto-syncing."
      : outcome.promotedToBaking
        ? "Deposit recorded and order promoted to Baking."
        : "Square invoice reconciled with Studio order.",
    ok: true,
    orderId: matchedOrder.id,
    paymentInserted: outcome.paymentInserted,
    paymentStatus: outcome.paymentStatus,
    promotedToBaking: outcome.promotedToBaking,
    squareStatus: outcome.squareStatus,
  };
}

export async function cancelSquareInvoice(
  invoiceId: string,
  options: Pick<SquareRuntimeOptions, "env" | "fetchImpl"> = {},
): Promise<{ message: string; ok: boolean }> {
  const config = getSquareConfig(options.env);
  if (!config.accessToken) {
    return { message: "Square API is not configured.", ok: false };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  try {
    const getRes = await squareFetchJson(`/v2/invoices/${encodeURIComponent(invoiceId)}`, {
      accessToken: config.accessToken,
      environment: config.environment,
      fetchImpl,
      method: "GET",
    });

    if (!getRes.ok || !isRecord(getRes.data.invoice)) {
      return {
        message: extractSquareErrorMessage(getRes.data, "Could not load Square invoice to cancel."),
        ok: false,
      };
    }

    const currentStatus = (readTrimmedString(getRes.data.invoice.status) ?? "").toUpperCase();
    if (currentStatus === "CANCELED" || currentStatus === "CANCELLED") {
      return { message: "Square invoice was already canceled.", ok: true };
    }

    const version =
      typeof getRes.data.invoice.version === "number" ? getRes.data.invoice.version : 0;

    const cancelRes = await squareFetchJson(
      `/v2/invoices/${encodeURIComponent(invoiceId)}/cancel`,
      {
        accessToken: config.accessToken,
        body: { version },
        environment: config.environment,
        fetchImpl,
        method: "POST",
      },
    );

    if (!cancelRes.ok) {
      return {
        message: extractSquareErrorMessage(
          cancelRes.data,
          "Square invoice could not be canceled automatically.",
        ),
        ok: false,
      };
    }

    return { message: "Canceled open Square invoice.", ok: true };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Square invoice cancel request failed.",
      ok: false,
    };
  }
}

export async function syncRecentSquareInvoices(
  options: SquareRuntimeOptions = {},
): Promise<SyncSquareInvoicesResult> {
  const config = getSquareConfig(options.env);
  if (!config.accessToken) {
    return {
      message:
        "Square API is not connected yet. Add SQUARE_ACCESS_TOKEN to sync live Square invoices.",
      ok: false,
      reason: "not_configured",
      syncedCount: 0,
      updatedOrderIds: [],
    };
  }

  const adapter = options.adapter ?? createDefaultSupabasePersistenceAdapter();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? new Date();

  try {
    const locationId = await resolveSquareLocationId(config, fetchImpl);
    const searchRes = await squareFetchJson("/v2/invoices/search", {
      accessToken: config.accessToken,
      body: {
        limit: 50,
        query: {
          filter: {
            location_ids: [locationId],
          },
          sort: {
            field: "INVOICE_SORT_DATE",
            order: "DESC",
          },
        },
      },
      environment: config.environment,
      fetchImpl,
      method: "POST",
    });

    if (!searchRes.ok) {
      return {
        message: extractSquareErrorMessage(
          searchRes.data,
          "Square invoice search failed.",
        ),
        ok: false,
        reason: "api_error",
        syncedCount: 0,
        updatedOrderIds: [],
      };
    }

    const invoices = Array.isArray(searchRes.data.invoices) ? searchRes.data.invoices : [];
    const candidateOrders = await adapter.listCandidateOrdersForSync();
    const updatedOrderIds: string[] = [];
    const flaggedOrderIds: string[] = [];
    const unmatchedInvoices: UnmatchedSquareInvoice[] = [];

    for (const rawInv of invoices) {
      if (!isRecord(rawInv)) {
        continue;
      }

      const parsed = parseSquareInvoiceObject(rawInv);
      const matched = candidateOrders.find((order) => {
        const meta = isJsonRecord(order.metadata) ? order.metadata : null;
        if (!meta) {
          return parsed.orderReferenceId === order.id;
        }
        const metaId = readTrimmedString(meta.squareInvoiceId);
        const metaNum = readTrimmedString(meta.squareInvoiceNumber);
        const metaSqOrder = readTrimmedString(meta.squareOrderId);
        return (
          (parsed.invoiceId !== null && metaId === parsed.invoiceId) ||
          (parsed.invoiceNumber !== null && metaNum === parsed.invoiceNumber) ||
          (parsed.squareOrderId !== null && metaSqOrder === parsed.squareOrderId) ||
          parsed.orderReferenceId === order.id
        );
      });

      if (!matched) {
        const isCanceledOrDraft =
          parsed.status === "CANCELED" ||
          parsed.status === "CANCELLED" ||
          parsed.status === "DRAFT";
        if (!isCanceledOrDraft && parsed.invoiceId) {
          const isUnpaidOrPartial =
            parsed.status === "UNPAID" ||
            parsed.status === "PARTIALLY_PAID" ||
            parsed.status === "SCHEDULED" ||
            parsed.status === "PAYMENT_PENDING" ||
            parsed.completedCents < parsed.requestedCents;

          const todayKey = getBusinessDateKey(now);
          const recentCreatedCutoff = shiftDateKeyDays(todayKey, -45);
          const recentEventCutoff = shiftDateKeyDays(todayKey, -30);
          const createdDateKey = parsed.createdAt ? parsed.createdAt.slice(0, 10) : null;
          const isRecent =
            (createdDateKey !== null && createdDateKey >= recentCreatedCutoff) ||
            (parsed.eventDate !== null && parsed.eventDate >= recentEventCutoff);

          // Check if an existing Studio order already matches this customer + date/amount
          const softMatch = findSoftMatchingOrderForInvoice(parsed, candidateOrders);
          const softMatchIsPaid = softMatch
            ? softMatch.payment_status === "paid" ||
              calculateOrderPaymentSnapshot(softMatch, softMatch.payments ?? []).balanceDue <= 0.01
            : false;

          // Exclude old paid invoices and known already-paid Studio orders from "Needs an order"
          if (!softMatchIsPaid && (isUnpaidOrPartial || isRecent)) {
            unmatchedInvoices.push({
              amountDollars: roundMoney(parsed.requestedCents / 100),
              completedDollars: roundMoney(parsed.completedCents / 100),
              createdAt: parsed.createdAt,
              customerEmail: parsed.customerEmail,
              customerName: parsed.customerName,
              customerPhone: parsed.customerPhone,
              eventDate: parsed.eventDate,
              invoiceId: parsed.invoiceId,
              invoiceNumber: parsed.invoiceNumber ?? parsed.invoiceId.slice(0, 8),
              publicUrl:
                parsed.publicUrl ??
                getSquareDashboardInvoiceUrl(parsed.invoiceId, config.environment),
              squareOrderId: parsed.squareOrderId,
              status: parsed.status,
              suggestedOrderId: softMatch?.id ?? null,
              suggestedOrderSummary: softMatch
                ? `${softMatch.customers?.full_name ?? "Client"} · ${softMatch.event_date} · $${Math.round(softMatch.total_amount)}`
                : null,
              title: parsed.title,
            });
          }
        }
        continue;
      }

      let tenders: SquareTenderRecord[] = parsed.tenders;
      if (
        tenders.length === 0 &&
        parsed.squareOrderId &&
        !orderHasRefundRows(matched.payments ?? [])
      ) {
        try {
          tenders = await fetchSquareOrderTenders({
            accessToken: config.accessToken,
            environment: config.environment,
            fetchImpl,
            squareOrderId: parsed.squareOrderId,
          });
        } catch {
          tenders = [];
        }
      }

      const outcome = await reconcileSquareInvoiceWithOrder({
        adapter,
        invoice: parsed,
        now,
        order: matched,
        tenders,
      });
      if (outcome.flaggedForReview) {
        flaggedOrderIds.push(matched.id);
      } else {
        updatedOrderIds.push(matched.id);
      }
    }

    if (adapter.saveUnmatchedInvoices) {
      await adapter.saveUnmatchedInvoices(unmatchedInvoices, now.toISOString());
    }

    const summaryParts: string[] = [];
    if (updatedOrderIds.length > 0) {
      summaryParts.push(
        `Synced ${updatedOrderIds.length} Square invoice${updatedOrderIds.length === 1 ? "" : "s"}.`,
      );
    }
    if (unmatchedInvoices.length > 0) {
      summaryParts.push(
        `${unmatchedInvoices.length} unmatched Square invoice${unmatchedInvoices.length === 1 ? "" : "s"} need${unmatchedInvoices.length === 1 ? "s" : ""} an order.`,
      );
    }
    if (flaggedOrderIds.length > 0) {
      summaryParts.push(
        `${flaggedOrderIds.length} refunded order${flaggedOrderIds.length === 1 ? "" : "s"} flagged for manual review.`,
      );
    }

    return {
      flaggedOrderIds,
      message:
        summaryParts.length > 0
          ? summaryParts.join(" ")
          : "Square sync complete — all Studio orders are up to date.",
      ok: true,
      syncedCount: invoices.length,
      unmatchedInvoices,
      updatedOrderIds,
    };
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Unable to sync Square invoices right now.",
      ok: false,
      reason: "api_error",
      syncedCount: 0,
      updatedOrderIds: [],
    };
  }
}
