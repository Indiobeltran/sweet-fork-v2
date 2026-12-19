"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Ban,
  Bell,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Link2,
  MapPin,
  Plus,
  RefreshCw,
  Sparkles,
  StickyNote,
  X,
} from "lucide-react";

import {
  confirmGoogleCalendarLinkAction,
  createBlackoutDate,
  createCalendarEntry,
  deleteBlackoutDate,
  pushOrderToSkylightAction,
  reconcileGoogleCalendarAction,
  saveSiteBookingBannerAction,
  toggleBlackoutDateState,
} from "@/app/admin/(protected)/calendar/actions";
import { InteractiveCalendar } from "@/components/admin/interactive-calendar";
import type { CalendarBlackoutWindow, CalendarDay } from "@/lib/admin/calendar";
import type { CapacityWeekLoad } from "@/lib/admin/capacity";
import type { OrderCalendarSyncStatus } from "@/lib/admin/google-calendar-sync";
import { toTitleCase } from "@/lib/utils";
import type { Tables } from "@/types/supabase.generated";

export type ScheduleFilterTab =
  | "all"
  | "on-skylight"
  | "needs-sync"
  | "hydrogen-match"
  | "blockouts-notes";

export type StudioScheduleOrderItem = {
  id: string;
  referenceCode: string;
  customerName: string;
  eventDate: string;
  monthAbbrev: string;
  dayPadded: string;
  weekdayShort: string;
  isToday: boolean;
  eventType: string;
  fulfillmentMethod: "pickup" | "delivery";
  fulfillmentWindow: string | null;
  venueLabel: string | null;
  itemSummary: string;
  flavorSummary: string | null;
  orderStatus: string;
  paymentStatus: "unpaid" | "deposit-paid" | "paid" | "refunded";
  syncStatus: OrderCalendarSyncStatus;
  gcalEventId: string | null;
  matchedGcalEventId: string | null;
  matchedGcalTitle: string | null;
  matchConfidence: number | null;
};

export type StudioManualNoteItem = {
  id: string;
  title: string;
  entryType: string;
  dateKey: string;
  monthAbbrev: string;
  dayPadded: string;
  weekdayShort: string;
  locationText: string | null;
  notes: string | null;
  isPrivate: boolean;
};

export type StudioBookingBannerState = {
  enabled: boolean;
  title: string;
  message: string;
  tone: "info" | "limited" | "closed";
};

export type StudioCalendarOnlyHint = {
  eventId: string;
  title: string;
  dateKey: string;
  timeLabel: string | null;
};

type StudioCalendarWorkspaceProps = {
  monthKey: string;
  monthLabel: string;
  previousMonthKey: string;
  nextMonthKey: string;
  defaultDate: string;
  redirectTo: string;
  initialNotice: string;
  defaultExpandGrid: boolean;
  gcalConfigured: boolean;
  lastReconciledAt: string | null;
  bookingBanner: StudioBookingBannerState;
  scheduleOrders: StudioScheduleOrderItem[];
  manualNotes: StudioManualNoteItem[];
  blackoutWindows: CalendarBlackoutWindow[];
  calendarOnlyEvents: StudioCalendarOnlyHint[];
  days: CalendarDay[];
  weeks: CapacityWeekLoad[];
  weeklyCapacityCeiling: number;
  products: Tables<"products">[];
};

const ENTRY_TYPE_OPTIONS = [
  "consultation",
  "tasting",
  "pickup",
  "delivery",
  "order-deadline",
  "task",
  "personal",
  "holiday",
] as const;

function runWithViewTransition(update: () => void) {
  if (
    typeof document !== "undefined" &&
    "startViewTransition" in document &&
    typeof (document as Document & { startViewTransition?: (cb: () => void) => void })
      .startViewTransition === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    (
      document as Document & { startViewTransition: (cb: () => void) => void }
    ).startViewTransition(() => {
      update();
    });
    return;
  }

  update();
}

function getPaymentBadge(status: StudioScheduleOrderItem["paymentStatus"]) {
  switch (status) {
    case "paid":
      return {
        label: "Paid in full",
        bg: "var(--brand-sage-soft)",
        color: "var(--brand-sage)",
      };
    case "deposit-paid":
      return {
        label: "50% deposit paid",
        bg: "var(--brand-gold-soft)",
        color: "var(--brand-gold-deep)",
      };
    case "refunded":
      return {
        label: "Refunded",
        bg: "var(--bg-inset)",
        color: "var(--ink-muted)",
      };
    default:
      return {
        label: "Awaiting deposit",
        bg: "var(--brand-rose-soft)",
        color: "var(--brand-rose-deep)",
      };
  }
}

export function StudioCalendarWorkspace({
  monthLabel,
  previousMonthKey,
  nextMonthKey,
  defaultDate,
  redirectTo,
  initialNotice,
  defaultExpandGrid,
  gcalConfigured,
  lastReconciledAt,
  bookingBanner: initialBookingBanner,
  scheduleOrders,
  manualNotes,
  blackoutWindows,
  calendarOnlyEvents,
  days,
  weeks,
  weeklyCapacityCeiling,
  products,
}: Readonly<StudioCalendarWorkspaceProps>) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ScheduleFilterTab>("all");
  const [bannerState, setBannerState] = useState<StudioBookingBannerState>(initialBookingBanner);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    tone: "sage" | "gold" | "rose";
    text: string;
  } | null>(() => {
    if (initialNotice === "calendar-updated") {
      return { tone: "sage", text: "Studio calendar updated." };
    }
    if (initialNotice === "calendar-error") {
      return {
        tone: "rose",
        text: "Could not save calendar change. Please review the dates and try again.",
      };
    }
    return null;
  });

  const [isReconciling, startReconcileTransition] = useTransition();
  const [isSavingBanner, startBannerTransition] = useTransition();
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  const blackoutDialogRef = useRef<HTMLDialogElement | null>(null);
  const noteDialogRef = useRef<HTMLDialogElement | null>(null);
  const bannerDialogRef = useRef<HTMLDialogElement | null>(null);

  const onSkylightCount = scheduleOrders.filter((o) => o.syncStatus === "synced").length;
  const hydrogenMatchCount = scheduleOrders.filter((o) => o.syncStatus === "fuzzy_match").length;
  const needsSyncCount = scheduleOrders.filter((o) => o.syncStatus === "not_synced").length;
  const blockoutsAndNotesCount = blackoutWindows.length + manualNotes.length;

  const filteredOrders = scheduleOrders.filter((order) => {
    switch (activeTab) {
      case "on-skylight":
        return order.syncStatus === "synced";
      case "needs-sync":
        return order.syncStatus === "not_synced";
      case "hydrogen-match":
        return order.syncStatus === "fuzzy_match";
      case "blockouts-notes":
        return false;
      default:
        return true;
    }
  });

  const filterItems: Array<{
    key: ScheduleFilterTab;
    label: string;
    count: number;
  }> = [
    { key: "all", label: "All Upcoming", count: scheduleOrders.length },
    { key: "on-skylight", label: "On Skylight", count: onSkylightCount },
    { key: "needs-sync", label: "Needs Sync", count: needsSyncCount },
    { key: "hydrogen-match", label: "Calendar matches to check", count: hydrogenMatchCount },
    { key: "blockouts-notes", label: "Blockouts & Notes", count: blockoutsAndNotesCount },
  ];

  const handleSelectTab = (next: ScheduleFilterTab) => {
    if (next === activeTab) return;
    runWithViewTransition(() => {
      setActiveTab(next);
    });
  };

  const handleReconcile = () => {
    startReconcileTransition(async () => {
      const result = await reconcileGoogleCalendarAction();
      setFeedbackBanner({
        tone: result.ok ? "sage" : result.configured ? "rose" : "gold",
        text: result.message,
      });
      if (result.ok) {
        router.refresh();
      }
    });
  };

  const handleQuickToggleBanner = () => {
    const nextEnabled = !bannerState.enabled;
    startBannerTransition(async () => {
      const formData = new FormData();
      formData.set("enabled", String(nextEnabled));
      formData.set("title", bannerState.title);
      formData.set("message", bannerState.message);
      formData.set("tone", bannerState.tone);

      const res = await saveSiteBookingBannerAction(formData);
      if (res.ok) {
        setBannerState({
          enabled: res.enabled,
          title: res.title,
          message: res.message,
          tone: res.tone,
        });
      }
      setFeedbackBanner({
        tone: res.ok ? "sage" : "rose",
        text: res.feedback,
      });
    });
  };

  const handleSaveBannerDetails = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);

    startBannerTransition(async () => {
      const res = await saveSiteBookingBannerAction(formData);
      if (res.ok) {
        setBannerState({
          enabled: res.enabled,
          title: res.title,
          message: res.message,
          tone: res.tone,
        });
        bannerDialogRef.current?.close();
      }
      setFeedbackBanner({
        tone: res.ok ? "sage" : "rose",
        text: res.feedback,
      });
    });
  };

  const handlePushToSkylight = async (orderId: string) => {
    setBusyOrderId(orderId);
    try {
      const formData = new FormData();
      formData.set("orderId", orderId);
      const res = await pushOrderToSkylightAction(formData);
      setFeedbackBanner({
        tone: res.ok ? "sage" : res.reason === "not_configured" ? "gold" : "rose",
        text: res.message,
      });
      if (res.ok) {
        router.refresh();
      }
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleConfirmLink = async (order: StudioScheduleOrderItem) => {
    if (!order.matchedGcalEventId) return;
    setBusyOrderId(order.id);
    try {
      const formData = new FormData();
      formData.set("orderId", order.id);
      formData.set("eventId", order.matchedGcalEventId);
      if (order.matchedGcalTitle) {
        formData.set("eventTitle", order.matchedGcalTitle);
      }
      const res = await confirmGoogleCalendarLinkAction(formData);
      setFeedbackBanner({
        tone: res.ok ? "sage" : "rose",
        text: res.message,
      });
      if (res.ok) {
        router.refresh();
      }
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleBackdropDismiss = (
    event: React.MouseEvent<HTMLDialogElement>,
    dialog: HTMLDialogElement | null,
  ) => {
    if (dialog && event.target === dialog) {
      dialog.close();
    }
  };

  return (
    <div className="space-y-5 pb-20">
      {/* Live Feedback Banner */}
      {feedbackBanner ? (
        <div
          role="status"
          aria-live="polite"
          className="pass-card flex items-start justify-between gap-3 !py-3 !px-4"
          style={{
            background:
              feedbackBanner.tone === "sage"
                ? "var(--brand-sage-soft)"
                : feedbackBanner.tone === "gold"
                  ? "var(--brand-gold-soft)"
                  : "var(--brand-rose-soft)",
            borderColor: "var(--hairline-strong)",
          }}
        >
          <p className="text-sm leading-relaxed" style={{ color: "var(--ink-primary)" }}>
            {feedbackBanner.text}
          </p>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            aria-label="Dismiss notification"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
            style={{ color: "var(--ink-secondary)" }}
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      ) : null}

      {/* Top Spatial Control Bar */}
      <section className="pass-card space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="studio-h1">Schedule &amp; Skylight</h2>
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
                style={{
                  background: gcalConfigured ? "var(--brand-sage-soft)" : "var(--bg-inset)",
                  color: gcalConfigured ? "var(--brand-sage)" : "var(--ink-secondary)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    background: gcalConfigured ? "var(--brand-sage)" : "var(--brand-gold)",
                  }}
                />
                {gcalConfigured ? "Google Calendar connected" : "Setup ready for Skylight"}
              </span>
            </div>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              Orders pushed here sync to Melissa&apos;s Google Calendar and display automatically on the home Skylight Family Calendar.
            </p>
          </div>

          {/* Right Controls: Booking Banner Pill + Reconcile GCal + Quick Add */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Compact Site Booking Banner Status Pill Toggle (never blocks /start-order per CAL-9) */}
            <div
              className="inline-flex items-center rounded-full p-0.5"
              style={{
                background: "var(--bg-inset)",
                border: "1px solid var(--hairline)",
              }}
            >
              <button
                type="button"
                disabled={isSavingBanner}
                onClick={handleQuickToggleBanner}
                aria-pressed={bannerState.enabled}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition"
                style={{
                  background: bannerState.enabled ? "var(--brand-gold-soft)" : "transparent",
                  color: bannerState.enabled ? "var(--brand-gold-deep)" : "var(--ink-secondary)",
                }}
                title="Toggle Studio Site Booking Banner reference (never blocks public /start-order dates)"
              >
                <Bell className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Site Booking Banner: {bannerState.enabled ? "On" : "Off"}</span>
              </button>
              <button
                type="button"
                onClick={() => bannerDialogRef.current?.showModal()}
                className="rounded-full px-2.5 py-1.5 text-xs font-medium transition"
                style={{ color: "var(--ink-muted)" }}
                aria-label="Edit Site Booking Banner text"
              >
                Edit
              </button>
            </div>

            <button
              type="button"
              onClick={() => blackoutDialogRef.current?.showModal()}
              className="btn-soft !min-h-[2.25rem] !px-3 !text-xs"
            >
              <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Block Date</span>
            </button>

            <button
              type="button"
              onClick={() => noteDialogRef.current?.showModal()}
              className="btn-soft !min-h-[2.25rem] !px-3 !text-xs"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Add Note</span>
            </button>

            <button
              type="button"
              disabled={isReconciling}
              onClick={handleReconcile}
              className="btn-island !min-h-[2.25rem]"
            >
              <span className="btn-island-circle !h-6 !w-6">
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isReconciling ? "animate-spin" : ""}`}
                  strokeWidth={1.75}
                />
              </span>
              <span>{isReconciling ? "Reconciling..." : "Reconcile GCal"}</span>
            </button>
          </div>
        </div>

        {/* Segmented Filter Pills + Month Switcher */}
        <div className="flex flex-col gap-3 pt-1 md:flex-row md:items-center md:justify-between">
          <div
            role="tablist"
            aria-label="Schedule filter views"
            className="well-tray flex flex-wrap items-center gap-1 !rounded-full !p-1"
          >
            {filterItems.map((tab) => {
              const isSelected = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  onClick={() => handleSelectTab(tab.key)}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition"
                  style={{
                    background: isSelected ? "var(--bg-card)" : "transparent",
                    color: isSelected ? "var(--ink-primary)" : "var(--ink-secondary)",
                    boxShadow: isSelected ? "var(--shadow-pass)" : "none",
                  }}
                >
                  <span>{tab.label}</span>
                  <span
                    className="mono-num inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px]"
                    style={{
                      background:
                        tab.key === "hydrogen-match" && tab.count > 0
                          ? "var(--brand-gold-soft)"
                          : "var(--bg-inset)",
                      color:
                        tab.key === "hydrogen-match" && tab.count > 0
                          ? "var(--brand-gold-deep)"
                          : "var(--ink-muted)",
                    }}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Month Stepper */}
          <div
            className="inline-flex items-center self-start rounded-full p-1 md:self-auto"
            style={{
              background: "var(--bg-inset)",
              border: "1px solid var(--hairline)",
            }}
          >
            <Link
              href={`/admin/calendar?month=${previousMonthKey}`}
              aria-label="Previous month"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full transition"
              style={{ color: "var(--ink-secondary)" }}
            >
              <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
            </Link>
            <span className="tabular min-w-[8.5rem] px-2 text-center text-xs font-semibold">
              {monthLabel}
            </span>
            <Link
              href={`/admin/calendar?month=${nextMonthKey}`}
              aria-label="Next month"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full transition"
              style={{ color: "var(--ink-secondary)" }}
            >
              <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
            </Link>
          </div>
        </div>
      </section>

      {/* Main Schedule Well Tray */}
      {activeTab !== "blockouts-notes" ? (
        <section aria-label="Upcoming order schedule" className="well-tray space-y-2.5">
          {filteredOrders.length > 0 ? (
            filteredOrders.map((order) => {
              const paymentBadge = getPaymentBadge(order.paymentStatus);
              const isBusy = busyOrderId === order.id;

              return (
                <article
                  key={order.id}
                  className="pass-card flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  {/* Left: Stacked Apple Date Tile + Order Context */}
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className="tabular flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl text-center"
                      style={{
                        background: order.isToday
                          ? "var(--brand-gold-soft)"
                          : "var(--bg-inset)",
                        border: order.isToday
                          ? "1px solid var(--brand-gold)"
                          : "1px solid var(--hairline)",
                      }}
                    >
                      <span
                        className="text-[11px] font-semibold leading-none"
                        style={{
                          color: order.isToday
                            ? "var(--brand-gold-deep)"
                            : "var(--ink-muted)",
                        }}
                      >
                        {order.monthAbbrev}
                      </span>
                      <span
                        className="mono-num mt-1 text-lg font-bold leading-none"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        {order.dayPadded}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/admin/orders/${order.id}`}
                          className="studio-h3 inline-flex items-center gap-1 hover:underline"
                        >
                          <span>{order.customerName}</span>
                          <ArrowUpRight
                            className="h-3.5 w-3.5 shrink-0"
                            strokeWidth={1.75}
                            style={{ color: "var(--ink-muted)" }}
                          />
                        </Link>

                        <span
                          className="mono-num rounded-full px-2 py-0.5 text-[11px]"
                          style={{
                            background: "var(--bg-inset)",
                            color: "var(--ink-secondary)",
                          }}
                        >
                          {order.referenceCode}
                        </span>

                        <span
                          className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                          style={{
                            background: paymentBadge.bg,
                            color: paymentBadge.color,
                          }}
                        >
                          {paymentBadge.label}
                        </span>
                      </div>

                      <p className="text-sm font-medium" style={{ color: "var(--ink-primary)" }}>
                        {order.itemSummary}
                        {order.flavorSummary ? (
                          <span style={{ color: "var(--ink-secondary)" }}>
                            {" "}
                            · {order.flavorSummary}
                          </span>
                        ) : null}
                      </p>

                      <div
                        className="flex flex-wrap items-center gap-3 text-xs"
                        style={{ color: "var(--ink-secondary)" }}
                      >
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>
                            {order.weekdayShort} ·{" "}
                            {order.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup"}
                            {order.fulfillmentWindow ? ` (${order.fulfillmentWindow})` : ""}
                          </span>
                        </span>

                        {order.venueLabel ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>{order.venueLabel}</span>
                          </span>
                        ) : null}
                      </div>

                      {/* Gold Hydrogen Handwritten Match Callout */}
                      {order.syncStatus === "fuzzy_match" && order.matchedGcalTitle ? (
                        <div
                          className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-xs"
                          style={{
                            background: "var(--brand-gold-soft)",
                            border: "1px solid var(--brand-gold)",
                            color: "var(--ink-primary)",
                          }}
                        >
                          <Sparkles
                            className="h-3.5 w-3.5 shrink-0"
                            strokeWidth={1.75}
                            style={{ color: "var(--brand-gold-deep)" }}
                          />
                          <span>
                            Possible match with a handwritten calendar event:{" "}
                            <strong>&ldquo;{order.matchedGcalTitle}&rdquo;</strong>
                          </span>
                          {order.matchConfidence !== null ? (
                            <span
                              className="mono-num rounded-full px-1.5 py-0.5 text-[11px]"
                              style={{
                                background: "var(--bg-card)",
                                color: "var(--brand-gold-deep)",
                              }}
                            >
                              {Math.round(order.matchConfidence * 100)}%
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Right: Skylight Sync Status & 1-Tap Action */}
                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
                    {order.syncStatus === "synced" ? (
                      <>
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold"
                          style={{
                            background: "var(--brand-sage-soft)",
                            color: "var(--brand-sage)",
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Live on Google Calendar &amp; Skylight</span>
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handlePushToSkylight(order.id)}
                          className="btn-soft !min-h-[2.125rem] !px-3 !text-xs"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${isBusy ? "animate-spin" : ""}`}
                            strokeWidth={1.75}
                          />
                          <span>{isBusy ? "Updating..." : "Refresh"}</span>
                        </button>
                      </>
                    ) : order.syncStatus === "fuzzy_match" ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleConfirmLink(order)}
                          className="btn-island !min-h-[2.25rem]"
                        >
                          <span className="btn-island-circle !h-6 !w-6">
                            <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </span>
                          <span>{isBusy ? "Linking..." : "Confirm Link"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handlePushToSkylight(order.id)}
                          className="btn-soft !min-h-[2.25rem] !px-3 !text-xs"
                        >
                          <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Push Separate</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePushToSkylight(order.id)}
                        className="btn-island !min-h-[2.25rem]"
                      >
                        <span className="btn-island-circle !h-6 !w-6">
                          <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </span>
                        <span>{isBusy ? "Pushing..." : "Push to Skylight"}</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          ) : (
            <div className="pass-card py-10 text-center space-y-2">
              <p className="studio-h3">
                {activeTab === "hydrogen-match"
                  ? "No pending handwritten GCal matches"
                  : activeTab === "needs-sync"
                    ? "Every upcoming order is synced to Skylight"
                    : activeTab === "on-skylight"
                      ? "No upcoming orders pushed to Skylight yet"
                      : "No upcoming orders scheduled yet"}
              </p>
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                {activeTab === "hydrogen-match"
                  ? "Tap Reconcile GCal whenever Melissa jots a cake or wedding directly into Google Calendar."
                  : "Confirmed and active Studio orders appear here ready for 1-tap Google Calendar & Skylight publishing."}
              </p>
            </div>
          )}

          {/* Unmatched Handwritten Google Calendar Events Hint */}
          {activeTab === "all" && calendarOnlyEvents.length > 0 ? (
            <div className="pass-card space-y-2 !bg-transparent" style={{ background: "var(--bg-card)" }}>
              <div className="flex items-center justify-between gap-2">
                <span className="studio-h3">
                  Calendar-only events on Google Calendar ({calendarOnlyEvents.length})
                </span>
                {lastReconciledAt ? (
                  <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                    Synced from GCal
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {calendarOnlyEvents.slice(0, 8).map((evt) => (
                  <span
                    key={evt.eventId}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs"
                    style={{
                      background: "var(--bg-inset)",
                      border: "1px solid var(--hairline)",
                      color: "var(--ink-secondary)",
                    }}
                  >
                    <span className="mono-num font-medium" style={{ color: "var(--ink-primary)" }}>
                      {evt.dateKey.slice(5)}
                    </span>
                    <span>{evt.title}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : (
        /* Blockouts & Prep Notes Tray */
        <section aria-label="Studio blockouts and prep notes" className="well-tray space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-1">
            <h3 className="studio-h2">Studio Blackout Dates &amp; Prep Notes</h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => blackoutDialogRef.current?.showModal()}
                className="btn-soft !min-h-[2rem] !px-3 !text-xs"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Add Blackout</span>
              </button>
              <button
                type="button"
                onClick={() => noteDialogRef.current?.showModal()}
                className="btn-soft !min-h-[2rem] !px-3 !text-xs"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Add Prep Note</span>
              </button>
            </div>
          </div>

          {blackoutWindows.length === 0 && manualNotes.length === 0 ? (
            <div className="pass-card py-8 text-center space-y-1.5">
              <p className="studio-h3">No studio blackouts or notes in {monthLabel}</p>
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                Add vacation holds, sold-out weekend reminders, or tasting prep notes above.
              </p>
            </div>
          ) : null}

          {blackoutWindows.map((blackout) => (
            <article
              key={blackout.id}
              className="pass-card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                    style={{
                      background: blackout.isActive
                        ? "var(--brand-rose-soft)"
                        : "var(--bg-inset)",
                      color: blackout.isActive
                        ? "var(--brand-rose-deep)"
                        : "var(--ink-muted)",
                    }}
                  >
                    <Ban className="h-3 w-3" strokeWidth={1.75} />
                    <span>{blackout.isActive ? "Active Blockout" : "Paused Blockout"}</span>
                  </span>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-xs"
                    style={{
                      background: "var(--bg-inset)",
                      color: "var(--ink-secondary)",
                    }}
                  >
                    {toTitleCase(blackout.scope)}
                  </span>
                  <span className="tabular text-xs font-medium" style={{ color: "var(--ink-secondary)" }}>
                    {blackout.dateLabel}
                  </span>
                </div>
                <p className="studio-h3">{blackout.reason}</p>
                {blackout.notes ? (
                  <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                    {blackout.notes}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <form action={toggleBlackoutDateState}>
                  <input type="hidden" name="blackoutId" value={blackout.id} />
                  <input type="hidden" name="isActive" value={String(!blackout.isActive)} />
                  <input type="hidden" name="redirectTo" value={redirectTo} />
                  <button type="submit" className="btn-soft !min-h-[2rem] !px-3 !text-xs">
                    {blackout.isActive ? "Pause" : "Reactivate"}
                  </button>
                </form>
                <form action={deleteBlackoutDate}>
                  <input type="hidden" name="blackoutId" value={blackout.id} />
                  <input type="hidden" name="redirectTo" value={redirectTo} />
                  <button
                    type="submit"
                    className="btn-soft !min-h-[2rem] !px-3 !text-xs"
                    style={{ color: "var(--brand-rose-deep)" }}
                  >
                    Remove
                  </button>
                </form>
              </div>
            </article>
          ))}

          {manualNotes.map((note) => (
            <article key={note.id} className="pass-card flex items-start gap-3.5">
              <div
                className="tabular flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl text-center"
                style={{
                  background: "var(--bg-inset)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <span className="text-[10px] font-semibold leading-none" style={{ color: "var(--ink-muted)" }}>
                  {note.monthAbbrev}
                </span>
                <span className="mono-num mt-1 text-base font-bold leading-none">
                  {note.dayPadded}
                </span>
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
                    style={{
                      background: "var(--bg-inset)",
                      color: "var(--ink-secondary)",
                    }}
                  >
                    <StickyNote className="h-3 w-3" strokeWidth={1.75} />
                    <span>{toTitleCase(note.entryType.replace(/-/g, " "))}</span>
                  </span>
                  {note.locationText ? (
                    <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                      {note.locationText}
                    </span>
                  ) : null}
                </div>
                <p className="studio-h3">{note.title}</p>
                {note.notes ? (
                  <p className="text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                    {note.notes}
                  </p>
                ) : null}
              </div>
            </article>
          ))}
        </section>
      )}

      {/* Clean Disclosure for Interactive Month Grid & Capacity Calibration */}
      <details
        open={defaultExpandGrid}
        className="group/grid pass-card [&_summary::-webkit-details-marker]:hidden"
      >
        <summary className="flex cursor-pointer items-center justify-between gap-3 py-1 outline-none">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl"
              style={{
                background: "var(--bg-inset)",
                border: "1px solid var(--hairline)",
                color: "var(--ink-primary)",
              }}
            >
              <CalendarDays className="h-4 w-4" strokeWidth={1.75} />
            </span>
            <div>
              <h3 className="studio-h2">Month Capacity Grid &amp; Prep Shadows</h3>
              <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                {monthLabel} heat map, day-by-day workload points, and weekly capacity calibration
              </p>
            </div>
          </div>
          <span className="btn-soft !min-h-[2rem] !px-3 !text-xs">
            <span className="group-open/grid:hidden">Open Month Grid</span>
            <span className="hidden group-open/grid:inline">Hide Grid</span>
            <ChevronDown
              className="h-3.5 w-3.5 transition-transform group-open/grid:rotate-180"
              strokeWidth={1.75}
            />
          </span>
        </summary>

        <div
          className="mt-4 pt-4"
          style={{ borderTop: "1px solid var(--hairline)" }}
        >
          <InteractiveCalendar
            days={days}
            weeklyCapacityCeiling={weeklyCapacityCeiling}
            weeks={weeks}
            redirectTo={redirectTo}
            products={products}
          />
        </div>
      </details>

      {/* Dialog 1: Add Studio Blackout */}
      <dialog
        ref={blackoutDialogRef}
        className="studio-dialog"
        onClick={(e) => handleBackdropDismiss(e, blackoutDialogRef.current)}
      >
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="studio-h2">Block Studio Dates</h3>
              <p className="text-xs mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                Internal studio blackout window (does not restrict public inquiry form dates).
              </p>
            </div>
            <button
              type="button"
              onClick={() => blackoutDialogRef.current?.close()}
              aria-label="Close blackout dialog"
              className="btn-soft !h-8 !w-8 !min-h-0 !p-0"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          <form action={createBlackoutDate} className="space-y-4">
            <input type="hidden" name="redirectTo" value={redirectTo} />
            <div className="field-group">
              <div className="grid sm:grid-cols-2">
                <div className="field-row">
                  <label htmlFor="studio-blackout-start" className="field-label">
                    Starts on
                  </label>
                  <input
                    id="studio-blackout-start"
                    name="startsOn"
                    type="date"
                    defaultValue={defaultDate}
                    required
                    className="field-input"
                  />
                </div>
                <div className="field-row">
                  <label htmlFor="studio-blackout-end" className="field-label">
                    Ends on
                  </label>
                  <input
                    id="studio-blackout-end"
                    name="endsOn"
                    type="date"
                    defaultValue={defaultDate}
                    required
                    className="field-input"
                  />
                </div>
              </div>
              <div className="field-row">
                <label htmlFor="studio-blackout-scope" className="field-label">
                  Scope
                </label>
                <select
                  id="studio-blackout-scope"
                  name="scope"
                  defaultValue="all"
                  className="field-input"
                >
                  <option value="all">All bookings</option>
                  <option value="pickup">Pickup only</option>
                  <option value="delivery">Delivery only</option>
                </select>
              </div>
              <div className="field-row">
                <label htmlFor="studio-blackout-reason" className="field-label">
                  Reason
                </label>
                <input
                  id="studio-blackout-reason"
                  name="reason"
                  placeholder="Family travel or sold-out weekend"
                  required
                  className="field-input"
                />
              </div>
              <div className="field-row">
                <label htmlFor="studio-blackout-notes" className="field-label">
                  Internal notes
                </label>
                <textarea
                  id="studio-blackout-notes"
                  name="notes"
                  placeholder="Optional reminder for the kitchen schedule"
                  className="field-input"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => blackoutDialogRef.current?.close()}
                className="btn-soft"
              >
                Cancel
              </button>
              <button type="submit" className="btn-island">
                <span className="btn-island-circle">
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
                <span>Save Blockout</span>
              </button>
            </div>
          </form>
        </div>
      </dialog>

      {/* Dialog 2: Add Studio Prep / Tasting Note */}
      <dialog
        ref={noteDialogRef}
        className="studio-dialog"
        onClick={(e) => handleBackdropDismiss(e, noteDialogRef.current)}
      >
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="studio-h2">Add Studio Prep Note</h3>
              <p className="text-xs mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                Keep tastings, fondant prep reminders, and deadlines on the studio calendar.
              </p>
            </div>
            <button
              type="button"
              onClick={() => noteDialogRef.current?.close()}
              aria-label="Close note dialog"
              className="btn-soft !h-8 !w-8 !min-h-0 !p-0"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          <form action={createCalendarEntry} className="space-y-4">
            <input type="hidden" name="redirectTo" value={redirectTo} />
            <div className="field-group">
              <div className="field-row">
                <label htmlFor="studio-note-title" className="field-label">
                  Title
                </label>
                <input
                  id="studio-note-title"
                  name="title"
                  placeholder="Wedding cake tasting box prep"
                  required
                  className="field-input"
                />
              </div>
              <div className="field-row">
                <label htmlFor="studio-note-type" className="field-label">
                  Entry type
                </label>
                <select
                  id="studio-note-type"
                  name="entryType"
                  defaultValue="task"
                  className="field-input"
                >
                  {ENTRY_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {toTitleCase(opt.replace(/-/g, " "))}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid sm:grid-cols-2">
                <div className="field-row">
                  <label htmlFor="studio-note-start" className="field-label">
                    Starts on
                  </label>
                  <input
                    id="studio-note-start"
                    name="startsOn"
                    type="date"
                    defaultValue={defaultDate}
                    required
                    className="field-input"
                  />
                </div>
                <div className="field-row">
                  <label htmlFor="studio-note-end" className="field-label">
                    Ends on
                  </label>
                  <input
                    id="studio-note-end"
                    name="endsOn"
                    type="date"
                    defaultValue={defaultDate}
                    className="field-input"
                  />
                </div>
              </div>
              <div className="field-row">
                <label htmlFor="studio-note-location" className="field-label">
                  Location
                </label>
                <input
                  id="studio-note-location"
                  name="locationText"
                  placeholder="Kitchen or venue"
                  className="field-input"
                />
              </div>
              <div className="field-row">
                <label htmlFor="studio-note-body" className="field-label">
                  Notes
                </label>
                <textarea
                  id="studio-note-body"
                  name="notes"
                  placeholder="Timing or prep details"
                  className="field-input"
                />
              </div>
            </div>

            <label
              className="flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm"
              style={{
                background: "var(--bg-inset)",
                border: "1px solid var(--hairline)",
                color: "var(--ink-secondary)",
              }}
            >
              <input type="checkbox" name="isPrivate" defaultChecked className="h-4 w-4" />
              <span>Keep internal to Studio</span>
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => noteDialogRef.current?.close()}
                className="btn-soft"
              >
                Cancel
              </button>
              <button type="submit" className="btn-island">
                <span className="btn-island-circle">
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
                <span>Save Note</span>
              </button>
            </div>
          </form>
        </div>
      </dialog>

      {/* Dialog 3: Site Booking Banner Reference Editor */}
      <dialog
        ref={bannerDialogRef}
        className="studio-dialog"
        onClick={(e) => handleBackdropDismiss(e, bannerDialogRef.current)}
      >
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="studio-h2">Site Booking Banner Reference</h3>
              <p className="text-xs mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                Saves to <code>site.booking-notice</code> for studio display/reference only — never blocks <code>/start-order</code> dates (CAL-9).
              </p>
            </div>
            <button
              type="button"
              onClick={() => bannerDialogRef.current?.close()}
              aria-label="Close booking banner dialog"
              className="btn-soft !h-8 !w-8 !min-h-0 !p-0"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          <form onSubmit={handleSaveBannerDetails} className="space-y-4">
            <div className="field-group">
              <div className="field-row">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="field-label !mb-0">Banner status</span>
                  <input
                    type="checkbox"
                    name="enabled"
                    defaultChecked={bannerState.enabled}
                    className="h-4 w-4"
                  />
                </label>
              </div>
              <div className="field-row">
                <label htmlFor="banner-tone" className="field-label">
                  Tone
                </label>
                <select
                  id="banner-tone"
                  name="tone"
                  defaultValue={bannerState.tone}
                  className="field-input"
                >
                  <option value="limited">Limited availability</option>
                  <option value="info">Informational</option>
                  <option value="closed">Temporarily booked full</option>
                </select>
              </div>
              <div className="field-row">
                <label htmlFor="banner-title" className="field-label">
                  Headline
                </label>
                <input
                  id="banner-title"
                  name="title"
                  defaultValue={bannerState.title}
                  required
                  className="field-input"
                />
              </div>
              <div className="field-row">
                <label htmlFor="banner-message" className="field-label">
                  Note
                </label>
                <textarea
                  id="banner-message"
                  name="message"
                  defaultValue={bannerState.message}
                  required
                  className="field-input"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => bannerDialogRef.current?.close()}
                className="btn-soft"
              >
                Cancel
              </button>
              <button type="submit" disabled={isSavingBanner} className="btn-island">
                <span className="btn-island-circle">
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
                <span>{isSavingBanner ? "Saving..." : "Save Banner"}</span>
              </button>
            </div>
          </form>
        </div>
      </dialog>
    </div>
  );
}
