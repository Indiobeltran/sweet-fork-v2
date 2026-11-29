import { createSign } from "node:crypto";
import { accessSync, constants as fsConstants, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { BUSINESS_TIME_ZONE, addBusinessDateDays, buildOrderCalendarTimestamps, getBusinessDateKey } from "../business-time.ts";
import type { Enums, Json, TablesInsert } from "@/types/supabase.generated";

const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";
const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";
const GCAL_MARKER_REGEX = /\[gcal:([^\s[\]]+)\]/i;
const GCAL_FUZZY_MARKER_REGEX = /\[gcal-match:([^\s[\]|]+)(?:\|([^\]]*))?\]/i;

export const CALENDAR_RECONCILIATION_SETTING_KEY = "calendar.gcal-reconciliation";

export type SkylightOrderItemInput = {
  productType: string;
  productLabel?: string | null;
  quantity?: number | null;
  sizeLabel?: string | null;
  tiers?: number | null;
  servings?: number | null;
  weddingServings?: number | null;
  cupcakeCount?: number | null;
  cookieCount?: number | null;
  macaronCount?: number | null;
  kitCount?: number | null;
  flavorNotes?: string | null;
  designNotes?: string | null;
};

export type SkylightOrderInput = {
  id: string;
  referenceCode?: string | null;
  customerName: string;
  eventDate: string;
  eventType?: string | null;
  fulfillmentMethod: "pickup" | "delivery";
  fulfillmentWindow?: string | null;
  paymentStatus: "unpaid" | "deposit-paid" | "paid" | "refunded";
  venueName?: string | null;
  venueAddress?: string | null;
  deliveryAddress?: string | null;
  productionNotes?: string | null;
  items?: SkylightOrderItemInput[];
};

export type GoogleCalendarEventPayload = {
  summary: string;
  description: string;
  location?: string;
  start: { date: string } | { dateTime: string; timeZone: string };
  end: { date: string } | { dateTime: string; timeZone: string };
  extendedProperties: {
    private: {
      sweetForkOrderId: string;
      sweetForkRef: string;
    };
  };
};

export type GoogleCalendarApiEvent = {
  id: string;
  summary?: string | null;
  description?: string | null;
  location?: string | null;
  status?: string | null;
  htmlLink?: string | null;
  start?: {
    date?: string | null;
    dateTime?: string | null;
    timeZone?: string | null;
  } | null;
  end?: {
    date?: string | null;
    dateTime?: string | null;
    timeZone?: string | null;
  } | null;
  extendedProperties?: {
    private?: Record<string, string | undefined> | null;
  } | null;
};

export type ReconcileOrderCandidate = {
  id: string;
  referenceCode?: string | null;
  customerName: string;
  eventDate: string;
  eventType?: string | null;
  fulfillmentMethod?: "pickup" | "delivery" | null;
  venueName?: string | null;
  venueAddress?: string | null;
  deliveryAddress?: string | null;
  gcalEventId?: string | null;
  calendarNotes?: string | null;
  items?: Array<{
    productType?: string | null;
    productLabel?: string | null;
    sizeLabel?: string | null;
    flavorNotes?: string | null;
    designNotes?: string | null;
  }>;
};

export type OrderCalendarSyncStatus = "synced" | "fuzzy_match" | "not_synced";

export type ReconciledOrderMatch = {
  orderId: string;
  status: OrderCalendarSyncStatus;
  matchedEventId: string | null;
  matchedTitle: string | null;
  matchedDateKey: string | null;
  confidence: number;
  matchedTokens: string[];
};

export type CalendarOnlyEvent = {
  eventId: string;
  title: string;
  dateKey: string;
  timeLabel: string | null;
  location: string | null;
  status: "calendar_only";
};

export type CalendarReconciliationResult = {
  orders: ReconciledOrderMatch[];
  calendarOnly: CalendarOnlyEvent[];
};

export type PushOrderToGoogleCalendarResult =
  | {
      ok: true;
      eventId: string;
      summary: string;
      calendarEntryId: string | null;
      updatedExisting: boolean;
      message: string;
    }
  | {
      ok: false;
      reason: "not_configured" | "invalid_order" | "not_found" | "api_error" | "db_error";
      message: string;
    };

type ServiceAccountCredentials = {
  calendarId: string;
  clientEmail: string;
  privateKey: string;
};

function assertServerRuntime() {
  if (typeof window !== "undefined") {
    throw new Error("Google Calendar sync helpers may only run on the server.");
  }
}

function toBase64Url(input: Buffer | string): string {
  const buffer = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function sanitizeCalendarSyncError(error: unknown): string {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unexpected Google Calendar sync error.";

  let sanitized = rawMessage
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, "[redacted-key]")
    .replace(/"(?:private[_-]?key|access[_-]?token|assertion)"\s*:\s*"[^"]*"/gi, '"credential":"[redacted]"')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");

  if (process.env.HOME) {
    sanitized = sanitized.split(process.env.HOME).join("$HOME");
  }

  return sanitized.slice(0, 320);
}

export function isGoogleCalendarConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  assertServerRuntime();

  const calendarId = env.GOOGLE_CALENDAR_ID?.trim();
  if (!calendarId) {
    return false;
  }

  const clientEmail = env.GOOGLE_CALENDAR_CLIENT_EMAIL?.trim();
  const privateKey = env.GOOGLE_CALENDAR_PRIVATE_KEY?.trim();
  if (clientEmail && privateKey) {
    return true;
  }

  const credentialsPath = env.GOOGLE_CALENDAR_CREDENTIALS_PATH?.trim();
  if (!credentialsPath) {
    return false;
  }

  try {
    if (!existsSync(credentialsPath)) {
      return false;
    }
    accessSync(credentialsPath, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveServiceAccountCredentials(
  env: NodeJS.ProcessEnv = process.env,
): Promise<ServiceAccountCredentials | null> {
  assertServerRuntime();

  const calendarId = env.GOOGLE_CALENDAR_ID?.trim();
  if (!calendarId) {
    return null;
  }

  const inlineEmail = env.GOOGLE_CALENDAR_CLIENT_EMAIL?.trim();
  const inlineKey = env.GOOGLE_CALENDAR_PRIVATE_KEY?.trim();
  if (inlineEmail && inlineKey) {
    return {
      calendarId,
      clientEmail: inlineEmail,
      privateKey: inlineKey.replace(/\\n/g, "\n"),
    };
  }

  const credentialsPath = env.GOOGLE_CALENDAR_CREDENTIALS_PATH?.trim();
  if (!credentialsPath) {
    return null;
  }

  const rawJson = await readFile(credentialsPath, "utf8");
  const parsed = JSON.parse(rawJson) as {
    client_email?: unknown;
    private_key?: unknown;
  };

  if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
    throw new Error("Service account JSON is missing client_email or private_key.");
  }

  return {
    calendarId,
    clientEmail: parsed.client_email.trim(),
    privateKey: parsed.private_key.replace(/\\n/g, "\n"),
  };
}

export function signGoogleServiceAccountJwt(params: {
  clientEmail: string;
  privateKey: string;
  scope?: string;
  nowSeconds?: number;
}): string {
  assertServerRuntime();

  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      iss: params.clientEmail,
      scope: params.scope ?? GOOGLE_CALENDAR_SCOPE,
      aud: GOOGLE_TOKEN_ENDPOINT,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );

  const signingInput = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();

  const normalizedKey = params.privateKey.replace(/\\n/g, "\n");
  const signature = signer.sign(normalizedKey);

  return `${signingInput}.${toBase64Url(signature)}`;
}

async function fetchGoogleAccessToken(
  credentials: ServiceAccountCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const assertion = signGoogleServiceAccountJwt({
    clientEmail: credentials.clientEmail,
    privateKey: credentials.privateKey,
  });

  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new Error(`Google OAuth token exchange failed with HTTP ${response.status}.`);
  }

  const data = (await response.json()) as { access_token?: unknown };
  if (typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("Google OAuth token response did not contain an access_token.");
  }

  return data.access_token;
}

export function extractGcalEventIdFromNotes(notes: string | null | undefined): string | null {
  if (!notes) {
    return null;
  }

  const match = GCAL_MARKER_REGEX.exec(notes);
  return match?.[1]?.trim() || null;
}

export function extractFuzzyGcalMatchFromNotes(
  notes: string | null | undefined,
): { eventId: string; title: string | null } | null {
  if (!notes) {
    return null;
  }

  const match = GCAL_FUZZY_MARKER_REGEX.exec(notes);
  if (!match?.[1]) {
    return null;
  }

  return {
    eventId: match[1].trim(),
    title: match[2]?.trim() || null,
  };
}

export function upsertGcalMarkerInNotes(
  existingNotes: string | null | undefined,
  eventId: string,
): string {
  const cleaned = (existingNotes ?? "")
    .replace(/\[gcal:[^\s[\]]+\]/gi, "")
    .replace(/\[gcal-match:[^\]]+\]/gi, "")
    .trim();

  return cleaned ? `${cleaned}\n[gcal:${eventId}]` : `[gcal:${eventId}]`;
}

function parseClockTimeFromWindow(
  windowText: string | null | undefined,
): { display: string; hours: number; minutes: number } | null {
  if (!windowText) {
    return null;
  }

  const match = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/i.exec(windowText);
  if (!match) {
    return null;
  }

  const rawHour = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3].toUpperCase();
  const hours24 =
    meridiem === "PM"
      ? rawHour === 12
        ? 12
        : rawHour + 12
      : rawHour === 12
        ? 0
        : rawHour;

  const displayMinutes = String(minutes).padStart(2, "0");
  const display = `${rawHour}:${displayMinutes} ${meridiem}`;

  return {
    display,
    hours: hours24,
    minutes,
  };
}

function formatLocalDateTimeString(dateKey: string, hours: number, minutes: number): string {
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  return `${dateKey}T${hh}:${mm}:00`;
}

function formatPaymentStatusBanner(status: SkylightOrderInput["paymentStatus"]): string {
  switch (status) {
    case "paid":
      return "PAID IN FULL";
    case "deposit-paid":
      return "50% DEPOSIT PAID";
    case "refunded":
      return "REFUNDED";
    default:
      return "AWAITING DEPOSIT";
  }
}

function formatProductTypeHeadline(productType: string): string {
  switch (productType) {
    case "custom-cake":
      return "Cake";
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

function formatConciseItemBadge(items: SkylightOrderItemInput[] | undefined): string | null {
  if (!items || items.length === 0) {
    return null;
  }

  const primary = items[0];
  const baseNoun = formatProductTypeHeadline(primary.productType);
  let badge = "";

  if (primary.sizeLabel?.trim()) {
    const cleanSize = primary.sizeLabel.trim();
    badge = /cake|tier|cookie|cupcake|macaron|kit/i.test(cleanSize)
      ? cleanSize
      : `${cleanSize} ${baseNoun}`;
  } else if (primary.tiers && primary.tiers >= 2) {
    badge = `${primary.tiers}-Tier ${baseNoun}`;
  } else if (primary.cupcakeCount) {
    badge = `${primary.cupcakeCount} Cupcakes`;
  } else if (primary.cookieCount) {
    badge = `${primary.cookieCount} Sugar Cookies`;
  } else if (primary.macaronCount) {
    badge = `${primary.macaronCount} Macarons`;
  } else if (primary.kitCount) {
    badge = `${primary.kitCount} DIY Kit${primary.kitCount === 1 ? "" : "s"}`;
  } else if (primary.productLabel?.trim()) {
    badge = primary.productLabel.trim();
  } else {
    badge = baseNoun;
  }

  if (items.length > 1) {
    return `${badge} +${items.length - 1}`;
  }

  return badge;
}

function formatItemDetailLine(item: SkylightOrderItemInput): string {
  const parts: string[] = [];
  const label = item.productLabel?.trim() || formatProductTypeHeadline(item.productType);
  parts.push(label);

  if (item.sizeLabel?.trim()) {
    parts.push(item.sizeLabel.trim());
  } else if (item.tiers) {
    parts.push(`${item.tiers} tier${item.tiers === 1 ? "" : "s"}`);
  }

  if (item.weddingServings ?? item.servings) {
    parts.push(`${item.weddingServings ?? item.servings} servings`);
  } else if (item.cupcakeCount) {
    parts.push(`${item.cupcakeCount} cupcakes`);
  } else if (item.cookieCount) {
    parts.push(`${item.cookieCount} cookies`);
  } else if (item.macaronCount) {
    parts.push(`${item.macaronCount} macarons`);
  } else if (item.kitCount) {
    parts.push(`${item.kitCount} kits`);
  } else if (item.quantity && item.quantity > 1) {
    parts.push(`qty ${item.quantity}`);
  }

  const detailSegments: string[] = [parts.join(" · ")];
  if (item.flavorNotes?.trim()) {
    detailSegments.push(`Flavor: ${item.flavorNotes.trim()}`);
  }
  if (item.designNotes?.trim()) {
    detailSegments.push(`Design: ${item.designNotes.trim()}`);
  }

  return `- ${detailSegments.join(" | ")}`;
}

export function formatSkylightOrderEvent(order: SkylightOrderInput): GoogleCalendarEventPayload {
  const fulfillmentLabel = order.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup";
  const parsedClock = parseClockTimeFromWindow(order.fulfillmentWindow);
  const itemBadge = formatConciseItemBadge(order.items);
  const prefix = parsedClock ? `${fulfillmentLabel} ${parsedClock.display}` : fulfillmentLabel;
  const summary = itemBadge
    ? `${prefix}: ${order.customerName.trim()} · ${itemBadge}`
    : `${prefix}: ${order.customerName.trim()}`;

  const refCode =
    order.referenceCode?.trim() || `ORD-${order.id.slice(0, 8).toUpperCase()}`;
  const paymentBanner = formatPaymentStatusBanner(order.paymentStatus);
  const venueParts = [
    order.venueName?.trim(),
    order.venueAddress?.trim() || order.deliveryAddress?.trim(),
  ].filter((part): part is string => Boolean(part));
  const locationString = venueParts.join(", ");

  const descriptionLines: string[] = [
    `Payment: ${paymentBanner}`,
    `Studio Ref: ${refCode}`,
    `Fulfillment: ${fulfillmentLabel}${order.fulfillmentWindow?.trim() ? ` (${order.fulfillmentWindow.trim()})` : ""}`,
  ];

  if (order.eventType?.trim()) {
    descriptionLines.push(`Occasion: ${order.eventType.trim()}`);
  }

  if (locationString) {
    descriptionLines.push(`Venue / Address: ${locationString}`);
  }

  if (order.items && order.items.length > 0) {
    descriptionLines.push("", "Items & Flavors:", ...order.items.map(formatItemDetailLine));
  }

  if (order.productionNotes?.trim()) {
    descriptionLines.push("", `Kitchen Notes: ${order.productionNotes.trim()}`);
  }

  let start: GoogleCalendarEventPayload["start"];
  let end: GoogleCalendarEventPayload["end"];

  if (parsedClock) {
    const endMinutesTotal = parsedClock.hours * 60 + parsedClock.minutes + 60;
    const endDateKey =
      endMinutesTotal >= 24 * 60
        ? addBusinessDateDays(order.eventDate, 1)
        : order.eventDate;
    const endHours = Math.floor((endMinutesTotal % (24 * 60)) / 60);
    const endMinutes = endMinutesTotal % 60;

    start = {
      dateTime: formatLocalDateTimeString(order.eventDate, parsedClock.hours, parsedClock.minutes),
      timeZone: BUSINESS_TIME_ZONE,
    };
    end = {
      dateTime: formatLocalDateTimeString(endDateKey, endHours, endMinutes),
      timeZone: BUSINESS_TIME_ZONE,
    };
  } else {
    start = { date: order.eventDate };
    end = { date: addBusinessDateDays(order.eventDate, 1) };
  }

  return {
    summary,
    description: descriptionLines.join("\n"),
    ...(locationString ? { location: locationString } : {}),
    start,
    end,
    extendedProperties: {
      private: {
        sweetForkOrderId: order.id,
        sweetForkRef: refCode,
      },
    },
  };
}

const TOKEN_SYNONYMS: Record<string, string> = {
  bday: "birthday",
  "b-day": "birthday",
  bd: "birthday",
  wed: "wedding",
  bridal: "wedding",
  cupcake: "cupcakes",
  cookie: "cookies",
  macaron: "macarons",
  macs: "macarons",
  cakes: "cake",
  kit: "diy",
  kits: "diy",
  choc: "chocolate",
  van: "vanilla",
  straw: "strawberry",
  rasp: "raspberry",
};

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "pickup",
  "pick",
  "up",
  "delivery",
  "deliver",
  "order",
  "sweet",
  "fork",
  "custom",
  "am",
  "pm",
  "at",
  "in",
  "on",
  "to",
  "of",
]);

function normalizeTokens(text: string | null | undefined): string[] {
  if (!text) {
    return [];
  }

  const cleaned = text
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .replace(/[^a-z0-9\s-]/g, " ");

  const rawParts = cleaned.split(/[\s-]+/).filter(Boolean);
  const result: string[] = [];

  for (const part of rawParts) {
    if (/^\d+(?:st|nd|rd|th)?$/.test(part) || /^\d{1,2}(?:am|pm)$/.test(part)) {
      continue;
    }

    const mapped = TOKEN_SYNONYMS[part] ?? part;
    if (mapped.length < 2 || STOP_WORDS.has(mapped)) {
      continue;
    }

    if (!result.includes(mapped)) {
      result.push(mapped);
    }
  }

  return result;
}

function getEventDateKey(event: GoogleCalendarApiEvent): string | null {
  if (event.start?.date && /^\d{4}-\d{2}-\d{2}$/.test(event.start.date)) {
    return event.start.date;
  }

  if (event.start?.dateTime) {
    const parsed = new Date(event.start.dateTime);
    if (!Number.isNaN(parsed.getTime())) {
      return getBusinessDateKey(parsed);
    }
  }

  return null;
}

function getEventTimeLabel(event: GoogleCalendarApiEvent): string | null {
  if (!event.start?.dateTime) {
    return null;
  }

  const parsed = new Date(event.start.dateTime);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: BUSINESS_TIME_ZONE,
  }).format(parsed);
}

function calendarDaysApart(dateKeyA: string, dateKeyB: string): number | null {
  const matchA = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKeyA);
  const matchB = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKeyB);
  if (!matchA || !matchB) {
    return null;
  }

  const utcA = Date.UTC(Number(matchA[1]), Number(matchA[2]) - 1, Number(matchA[3]));
  const utcB = Date.UTC(Number(matchB[1]), Number(matchB[2]) - 1, Number(matchB[3]));

  return Math.abs(Math.round((utcA - utcB) / (1000 * 60 * 60 * 24)));
}

function buildOrderDomainTokens(order: ReconcileOrderCandidate): {
  firstName: string | null;
  lastName: string | null;
  nameTokens: string[];
  contextTokens: string[];
} {
  const nameTokens = normalizeTokens(order.customerName);
  const firstName = nameTokens[0] ?? null;
  const lastName = nameTokens.length > 1 ? nameTokens[nameTokens.length - 1] : null;

  const itemParts = (order.items ?? []).flatMap((item) => [
    item.productType?.replace(/-/g, " "),
    item.productLabel,
    item.sizeLabel,
    item.flavorNotes,
    item.designNotes,
  ]);

  const contextTokens = normalizeTokens(
    [
      order.eventType,
      order.venueName,
      order.venueAddress,
      order.deliveryAddress,
      ...itemParts,
    ]
      .filter(Boolean)
      .join(" "),
  );

  return {
    firstName,
    lastName,
    nameTokens,
    contextTokens,
  };
}

export function reconcileDynamicCalendarTitles(
  orders: ReconcileOrderCandidate[],
  gcalEvents: GoogleCalendarApiEvent[],
): CalendarReconciliationResult {
  const activeEvents = gcalEvents.filter((event) => event.status !== "cancelled" && Boolean(event.id));
  const eventById = new Map(activeEvents.map((event) => [event.id, event]));
  const claimedEventIds = new Set<string>();
  const resultsByOrderId = new Map<string, ReconciledOrderMatch>();

  // Pass 1: exact [gcal:<eventId>] or extendedProperties / reference links
  for (const order of orders) {
    const explicitEventId =
      order.gcalEventId?.trim() || extractGcalEventIdFromNotes(order.calendarNotes);

    if (explicitEventId) {
      const matched = eventById.get(explicitEventId) ?? null;
      if (matched) {
        claimedEventIds.add(matched.id);
      }

      resultsByOrderId.set(order.id, {
        orderId: order.id,
        status: "synced",
        matchedEventId: explicitEventId,
        matchedTitle: matched?.summary?.trim() ?? null,
        matchedDateKey: matched ? getEventDateKey(matched) : order.eventDate,
        confidence: 1,
        matchedTokens: ["gcal-id"],
      });
      continue;
    }

    const refCode = order.referenceCode?.trim().toUpperCase();
    const byMetadata = activeEvents.find((event) => {
      if (claimedEventIds.has(event.id)) {
        return false;
      }
      if (event.extendedProperties?.private?.sweetForkOrderId === order.id) {
        return true;
      }
      if (refCode && event.description?.toUpperCase().includes(refCode)) {
        return true;
      }
      return false;
    });

    if (byMetadata) {
      claimedEventIds.add(byMetadata.id);
      resultsByOrderId.set(order.id, {
        orderId: order.id,
        status: "synced",
        matchedEventId: byMetadata.id,
        matchedTitle: byMetadata.summary?.trim() ?? null,
        matchedDateKey: getEventDateKey(byMetadata),
        confidence: 1,
        matchedTokens: ["studio-ref"],
      });
    }
  }

  // Pass 2: score fuzzy handwritten title candidates within ±1 day
  type CandidatePair = {
    orderId: string;
    event: GoogleCalendarApiEvent;
    eventDateKey: string;
    confidence: number;
    matchedTokens: string[];
  };

  const candidates: CandidatePair[] = [];

  for (const order of orders) {
    if (resultsByOrderId.has(order.id)) {
      continue;
    }

    const { firstName, lastName, nameTokens, contextTokens } = buildOrderDomainTokens(order);

    for (const event of activeEvents) {
      if (claimedEventIds.has(event.id)) {
        continue;
      }

      const eventDateKey = getEventDateKey(event);
      if (!eventDateKey) {
        continue;
      }

      const dayDiff = calendarDaysApart(order.eventDate, eventDateKey);
      if (dayDiff === null || dayDiff > 1) {
        continue;
      }

      const eventTokens = normalizeTokens(
        [event.summary, event.location, event.description].filter(Boolean).join(" "),
      );
      if (eventTokens.length === 0) {
        continue;
      }

      const eventTokenSet = new Set(eventTokens);
      const matchedNameTokens = nameTokens.filter((token) => eventTokenSet.has(token));
      const matchedContextTokens = contextTokens.filter((token) => eventTokenSet.has(token));

      const hasFirstName = Boolean(firstName && eventTokenSet.has(firstName));
      const hasLastName = Boolean(lastName && eventTokenSet.has(lastName));

      let score = 0;
      if (hasFirstName) {
        score += 0.52;
      }
      if (hasLastName) {
        score += 0.28;
      }
      if (!hasFirstName && !hasLastName && matchedNameTokens.length > 0) {
        score += 0.35;
      }

      score += Math.min(0.32, matchedContextTokens.length * 0.14);

      if (dayDiff === 0) {
        score += 0.08;
      } else {
        score -= 0.04;
      }

      // Require either a client name token match OR at least 2 specific domain/venue tokens on the window
      const isPlausible =
        matchedNameTokens.length > 0 || matchedContextTokens.length >= 2;
      const confidence = Math.min(0.98, Math.round(score * 100) / 100);

      if (isPlausible && confidence >= 0.55) {
        candidates.push({
          orderId: order.id,
          event,
          eventDateKey,
          confidence,
          matchedTokens: Array.from(new Set([...matchedNameTokens, ...matchedContextTokens])),
        });
      }
    }
  }

  candidates.sort((left, right) => right.confidence - left.confidence);

  for (const candidate of candidates) {
    if (resultsByOrderId.has(candidate.orderId) || claimedEventIds.has(candidate.event.id)) {
      continue;
    }

    claimedEventIds.add(candidate.event.id);
    resultsByOrderId.set(candidate.orderId, {
      orderId: candidate.orderId,
      status: "fuzzy_match",
      matchedEventId: candidate.event.id,
      matchedTitle: candidate.event.summary?.trim() || "Untitled Calendar Event",
      matchedDateKey: candidate.eventDateKey,
      confidence: candidate.confidence,
      matchedTokens: candidate.matchedTokens,
    });
  }

  const reconciledOrders: ReconciledOrderMatch[] = orders.map((order) => {
    const existing = resultsByOrderId.get(order.id);
    if (existing) {
      return existing;
    }

    return {
      orderId: order.id,
      status: "not_synced",
      matchedEventId: null,
      matchedTitle: null,
      matchedDateKey: null,
      confidence: 0,
      matchedTokens: [],
    };
  });

  const calendarOnly: CalendarOnlyEvent[] = [];
  for (const event of activeEvents) {
    if (claimedEventIds.has(event.id)) {
      continue;
    }

    const dateKey = getEventDateKey(event);
    if (!dateKey) {
      continue;
    }

    calendarOnly.push({
      eventId: event.id,
      title: event.summary?.trim() || "Untitled event",
      dateKey,
      timeLabel: getEventTimeLabel(event),
      location: event.location?.trim() || null,
      status: "calendar_only",
    });
  }

  return {
    orders: reconciledOrders,
    calendarOnly,
  };
}

type DbQueryResult = {
  data?: unknown;
  error?: unknown;
};

type DbQueryBuilder = PromiseLike<DbQueryResult> & {
  eq(column: string, value: string): DbQueryBuilder;
  gte(column: string, value: string): DbQueryBuilder;
  lte(column: string, value: string): DbQueryBuilder;
  neq(column: string, value: string): DbQueryBuilder;
  not(column: string, operator: string, value: unknown): DbQueryBuilder;
  order(column: string, options?: { ascending?: boolean }): DbQueryBuilder;
  select(columns?: string): DbQueryBuilder;
  maybeSingle(): PromiseLike<DbQueryResult>;
};

type DbOrderItemRow = {
  product_type: string;
  product_label?: string | null;
  quantity?: number | null;
  size_label?: string | null;
  tiers?: number | null;
  servings?: number | null;
  wedding_servings?: number | null;
  cupcake_count?: number | null;
  cookie_count?: number | null;
  macaron_count?: number | null;
  kit_count?: number | null;
  flavor_notes?: string | null;
  design_notes?: string | null;
};

type DbOrderWithRelations = {
  id: string;
  customer_id: string;
  inquiry_id: string | null;
  event_date: string;
  event_type: string;
  fulfillment_method: "pickup" | "delivery";
  fulfillment_window: string | null;
  payment_status: "unpaid" | "deposit-paid" | "paid" | "refunded";
  venue_name: string | null;
  venue_address: string | null;
  delivery_address: string | null;
  production_notes: string | null;
  customer?: { id?: string; full_name?: string | null } | Array<{ id?: string; full_name?: string | null }> | null;
  inquiry?: { id: string; metadata: Json } | Array<{ id: string; metadata: Json }> | null;
  order_items?: DbOrderItemRow[] | null;
};

// Minimal structural Supabase client interface for clean unit testing & zero runtime coupling
export type CalendarSyncSupabaseClient = {
  from(table: string): {
    delete(): DbQueryBuilder;
    select(columns: string): DbQueryBuilder;
    insert(values: unknown): DbQueryBuilder;
    update(values: unknown): DbQueryBuilder;
    upsert(values: unknown, options?: unknown): PromiseLike<DbQueryResult>;
  };
};

async function getDefaultAdminSupabase(): Promise<CalendarSyncSupabaseClient> {
  const mod = await import("@/lib/supabase/admin");
  return mod.createAdminClient() as unknown as CalendarSyncSupabaseClient;
}

function getOrderReferenceFromInquiry(
  orderId: string,
  inquiry: { id: string; metadata: Json } | null,
): string {
  if (inquiry && inquiry.metadata && typeof inquiry.metadata === "object" && !Array.isArray(inquiry.metadata)) {
    const ref = (inquiry.metadata as Record<string, unknown>).referenceCode;
    if (typeof ref === "string" && ref.trim()) {
      return ref.trim();
    }
    return `SF-${inquiry.id.slice(0, 8).toUpperCase()}`;
  }

  return `ORD-${orderId.slice(0, 8).toUpperCase()}`;
}

function buildCalendarEntryStartIso(eventDate: string): string {
  return new Date(`${eventDate}T12:00:00.000Z`).toISOString();
}

export async function pushOrderToGoogleCalendar(
  orderId: string,
  deps: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    supabase?: CalendarSyncSupabaseClient;
  } = {},
): Promise<PushOrderToGoogleCalendarResult> {
  assertServerRuntime();

  const trimmedId = orderId.trim();
  if (!trimmedId) {
    return {
      ok: false,
      reason: "invalid_order",
      message: "Missing order ID for Google Calendar sync.",
    };
  }

  const env = deps.env ?? process.env;
  if (!isGoogleCalendarConfigured(env)) {
    return {
      ok: false,
      reason: "not_configured",
      message:
        "Google Calendar sync is not connected yet. Add GOOGLE_CALENDAR_ID and service-account credentials to push orders directly to Skylight.",
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  let supabase: CalendarSyncSupabaseClient;
  try {
    supabase = deps.supabase ?? (await getDefaultAdminSupabase());
  } catch (error) {
    return {
      ok: false,
      reason: "db_error",
      message: sanitizeCalendarSyncError(error),
    };
  }

  const { data: orderRow, error: orderError } = await supabase
    .from("orders")
    .select(
      `
      id,
      customer_id,
      inquiry_id,
      event_date,
      event_type,
      fulfillment_method,
      fulfillment_window,
      payment_status,
      venue_name,
      venue_address,
      delivery_address,
      production_notes,
      customer:customers(id, full_name),
      inquiry:inquiries(id, metadata),
      order_items(
        product_type,
        product_label,
        quantity,
        size_label,
        tiers,
        servings,
        wedding_servings,
        cupcake_count,
        cookie_count,
        macaron_count,
        kit_count,
        flavor_notes,
        design_notes
      )
    `,
    )
    .eq("id", trimmedId)
    .maybeSingle();

  if (orderError) {
    return {
      ok: false,
      reason: "db_error",
      message: "Unable to read order record from Studio database.",
    };
  }

  if (!orderRow) {
    return {
      ok: false,
      reason: "not_found",
      message: "Order was not found.",
    };
  }

  const typedOrder = orderRow as DbOrderWithRelations;

  const { data: existingEntries, error: entryLoadError } = await supabase
    .from("calendar_entries")
    .select("id, notes, entry_type")
    .eq("order_id", trimmedId)
    .order("created_at", { ascending: true });

  if (entryLoadError) {
    return {
      ok: false,
      reason: "db_error",
      message: "Unable to inspect existing calendar sync markers.",
    };
  }

  const entriesList = (existingEntries ?? []) as Array<{
    id: string;
    notes: string | null;
    entry_type: Enums<"calendar_entry_type">;
  }>;
  const linkedEntry =
    entriesList.find((row) => Boolean(extractGcalEventIdFromNotes(row.notes))) ??
    entriesList[0] ??
    null;
  const existingEventId = extractGcalEventIdFromNotes(linkedEntry?.notes);

  const customerRecord = Array.isArray(typedOrder.customer)
    ? typedOrder.customer[0]
    : typedOrder.customer;
  const inquiryRecord = Array.isArray(typedOrder.inquiry)
    ? typedOrder.inquiry[0]
    : typedOrder.inquiry;

  const eventPayload = formatSkylightOrderEvent({
    id: typedOrder.id,
    referenceCode: getOrderReferenceFromInquiry(typedOrder.id, inquiryRecord ?? null),
    customerName: customerRecord?.full_name ?? "Sweet Fork Client",
    eventDate: typedOrder.event_date,
    eventType: typedOrder.event_type,
    fulfillmentMethod: typedOrder.fulfillment_method,
    fulfillmentWindow: typedOrder.fulfillment_window,
    paymentStatus: typedOrder.payment_status,
    venueName: typedOrder.venue_name,
    venueAddress: typedOrder.venue_address,
    deliveryAddress: typedOrder.delivery_address,
    productionNotes: typedOrder.production_notes,
    items: (typedOrder.order_items ?? []).map((item) => ({
      productType: item.product_type,
      productLabel: item.product_label,
      quantity: item.quantity,
      sizeLabel: item.size_label,
      tiers: item.tiers,
      servings: item.servings,
      weddingServings: item.wedding_servings,
      cupcakeCount: item.cupcake_count,
      cookieCount: item.cookie_count,
      macaronCount: item.macaron_count,
      kitCount: item.kit_count,
      flavorNotes: item.flavor_notes,
      designNotes: item.design_notes,
    })),
  });

  let credentials: ServiceAccountCredentials | null;
  let accessToken: string;
  try {
    credentials = await resolveServiceAccountCredentials(env);
    if (!credentials) {
      return {
        ok: false,
        reason: "not_configured",
        message: "Google Calendar credentials are incomplete.",
      };
    }
    accessToken = await fetchGoogleAccessToken(credentials, fetchImpl);
  } catch (error) {
    return {
      ok: false,
      reason: "api_error",
      message: sanitizeCalendarSyncError(error),
    };
  }

  const encodedCalendarId = encodeURIComponent(credentials.calendarId);
  let finalEventId = existingEventId;
  let updatedExisting = false;

  try {
    if (existingEventId) {
      const patchUrl = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodedCalendarId}/events/${encodeURIComponent(existingEventId)}`;
      const patchRes = await fetchImpl(patchUrl, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(eventPayload),
      });

      if (patchRes.ok) {
        const patched = (await patchRes.json()) as { id?: string };
        finalEventId = patched.id || existingEventId;
        updatedExisting = true;
      } else if (patchRes.status === 404 || patchRes.status === 410) {
        finalEventId = null;
      } else {
        throw new Error(`Google Calendar event update returned HTTP ${patchRes.status}.`);
      }
    }

    if (!finalEventId) {
      const createUrl = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodedCalendarId}/events`;
      const createRes = await fetchImpl(createUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(eventPayload),
      });

      if (!createRes.ok) {
        throw new Error(`Google Calendar event creation returned HTTP ${createRes.status}.`);
      }

      const created = (await createRes.json()) as { id?: string };
      if (!created.id) {
        throw new Error("Google Calendar API response did not include an event id.");
      }
      finalEventId = created.id;
    }
  } catch (error) {
    return {
      ok: false,
      reason: "api_error",
      message: sanitizeCalendarSyncError(error),
    };
  }

  const entryType: Enums<"calendar_entry_type"> =
    typedOrder.fulfillment_method === "delivery" ? "delivery" : "pickup";
  const calendarWindow = buildOrderCalendarTimestamps(
    typedOrder.event_date,
    typedOrder.fulfillment_window,
  );
  const nextNotes = upsertGcalMarkerInNotes(linkedEntry?.notes, finalEventId);
  const locationText =
    [typedOrder.venue_name, typedOrder.venue_address || typedOrder.delivery_address]
      .filter(Boolean)
      .join(", ") || null;

  if (linkedEntry) {
    const { error: updateError } = await supabase
      .from("calendar_entries")
      .update({
        title: eventPayload.summary,
        starts_at: calendarWindow.startsAtIso,
        ends_at: calendarWindow.endsAtIso,
        all_day: calendarWindow.allDay,
        location_text: locationText,
        notes: nextNotes,
      })
      .eq("id", linkedEntry.id);

    if (updateError) {
      return {
        ok: false,
        reason: "db_error",
        message: "Event synced to Google Calendar, but Studio calendar entry could not update.",
      };
    }

    return {
      ok: true,
      eventId: finalEventId,
      summary: eventPayload.summary,
      calendarEntryId: linkedEntry.id,
      updatedExisting,
      message: updatedExisting
        ? "Updated live event on Google Calendar & Skylight."
        : "Published order to Google Calendar & Skylight.",
    };
  }

  const insertPayload: TablesInsert<"calendar_entries"> = {
    all_day: calendarWindow.allDay,
    customer_id: typedOrder.customer_id,
    ends_at: calendarWindow.endsAtIso,
    entry_type: entryType,
    inquiry_id: typedOrder.inquiry_id,
    is_private: false,
    location_text: locationText,
    notes: nextNotes,
    order_id: typedOrder.id,
    starts_at: calendarWindow.startsAtIso,
    title: eventPayload.summary,
  };

  const { data: insertedEntry, error: insertError } = await supabase
    .from("calendar_entries")
    .insert(insertPayload)
    .select("id")
    .maybeSingle();

  if (insertError) {
    return {
      ok: false,
      reason: "db_error",
      message: "Event created on Google Calendar, but Studio link entry could not be saved.",
    };
  }

  return {
    ok: true,
    eventId: finalEventId,
    summary: eventPayload.summary,
    calendarEntryId: (insertedEntry as { id?: string } | null)?.id ?? null,
    updatedExisting,
    message: "Published order to Google Calendar & Skylight.",
  };
}

export async function deleteOrderGoogleCalendarEvent(
  orderId: string,
  options: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    supabase?: CalendarSyncSupabaseClient;
  } = {},
): Promise<{ deletedGoogleEvent: boolean; ok: boolean; warning: string | null }> {
  assertServerRuntime();

  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const supabase = options.supabase ?? (await getDefaultAdminSupabase());

  const { data: entries, error: loadError } = await supabase
    .from("calendar_entries")
    .select("id, notes")
    .eq("order_id", orderId);

  if (loadError) {
    return {
      deletedGoogleEvent: false,
      ok: false,
      warning: "Could not inspect calendar entries for this order.",
    };
  }

  const rows = (entries ?? []) as Array<{ id: string; notes: string | null }>;
  let deletedGoogleEvent = false;
  let warning: string | null = null;

  const gcalEventIds = rows
    .map((row) => extractGcalEventIdFromNotes(row.notes))
    .filter((id): id is string => Boolean(id));

  if (gcalEventIds.length > 0 && isGoogleCalendarConfigured(env)) {
    try {
      const credentials = await resolveServiceAccountCredentials(env);
      if (credentials) {
        const accessToken = await fetchGoogleAccessToken(credentials, fetchImpl);
        const encodedCalendarId = encodeURIComponent(credentials.calendarId);
        for (const eventId of gcalEventIds) {
          const delUrl = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodedCalendarId}/events/${encodeURIComponent(eventId)}`;
          const res = await fetchImpl(delUrl, {
            headers: { Authorization: `Bearer ${accessToken}` },
            method: "DELETE",
          });
          if (res.ok || res.status === 404 || res.status === 410) {
            deletedGoogleEvent = true;
          } else {
            warning = `Google Calendar returned HTTP ${res.status} while removing event.`;
          }
        }
      }
    } catch (error) {
      warning = sanitizeCalendarSyncError(error);
    }
  }

  if (rows.length > 0) {
    const { error: deleteErr } = await supabase
      .from("calendar_entries")
      .delete()
      .eq("order_id", orderId);

    if (deleteErr) {
      return {
        deletedGoogleEvent,
        ok: false,
        warning: warning ?? "Could not delete local calendar entry.",
      };
    }
  }

  return { deletedGoogleEvent, ok: true, warning };
}

export async function linkOrderToGoogleCalendarEvent(params: {
  orderId: string;
  eventId: string;
  eventTitle?: string | null;
  supabase?: CalendarSyncSupabaseClient;
}): Promise<{ ok: boolean; message: string }> {
  assertServerRuntime();

  const orderId = params.orderId.trim();
  const eventId = params.eventId.trim();
  if (!orderId || !eventId) {
    return { ok: false, message: "Order ID and Google Calendar event ID are required." };
  }

  const supabase = params.supabase ?? (await getDefaultAdminSupabase());
  const { data: orderRow, error: orderError } = await supabase
    .from("orders")
    .select("id, customer_id, inquiry_id, event_date, fulfillment_method, venue_name, venue_address, delivery_address")
    .eq("id", orderId)
    .maybeSingle();

  if (orderError || !orderRow) {
    return { ok: false, message: "Could not locate Studio order to confirm link." };
  }

  const typedLinkOrder = orderRow as Pick<
    DbOrderWithRelations,
    | "id"
    | "customer_id"
    | "inquiry_id"
    | "event_date"
    | "fulfillment_method"
    | "venue_name"
    | "venue_address"
    | "delivery_address"
  >;

  const { data: existingEntries } = await supabase
    .from("calendar_entries")
    .select("id, notes, title")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true });

  const existing = ((existingEntries ?? []) as Array<{ id: string; notes: string | null; title: string }>)[0] ?? null;
  const nextNotes = upsertGcalMarkerInNotes(existing?.notes, eventId);
  const startsAtIso = buildCalendarEntryStartIso(typedLinkOrder.event_date);
  const title = params.eventTitle?.trim() || existing?.title || "Skylight Linked Order";

  if (existing) {
    const { error } = await supabase
      .from("calendar_entries")
      .update({ notes: nextNotes, title })
      .eq("id", existing.id);

    if (error) {
      return { ok: false, message: "Unable to save confirmed Google Calendar link." };
    }
  } else {
    const payload: TablesInsert<"calendar_entries"> = {
      all_day: true,
      customer_id: typedLinkOrder.customer_id,
      ends_at: startsAtIso,
      entry_type: typedLinkOrder.fulfillment_method === "delivery" ? "delivery" : "pickup",
      inquiry_id: typedLinkOrder.inquiry_id,
      is_private: false,
      location_text:
        [typedLinkOrder.venue_name, typedLinkOrder.venue_address || typedLinkOrder.delivery_address]
          .filter(Boolean)
          .join(", ") || null,
      notes: nextNotes,
      order_id: typedLinkOrder.id,
      starts_at: startsAtIso,
      title,
    };

    const { error } = await supabase.from("calendar_entries").insert(payload);
    if (error) {
      return { ok: false, message: "Unable to create Google Calendar link entry." };
    }
  }

  return {
    ok: true,
    message: "Confirmed handwritten Google Calendar link for Skylight.",
  };
}

export async function listGoogleCalendarEventsWindow(params: {
  timeMinIso: string;
  timeMaxIso: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<GoogleCalendarApiEvent[]> {
  assertServerRuntime();

  const env = params.env ?? process.env;
  const fetchImpl = params.fetchImpl ?? fetch;
  const credentials = await resolveServiceAccountCredentials(env);
  if (!credentials) {
    return [];
  }

  const accessToken = await fetchGoogleAccessToken(credentials, fetchImpl);
  const query = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
    timeMin: params.timeMinIso,
    timeMax: params.timeMaxIso,
  });

  const url = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(credentials.calendarId)}/events?${query.toString()}`;
  const response = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Google Calendar events list failed with HTTP ${response.status}.`);
  }

  const json = (await response.json()) as { items?: GoogleCalendarApiEvent[] };
  return json.items ?? [];
}

export async function reconcileStudioGoogleCalendar(
  deps: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    supabase?: CalendarSyncSupabaseClient;
  } = {},
): Promise<{
  ok: boolean;
  configured: boolean;
  syncedCount: number;
  fuzzyMatchCount: number;
  calendarOnlyCount: number;
  message: string;
}> {
  assertServerRuntime();

  const env = deps.env ?? process.env;
  if (!isGoogleCalendarConfigured(env)) {
    return {
      ok: false,
      configured: false,
      syncedCount: 0,
      fuzzyMatchCount: 0,
      calendarOnlyCount: 0,
      message:
        "Google Calendar is not connected yet. Set GOOGLE_CALENDAR_ID plus GOOGLE_CALENDAR_CLIENT_EMAIL / GOOGLE_CALENDAR_PRIVATE_KEY (or GOOGLE_CALENDAR_CREDENTIALS_PATH) and share Melissa's Order Calendar with the service account.",
    };
  }

  try {
    const supabase = deps.supabase ?? (await getDefaultAdminSupabase());
    const todayKey = getBusinessDateKey();
    const startWindowKey = addBusinessDateDays(todayKey, -7);
    const endWindowKey = addBusinessDateDays(todayKey, 120);

    const [{ data: orderRows, error: ordersError }, { data: entryRows, error: entriesError }, gcalEvents] =
      await Promise.all([
        supabase
          .from("orders")
          .select(
            `
            id,
            event_date,
            event_type,
            fulfillment_method,
            venue_name,
            venue_address,
            delivery_address,
            status,
            customer:customers(full_name),
            inquiry:inquiries(id, metadata),
            order_items(product_type, product_label, size_label, flavor_notes, design_notes)
          `,
          )
          .gte("event_date", startWindowKey)
          .lte("event_date", endWindowKey)
          .neq("status", "cancelled")
          .order("event_date", { ascending: true }),
        supabase
          .from("calendar_entries")
          .select("id, order_id, notes")
          .not("order_id", "is", null),
        listGoogleCalendarEventsWindow({
          timeMinIso: new Date(`${startWindowKey}T00:00:00.000Z`).toISOString(),
          timeMaxIso: new Date(`${endWindowKey}T23:59:59.000Z`).toISOString(),
          env,
          fetchImpl: deps.fetchImpl,
        }),
      ]);

    if (ordersError || entriesError) {
      throw new Error("Could not load Studio orders or calendar entries for reconciliation.");
    }

    const notesByOrderId = new Map<string, string>();
    for (const entry of (entryRows ?? []) as Array<{ order_id: string | null; notes: string | null }>) {
      if (entry.order_id && entry.notes) {
        const prev = notesByOrderId.get(entry.order_id);
        notesByOrderId.set(entry.order_id, prev ? `${prev}\n${entry.notes}` : entry.notes);
      }
    }

    const candidates: ReconcileOrderCandidate[] = ((orderRows ?? []) as DbOrderWithRelations[]).map((order) => {
      const customerRecord = Array.isArray(order.customer) ? order.customer[0] : order.customer;
      const inquiryRecord = Array.isArray(order.inquiry) ? order.inquiry[0] : order.inquiry;

      return {
        id: order.id,
        referenceCode: getOrderReferenceFromInquiry(order.id, inquiryRecord ?? null),
        customerName: customerRecord?.full_name ?? "Sweet Fork Client",
        eventDate: order.event_date,
        eventType: order.event_type,
        fulfillmentMethod: order.fulfillment_method,
        venueName: order.venue_name,
        venueAddress: order.venue_address,
        deliveryAddress: order.delivery_address,
        calendarNotes: notesByOrderId.get(order.id) ?? null,
        items: (order.order_items ?? []).map((item) => ({
          productType: item.product_type,
          productLabel: item.product_label,
          sizeLabel: item.size_label,
          flavorNotes: item.flavor_notes,
          designNotes: item.design_notes,
        })),
      };
    });

    const reconciled = reconcileDynamicCalendarTitles(candidates, gcalEvents);
    const syncedCount = reconciled.orders.filter((item) => item.status === "synced").length;
    const fuzzyMatches = reconciled.orders.filter((item) => item.status === "fuzzy_match");

    // Persist latest reconciliation snapshot in site_settings so /admin/calendar renders fuzzy matches immediately
    await supabase.from("site_settings").upsert(
      {
        category_key: "calendar",
        description: "Cached Google Calendar to Studio order reconciliation snapshot.",
        is_public: false,
        label: "Google Calendar reconciliation",
        setting_key: CALENDAR_RECONCILIATION_SETTING_KEY,
        value_json: {
          reconciledAt: new Date().toISOString(),
          fuzzyMatches: fuzzyMatches.map((m) => ({
            orderId: m.orderId,
            matchedEventId: m.matchedEventId,
            matchedTitle: m.matchedTitle,
            matchedDateKey: m.matchedDateKey,
            confidence: m.confidence,
          })),
          calendarOnly: reconciled.calendarOnly.slice(0, 40),
        } as unknown as Json,
      },
      { onConflict: "setting_key" },
    );

    return {
      ok: true,
      configured: true,
      syncedCount,
      fuzzyMatchCount: fuzzyMatches.length,
      calendarOnlyCount: reconciled.calendarOnly.length,
      message: `Reconciled Google Calendar: ${syncedCount} synced on Skylight, ${fuzzyMatches.length} handwritten match${fuzzyMatches.length === 1 ? "" : "es"} ready to confirm.`,
    };
  } catch (error) {
    return {
      ok: false,
      configured: true,
      syncedCount: 0,
      fuzzyMatchCount: 0,
      calendarOnlyCount: 0,
      message: sanitizeCalendarSyncError(error),
    };
  }
}
