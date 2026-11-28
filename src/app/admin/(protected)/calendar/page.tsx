import { SITE_BOOKING_BANNER_SETTING_KEY } from "@/lib/admin/site-settings-keys";
import {
  StudioCalendarWorkspace,
  type StudioBookingBannerState,
  type StudioCalendarOnlyHint,
  type StudioManualNoteItem,
  type StudioScheduleOrderItem,
} from "@/components/admin/studio-calendar-workspace";
import { getCalendarPageData, parseCalendarFilters } from "@/lib/admin/calendar";
import {
  CALENDAR_RECONCILIATION_SETTING_KEY,
  extractFuzzyGcalMatchFromNotes,
  extractGcalEventIdFromNotes,
  isGoogleCalendarConfigured,
  type OrderCalendarSyncStatus,
} from "@/lib/admin/google-calendar-sync";
import { getInquiryReferenceCode, getRequestedQuantityLabel } from "@/lib/admin/order-workflow";
import { addBusinessDateDays, formatBusinessDate, getBusinessDateKey } from "@/lib/business-time";
import { getProductDisplayLabel } from "@/lib/pricing";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import type { Enums, Json, Tables } from "@/types/supabase.generated";

export const metadata = {
  title: "Calendar & Skylight",
};

type AdminCalendarPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function getSearchValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function isJsonRecord(value: Json | null | undefined): value is Record<string, Json> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function formatDateTileParts(dateKey: string) {
  const monthAbbrev = formatBusinessDate(dateKey, { month: "short" }).toUpperCase();
  const dayNumber = Number(dateKey.slice(8, 10));
  const dayPadded = Number.isFinite(dayNumber) ? String(dayNumber).padStart(2, "0") : dateKey.slice(8, 10);
  const weekdayShort = formatBusinessDate(dateKey, { weekday: "short" });

  return {
    monthAbbrev,
    dayPadded,
    weekdayShort,
  };
}

function parseBookingBannerSetting(valueJson: Json | null | undefined): StudioBookingBannerState {
  const fallback: StudioBookingBannerState = {
    enabled: false,
    title: "Booking 2–3 weeks ahead",
    message:
      "Most custom celebration cakes book 2–3 weeks out, with wedding weekends reserving earlier.",
    tone: "limited",
  };

  if (!isJsonRecord(valueJson)) {
    return fallback;
  }

  const rawTone = valueJson.tone;
  const tone: StudioBookingBannerState["tone"] =
    rawTone === "info" || rawTone === "closed" ? rawTone : "limited";

  return {
    enabled: valueJson.enabled === true,
    title:
      typeof valueJson.title === "string" && valueJson.title.trim()
        ? valueJson.title.trim()
        : fallback.title,
    message:
      typeof valueJson.message === "string" && valueJson.message.trim()
        ? valueJson.message.trim()
        : fallback.message,
    tone,
  };
}

type CachedFuzzyMatch = {
  orderId: string;
  matchedEventId: string;
  matchedTitle: string;
  confidence: number;
};

function parseReconciliationSnapshot(valueJson: Json | null | undefined): {
  reconciledAt: string | null;
  fuzzyByOrderId: Map<string, CachedFuzzyMatch>;
  calendarOnly: StudioCalendarOnlyHint[];
} {
  const fuzzyByOrderId = new Map<string, CachedFuzzyMatch>();
  const calendarOnly: StudioCalendarOnlyHint[] = [];

  if (!isJsonRecord(valueJson)) {
    return { reconciledAt: null, fuzzyByOrderId, calendarOnly };
  }

  const reconciledAt =
    typeof valueJson.reconciledAt === "string" ? valueJson.reconciledAt : null;

  if (Array.isArray(valueJson.fuzzyMatches)) {
    for (const item of valueJson.fuzzyMatches) {
      if (
        item &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        typeof item.orderId === "string" &&
        typeof item.matchedEventId === "string"
      ) {
        fuzzyByOrderId.set(item.orderId, {
          orderId: item.orderId,
          matchedEventId: item.matchedEventId,
          matchedTitle:
            typeof item.matchedTitle === "string" && item.matchedTitle.trim()
              ? item.matchedTitle.trim()
              : "Handwritten Google Calendar event",
          confidence:
            typeof item.confidence === "number" && Number.isFinite(item.confidence)
              ? item.confidence
              : 0.75,
        });
      }
    }
  }

  if (Array.isArray(valueJson.calendarOnly)) {
    for (const evt of valueJson.calendarOnly) {
      if (
        evt &&
        typeof evt === "object" &&
        !Array.isArray(evt) &&
        typeof evt.eventId === "string" &&
        typeof evt.title === "string" &&
        typeof evt.dateKey === "string"
      ) {
        calendarOnly.push({
          eventId: evt.eventId,
          title: evt.title,
          dateKey: evt.dateKey,
          timeLabel: typeof evt.timeLabel === "string" ? evt.timeLabel : null,
        });
      }
    }
  }

  return { reconciledAt, fuzzyByOrderId, calendarOnly };
}

async function loadStudioScheduleExtras(monthKey: string) {
  const supabase = await createSessionClient();
  const todayKey = getBusinessDateKey();
  const upcomingStartKey = addBusinessDateDays(todayKey, -2);
  const upcomingEndKey = addBusinessDateDays(todayKey, 150);

  if (!supabase) {
    return {
      bookingBanner: parseBookingBannerSetting(null),
      scheduleOrders: [] as StudioScheduleOrderItem[],
      manualNotes: [] as StudioManualNoteItem[],
      calendarOnlyEvents: [] as StudioCalendarOnlyHint[],
      lastReconciledAt: null as string | null,
    };
  }

  const [
    { data: ordersData },
    { data: entriesData },
    { data: settingsData },
  ] = await Promise.all([
    supabase
      .from("orders")
      .select(
        `
        id,
        event_date,
        event_type,
        fulfillment_method,
        fulfillment_window,
        status,
        payment_status,
        venue_name,
        venue_address,
        delivery_address,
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
          flavor_notes
        )
      `,
      )
      .gte("event_date", upcomingStartKey)
      .lte("event_date", upcomingEndKey)
      .neq("status", "cancelled")
      .order("event_date", { ascending: true }),
    supabase
      .from("calendar_entries")
      .select("id, entry_type, title, starts_at, location_text, notes, is_private, order_id")
      .order("starts_at", { ascending: true }),
    supabase
      .from("site_settings")
      .select("setting_key, value_json")
      .in("setting_key", [
        SITE_BOOKING_BANNER_SETTING_KEY,
        CALENDAR_RECONCILIATION_SETTING_KEY,
      ]),
  ]);

  const settingsRows = (settingsData ?? []) as Array<
    Pick<Tables<"site_settings">, "setting_key" | "value_json">
  >;
  const settingsMap = new Map<string, Json>();
  for (const row of settingsRows) {
    settingsMap.set(row.setting_key, row.value_json);
  }

  const bookingBanner = parseBookingBannerSetting(
    settingsMap.get(SITE_BOOKING_BANNER_SETTING_KEY),
  );
  const reconciliation = parseReconciliationSnapshot(
    settingsMap.get(CALENDAR_RECONCILIATION_SETTING_KEY),
  );

  const gcalByOrderId = new Map<string, string>();
  const noteFuzzyByOrderId = new Map<string, { eventId: string; title: string | null }>();
  const manualNotes: StudioManualNoteItem[] = [];

  const entryRows = (entriesData ?? []) as Array<
    Pick<
      Tables<"calendar_entries">,
      | "id"
      | "entry_type"
      | "title"
      | "starts_at"
      | "location_text"
      | "notes"
      | "is_private"
      | "order_id"
    >
  >;

  for (const entry of entryRows) {
    const gcalId = extractGcalEventIdFromNotes(entry.notes);
    const fuzzyMarker = extractFuzzyGcalMatchFromNotes(entry.notes);

    if (entry.order_id && gcalId) {
      gcalByOrderId.set(entry.order_id, gcalId);
      continue;
    }

    if (entry.order_id && fuzzyMarker) {
      noteFuzzyByOrderId.set(entry.order_id, fuzzyMarker);
      continue;
    }

    if (!entry.order_id) {
      const entryDateKey = getBusinessDateKey(new Date(entry.starts_at));
      if (entryDateKey.slice(0, 7) === monthKey || entryDateKey >= todayKey) {
        const parts = formatDateTileParts(entryDateKey);
        manualNotes.push({
          id: entry.id,
          title: entry.title,
          entryType: entry.entry_type,
          dateKey: entryDateKey,
          monthAbbrev: parts.monthAbbrev,
          dayPadded: parts.dayPadded,
          weekdayShort: parts.weekdayShort,
          locationText: entry.location_text,
          notes: entry.notes,
          isPrivate: entry.is_private,
        });
      }
    }
  }

  const scheduleOrders: StudioScheduleOrderItem[] = ((ordersData ?? []) as Array<{
    id: string;
    event_date: string;
    event_type: string;
    fulfillment_method: Enums<"fulfillment_method">;
    fulfillment_window: string | null;
    status: Enums<"order_status">;
    payment_status: Enums<"payment_status">;
    venue_name: string | null;
    venue_address: string | null;
    delivery_address: string | null;
    customer: { id: string; full_name: string } | Array<{ id: string; full_name: string }> | null;
    inquiry: { id: string; metadata: Json } | Array<{ id: string; metadata: Json }> | null;
    order_items: Array<{
      product_type: Enums<"product_type">;
      product_label: string;
      quantity: number;
      size_label: string | null;
      tiers: number | null;
      servings: number | null;
      wedding_servings: number | null;
      cupcake_count: number | null;
      cookie_count: number | null;
      macaron_count: number | null;
      kit_count: number | null;
      flavor_notes: string | null;
    }> | null;
  }>).map((order) => {
    const customerRecord = Array.isArray(order.customer) ? order.customer[0] : order.customer;
    const inquiryRecord = Array.isArray(order.inquiry) ? order.inquiry[0] : order.inquiry;
    const referenceCode = inquiryRecord
      ? getInquiryReferenceCode(inquiryRecord)
      : `ORD-${order.id.slice(0, 8).toUpperCase()}`;
    const dateParts = formatDateTileParts(order.event_date);

    const items = order.order_items ?? [];
    const itemSummary =
      items.length > 0
        ? items
            .map((item) => {
              const label = item.size_label?.trim()
                ? `${item.size_label.trim()} ${getProductDisplayLabel(item.product_type)}`
                : item.product_label || getProductDisplayLabel(item.product_type);
              return `${label} (${getRequestedQuantityLabel(item)})`;
            })
            .join(" + ")
        : `${order.event_type} order`;

    const flavorList = items
      .map((item) => item.flavor_notes?.trim())
      .filter((val): val is string => Boolean(val));

    const explicitGcalId = gcalByOrderId.get(order.id) ?? null;
    const cachedFuzzy = reconciliation.fuzzyByOrderId.get(order.id) ?? null;
    const noteFuzzy = noteFuzzyByOrderId.get(order.id) ?? null;

    let syncStatus: OrderCalendarSyncStatus = "not_synced";
    let matchedGcalEventId: string | null = null;
    let matchedGcalTitle: string | null = null;
    let matchConfidence: number | null = null;

    if (explicitGcalId) {
      syncStatus = "synced";
    } else if (cachedFuzzy) {
      syncStatus = "fuzzy_match";
      matchedGcalEventId = cachedFuzzy.matchedEventId;
      matchedGcalTitle = cachedFuzzy.matchedTitle;
      matchConfidence = cachedFuzzy.confidence;
    } else if (noteFuzzy) {
      syncStatus = "fuzzy_match";
      matchedGcalEventId = noteFuzzy.eventId;
      matchedGcalTitle = noteFuzzy.title ?? "Handwritten Google Calendar event";
      matchConfidence = 0.85;
    }

    const venueLabel =
      [order.venue_name, order.venue_address || order.delivery_address]
        .filter(Boolean)
        .join(", ") || null;

    return {
      id: order.id,
      referenceCode,
      customerName: customerRecord?.full_name ?? "Sweet Fork Client",
      eventDate: order.event_date,
      monthAbbrev: dateParts.monthAbbrev,
      dayPadded: dateParts.dayPadded,
      weekdayShort: dateParts.weekdayShort,
      isToday: order.event_date === todayKey,
      eventType: order.event_type,
      fulfillmentMethod: order.fulfillment_method,
      fulfillmentWindow: order.fulfillment_window,
      venueLabel,
      itemSummary,
      flavorSummary: flavorList.length > 0 ? flavorList.join(", ") : null,
      orderStatus: order.status,
      paymentStatus: order.payment_status,
      syncStatus,
      gcalEventId: explicitGcalId,
      matchedGcalEventId,
      matchedGcalTitle,
      matchConfidence,
    };
  });

  return {
    bookingBanner,
    scheduleOrders,
    manualNotes: manualNotes.slice(0, 25),
    calendarOnlyEvents: reconciliation.calendarOnly,
    lastReconciledAt: reconciliation.reconciledAt,
  };
}

export default async function AdminCalendarPage({ searchParams }: AdminCalendarPageProps) {
  const rawSearchParams = await searchParams;
  const filters = parseCalendarFilters(rawSearchParams);
  const notice = getSearchValue(rawSearchParams.notice);
  const rawView = getSearchValue(rawSearchParams.view);

  const [calendarData, scheduleExtras] = await Promise.all([
    getCalendarPageData(filters),
    loadStudioScheduleExtras(filters.month),
  ]);

  const defaultDate = getBusinessDateKey();
  const redirectTo = `/admin/calendar?month=${filters.month}`;
  const gcalConfigured = isGoogleCalendarConfigured();

  return (
    <StudioCalendarWorkspace
      monthKey={calendarData.monthKey}
      monthLabel={calendarData.monthLabel}
      previousMonthKey={calendarData.previousMonthKey}
      nextMonthKey={calendarData.nextMonthKey}
      defaultDate={defaultDate}
      redirectTo={redirectTo}
      initialNotice={notice}
      defaultExpandGrid={rawView === "month"}
      gcalConfigured={gcalConfigured}
      lastReconciledAt={scheduleExtras.lastReconciledAt}
      bookingBanner={scheduleExtras.bookingBanner}
      scheduleOrders={scheduleExtras.scheduleOrders}
      manualNotes={scheduleExtras.manualNotes}
      blackoutWindows={calendarData.blackoutWindows}
      calendarOnlyEvents={scheduleExtras.calendarOnlyEvents}
      days={calendarData.days}
      weeks={calendarData.weeks}
      weeklyCapacityCeiling={calendarData.weeklyCapacityCeiling}
      products={calendarData.products}
    />
  );
}
