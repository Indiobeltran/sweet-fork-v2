"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Ban,
  CalendarDays,
  CalendarPlus,
  Check,
  AlertCircle,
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
} from "@/app/admin/(protected)/calendar/actions";
import { ConfirmSubmitButton } from "@/components/admin/confirm-submit-button";
import { InteractiveCalendar } from "@/components/admin/interactive-calendar";
import { SubmitButton } from "@/components/admin/submit-button";
import type { CalendarBlackoutWindow, CalendarDay } from "@/lib/admin/calendar";
import type { CapacityWeekLoad } from "@/lib/admin/capacity";
import { formatFriendlyDate, formatWeekdayDate } from "@/lib/admin/friendly-date";
import type { OrderCalendarSyncStatus } from "@/lib/admin/google-calendar-sync";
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
  noticeStamp: string;
  defaultExpandGrid: boolean;
  gcalConfigured: boolean;
  lastReconciledAt: string | null;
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

const CALENDAR_NOTICES: Record<string, { tone: "sage" | "rose"; text: string }> = {
  "calendar-blocked": { tone: "sage", text: "Dates blocked." },
  "calendar-note-saved": { tone: "sage", text: "Note saved." },
  "calendar-block-removed": { tone: "sage", text: "Block removed. Those days are open again." },
  "calendar-block-invalid": {
    tone: "rose",
    text: "That block didn't save. Add a reason, and make sure the end date isn't before the start.",
  },
  "calendar-note-invalid": {
    tone: "rose",
    text: "That note didn't save. Add a title, and make sure the end date isn't before the start.",
  },
  "calendar-save-error": { tone: "rose", text: "That didn't save. Nothing changed. Try again." },
};

function sentenceLabel(value: string) {
  const words = value.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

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
  monthKey,
  monthLabel,
  previousMonthKey,
  nextMonthKey,
  defaultDate,
  redirectTo,
  initialNotice,
  noticeStamp,
  defaultExpandGrid,
  gcalConfigured,
  lastReconciledAt,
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
  // Keep her place on the page when the month changes.
  const goToMonth = (key: string) => router.push(`/admin/calendar?month=${key}`, { scroll: false });
  const [activeTab, setActiveTab] = useState<ScheduleFilterTab>("all");
  const [feedbackBanner, setFeedbackBanner] = useState<{
    tone: "sage" | "gold" | "rose";
    text: string;
  } | null>(null);

  const [isReconciling, startReconcileTransition] = useTransition();
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  const blackoutDialogRef = useRef<HTMLDialogElement | null>(null);
  const noteDialogRef = useRef<HTMLDialogElement | null>(null);

  // A form save comes back as ?notice=…&t=…: show it as a toast, close the dialog on success, then
  // strip both params so a refresh doesn't replay it (same as AdminNoticeBanner).
  useEffect(() => {
    const copy = CALENDAR_NOTICES[initialNotice];
    if (copy) {
      setFeedbackBanner(copy);
      if (copy.tone === "sage") {
        blackoutDialogRef.current?.close();
        noteDialogRef.current?.close();
      }
    }
    const url = new URL(window.location.href);
    if (url.searchParams.has("notice") || url.searchParams.has("t")) {
      url.searchParams.delete("notice");
      url.searchParams.delete("t");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, [initialNotice, noticeStamp]);

  // Success toasts fade on their own; warnings stay until dismissed.
  useEffect(() => {
    if (feedbackBanner?.tone !== "sage") return;
    const timer = window.setTimeout(() => setFeedbackBanner(null), 5000);
    return () => window.clearTimeout(timer);
  }, [feedbackBanner]);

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
    { key: "all", label: "All upcoming", count: scheduleOrders.length },
    { key: "on-skylight", label: "On Skylight", count: onSkylightCount },
    { key: "needs-sync", label: "Not on Skylight yet", count: needsSyncCount },
    { key: "hydrogen-match", label: "Calendar matches to check", count: hydrogenMatchCount },
    { key: "blockouts-notes", label: "Blocked & notes", count: blockoutsAndNotesCount },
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
      {/* Feedback toast, fixed above the dock */}
      <div aria-live="polite" className="board-move-toast" role="status">
        {feedbackBanner ? (
          <div
            className="pointer-events-auto flex items-center justify-between gap-3 rounded-2xl py-2 pl-4 pr-2 text-sm font-medium"
            style={{
              background: "var(--ink-primary)",
              boxShadow: "var(--shadow-dock)",
              color: "var(--bg-canvas)",
            }}
          >
            <span className="flex min-w-0 items-center gap-2 py-1.5">
              {feedbackBanner.tone === "sage" ? (
                <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              ) : (
                <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              )}
              <span className="min-w-0 break-words">{feedbackBanner.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              aria-label="Dismiss"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        ) : null}
      </div>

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
                {gcalConfigured ? "Google Calendar connected" : "Google Calendar not connected"}
              </span>
            </div>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              {gcalConfigured
                ? "Orders you send from here go to your Google Calendar and show up on the Skylight at home."
                : "Sending orders to Skylight needs Google Calendar connected. Ask Brandon to set it up."}
            </p>
          </div>

          {/* Right Controls: Website banner link + Reconcile GCal + Quick Add */}
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/admin/website" className="btn-soft !px-4">
              <span>Website banner</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Link>

            <button
              type="button"
              onClick={() => blackoutDialogRef.current?.showModal()}
              className="btn-soft !px-4"
            >
              <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Block dates</span>
            </button>

            <button
              type="button"
              onClick={() => noteDialogRef.current?.showModal()}
              className="btn-soft !px-4"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Add note</span>
            </button>

            {gcalConfigured ? (
              <button
                type="button"
                disabled={isReconciling}
                onClick={handleReconcile}
                className="btn-island"
              >
                <span className="btn-island-circle">
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isReconciling ? "animate-spin" : ""}`}
                    strokeWidth={1.75}
                  />
                </span>
                <span>{isReconciling ? "Checking…" : "Check Google Calendar"}</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Segmented Filter Pills + Month Switcher */}
        <div className="flex flex-col gap-3 pt-1 md:flex-row md:items-center md:justify-between">
          <div
            role="tablist"
            aria-label="Schedule filter views"
            className="no-scrollbar flex min-w-0 max-w-full flex-nowrap items-center gap-2 overflow-x-auto"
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
                  className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-semibold transition"
                  style={{
                    background: isSelected ? "var(--ink-primary)" : "var(--bg-card)",
                    border: `1px solid ${isSelected ? "var(--ink-primary)" : "var(--hairline-strong)"}`,
                    color: isSelected ? "var(--bg-canvas)" : "var(--ink-secondary)",
                  }}
                >
                  <span>{tab.label}</span>
                  <span
                    className="mono-num inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 py-0.5 text-xs"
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

          {/* Month Stepper: arrows step a month; tapping the month opens a month/year picker. */}
          <div className="flex items-center gap-2 self-start md:self-auto">
            <div
              className="inline-flex items-center rounded-full p-1"
              style={{
                background: "var(--bg-inset)",
                border: "1px solid var(--hairline)",
              }}
            >
              <Link
                href={`/admin/calendar?month=${previousMonthKey}`}
                aria-label="Previous month"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full transition"
                scroll={false}
                style={{ color: "var(--ink-secondary)" }}
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
              </Link>
              <label className="relative inline-flex h-11 min-w-[8.5rem] cursor-pointer items-center justify-center px-2">
                <span className="tabular text-sm font-semibold underline decoration-dotted underline-offset-4">
                  {monthLabel}
                </span>
                <input
                  aria-label="Jump to a month"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  onChange={(event) => {
                    if (/^\d{4}-\d{2}$/.test(event.target.value)) goToMonth(event.target.value);
                  }}
                  onClick={(event) => {
                    try {
                      event.currentTarget.showPicker?.();
                    } catch {
                      // Some browsers only open the picker from a direct tap on the field.
                    }
                  }}
                  type="month"
                  value={monthKey}
                />
              </label>
              <Link
                href={`/admin/calendar?month=${nextMonthKey}`}
                aria-label="Next month"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full transition"
                scroll={false}
                style={{ color: "var(--ink-secondary)" }}
              >
                <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
              </Link>
            </div>
            {monthKey !== defaultDate.slice(0, 7) ? (
              <button className="btn-soft" onClick={() => goToMonth(defaultDate.slice(0, 7))} type="button">
                Today
              </button>
            ) : null}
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
                        className="text-xs font-semibold leading-none"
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
                          className="mono-num rounded-full px-2 py-0.5 text-xs"
                          style={{
                            background: "var(--bg-inset)",
                            color: "var(--ink-secondary)",
                          }}
                        >
                          {order.referenceCode}
                        </span>

                        <span
                          className="rounded-full px-2.5 py-0.5 text-xs font-medium"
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
                            {formatFriendlyDate(order.eventDate)} ·{" "}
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

                      {/* Handwritten match callout */}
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
                              className="mono-num rounded-full px-1.5 py-0.5 text-xs"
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
                    {!gcalConfigured ? null : order.syncStatus === "synced" ? (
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
                          className="btn-soft !px-4"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${isBusy ? "animate-spin" : ""}`}
                            strokeWidth={1.75}
                          />
                          <span>{isBusy ? "Updating…" : "Update"}</span>
                        </button>
                      </>
                    ) : order.syncStatus === "fuzzy_match" ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleConfirmLink(order)}
                          className="btn-island"
                        >
                          <span className="btn-island-circle">
                            <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </span>
                          <span>{isBusy ? "Linking…" : "Yes, same order"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handlePushToSkylight(order.id)}
                          className="btn-soft !px-4"
                        >
                          <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Add as new event</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePushToSkylight(order.id)}
                        className="btn-island"
                      >
                        <span className="btn-island-circle">
                          <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </span>
                        <span>{isBusy ? "Sending…" : "Send to Skylight"}</span>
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
                  ? "No calendar matches to check."
                  : activeTab === "needs-sync"
                    ? "Every upcoming order is on Skylight."
                    : activeTab === "on-skylight"
                      ? "Nothing sent to Skylight yet."
                      : "Nothing coming up yet."}
              </p>
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                {activeTab === "hydrogen-match"
                  ? "If you add a cake straight into Google Calendar, tap Check Google Calendar to match it."
                  : "Confirmed orders show up here."}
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
                    From Google Calendar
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
                      {formatWeekdayDate(evt.dateKey)}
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
            <h3 className="studio-h2">Blocked dates &amp; notes</h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => blackoutDialogRef.current?.showModal()}
                className="btn-soft !px-4"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Block dates</span>
              </button>
              <button
                type="button"
                onClick={() => noteDialogRef.current?.showModal()}
                className="btn-soft !px-4"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Add note</span>
              </button>
            </div>
          </div>

          {blackoutWindows.length === 0 && manualNotes.length === 0 ? (
            <div className="pass-card py-8 text-center space-y-1.5">
              <p className="studio-h3">Nothing blocked in {monthLabel}.</p>
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                Block a vacation or a full weekend, or add a tasting note, with the buttons above.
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
                    <span>{blackout.isActive ? "Blocked" : "Paused"}</span>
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
                <form action={deleteBlackoutDate}>
                  <input type="hidden" name="blackoutId" value={blackout.id} />
                  <input type="hidden" name="redirectTo" value={redirectTo} />
                  <ConfirmSubmitButton
                    confirmMessage={`Remove the block for ${blackout.dateLabel}? Every day in it is freed up.`}
                    pendingLabel="Removing…"
                    variant="ghost"
                    className="btn-soft !px-4"
                    style={{ color: "var(--brand-rose-deep)" }}
                  >
                    Remove
                  </ConfirmSubmitButton>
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
                <span className="text-xs font-semibold leading-none" style={{ color: "var(--ink-muted)" }}>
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
                    <span>{sentenceLabel(note.entryType)}</span>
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
              <h3 className="studio-h2">Month view &amp; workload</h3>
              <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                {monthLabel}: how busy each day is, and your weekly limit
              </p>
            </div>
          </div>
          <span className="btn-soft !px-4">
            <span className="group-open/grid:hidden">Show month</span>
            <span className="hidden group-open/grid:inline">Hide month</span>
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
              <h3 className="studio-h2">Block dates</h3>
              <p className="text-xs mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                Just a reminder for you — customers can still request this date.
              </p>
            </div>
            <button
              type="button"
              onClick={() => blackoutDialogRef.current?.close()}
              aria-label="Close blackout dialog"
              className="btn-soft !h-11 !w-11 !min-h-0 !p-0"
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
                    Ends on (leave blank for one day)
                  </label>
                  <input
                    id="studio-blackout-end"
                    name="endsOn"
                    type="date"
                    className="field-input"
                  />
                </div>
              </div>
              {/* Scope has no effect (blocks never reach the public form); always "all". */}
              <input type="hidden" name="scope" value="all" />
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
              <SubmitButton className="btn-island" pendingLabel="Blocking…">
                <span className="btn-island-circle">
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
                <span>Block these dates</span>
              </SubmitButton>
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
              <h3 className="studio-h2">Add a note</h3>
              <p className="text-xs mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                Tastings, prep reminders and deadlines. Just for you.
              </p>
            </div>
            <button
              type="button"
              onClick={() => noteDialogRef.current?.close()}
              aria-label="Close note dialog"
              className="btn-soft !h-11 !w-11 !min-h-0 !p-0"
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
                  Type
                </label>
                <select
                  id="studio-note-type"
                  name="entryType"
                  defaultValue="task"
                  className="field-input"
                >
                  {ENTRY_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {sentenceLabel(opt)}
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
                    Ends on (leave blank for one day)
                  </label>
                  <input
                    id="studio-note-end"
                    name="endsOn"
                    type="date"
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


            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => noteDialogRef.current?.close()}
                className="btn-soft"
              >
                Cancel
              </button>
              <SubmitButton className="btn-island" pendingLabel="Saving note…">
                <span className="btn-island-circle">
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
                <span>Save note</span>
              </SubmitButton>
            </div>
          </form>
        </div>
      </dialog>

    </div>
  );
}
