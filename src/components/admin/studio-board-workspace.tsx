"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import {
  AlertCircle,
  Archive,
  ArrowRight,
  Award,
  CalendarCheck2,
  CalendarClock,
  Calculator,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronRight,
  Copy,
  ExternalLink,
  Mail,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Star,
  Truck,
  X,
} from "lucide-react";

import {
  advanceStudioTicketStageAction,
  applyOrderCreditAction,
  closeStudioTicketAction,
  createLinkedOrderFromInquiryAction,
  createOrderFromSquareInvoiceAction,
  dismissPickedUpOrderAction,
  linkSquareInvoiceToOrderAction,
  payBalanceAndPickUpAction,
  quickPriceAndPushSquareAction,
  saveStudioTicketEditsAction,
  syncStudioSquareAction,
  toggleTicketReviewedAction,
  type StudioActionResponse,
  type StudioCloseReason,
} from "@/app/admin/(protected)/board-actions";
import {
  checkMissingDetailsAction,
  draftReplyAction,
  suggestSquareInvoiceMatchAction,
} from "@/app/admin/(protected)/board-ai-actions";
import { undoMarkOrderPaidQuickAction } from "@/app/admin/(protected)/orders/actions";
import { useSessionDraft } from "@/components/admin/use-session-draft";
import { buildMatchCandidates, buildTicketAiContext, type MatchSuggestion } from "@/lib/admin/board-ai";
import { formatFriendlyDate } from "@/lib/admin/friendly-date";
import type { UnmatchedSquareInvoice } from "@/lib/admin/square-integration";
import {
  buildCopyForSquareSummary,
  buildMailtoActionHref,
  buildSmsActionHref,
  buildTodayGroups,
  getPickupPayOffer,
  getStageMoveUndoTarget,
  PICKUP_PAY_METHODS,
  STUDIO_BOARD_STAGES,
  STUDIO_RECIPE_PRESETS,
  ticketNeedsPrice,
  ticketNeedsReply,
  type PickupPayMethod,
  type StudioBoardPageData,
  type StudioBoardStage,
  type StudioBoardTicket,
  type StudioRecipePreset,
} from "@/lib/admin/studio-board";

type QuickFilterKey = "all" | "needs-reply" | "vip" | "delivery";
type InspectorTabKey = "overview" | "square" | "reply" | "edit";
type NoticeTone = "neutral" | "positive" | "warning";
type SheetStatus = { message: string; tone: NoticeTone };
/** A pickup payment recorded with a move, so Undo can take it back out. */
type PickupPaid = { message: string; orderId: string; paymentId: string };
/** One on-demand AI helper call. Nothing runs until Melissa taps its button. */
type AiCall<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { message: string; status: "error" }
  | { data: T; status: "done" };
type MoveToast = {
  message: string;
  /** Warnings stay until dismissed. */
  tone?: "warning";
  undo: { doneMessage: string; run: () => Promise<StudioActionResponse>; stage: StudioBoardStage | null } | null;
};

const HELPER_OFFLINE = "The helper couldn't answer just now. Try again in a minute.";
const AI_BUTTON_CLASS = "btn-soft w-full justify-center sm:w-auto";

// Missing-details results, kept for this visit so reopening a ticket (or its
// Reply tab) does not ask again. Never filled on page load.
const aiGapsCache = new Map<string, string[]>();

function runViewTransition(update: () => void) {
  if (
    typeof document !== "undefined" &&
    "startViewTransition" in document &&
    typeof (document as Document & { startViewTransition?: (cb: () => void) => void })
      .startViewTransition === "function"
  ) {
    (
      document as Document & { startViewTransition: (cb: () => void) => void }
    ).startViewTransition(update);
    return;
  }
  update();
}

function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    minimumFractionDigits: 0,
    style: "currency",
  }).format(amount);
}

function roundMoney(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function SquareRadialRing({
  isPartialDeposit,
  percent,
  size = 26,
}: {
  isPartialDeposit?: boolean;
  percent: number;
  size?: number;
}) {
  const stroke = 2.75;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const dashOffset = circumference - (clamped / 100) * circumference;

  const strokeColor =
    clamped >= 100
      ? "var(--brand-sage)"
      : isPartialDeposit
        ? "var(--brand-rose)"
        : clamped > 0
          ? "var(--brand-gold)"
          : "var(--ink-muted)";

  return (
    <svg
      aria-hidden="true"
      className="shrink-0"
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      width={size}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        fill="none"
        r={radius}
        stroke="var(--hairline-strong)"
        strokeWidth={stroke}
      />
      {clamped > 0 ? (
        <circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={radius}
          stroke={strokeColor}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          strokeWidth={stroke}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      ) : null}
    </svg>
  );
}

export function StudioBoardWorkspace({ initialData }: { initialData: StudioBoardPageData }) {
  const router = useRouter();
  const [tickets, setTickets] = useState<StudioBoardTicket[]>(initialData.tickets);
  const [searchQuery, setSearchQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState<QuickFilterKey>("all");
  const [activeMobileStage, setActiveMobileStage] = useState<StudioBoardStage>("inquiries");
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<InspectorTabKey>("overview");
  const [weekendOpenFallback, setWeekendOpenFallback] = useState(false);
  const [supportsPopover, setSupportsPopover] = useState(true);
  const [toastBanner, setToastBanner] = useState<{
    message: string;
    tone: "neutral" | "positive" | "warning";
  } | null>(null);
  const [advancingTicketId, setAdvancingTicketId] = useState<string | null>(null);
  const [isSyncingSquare, startSyncTransition] = useTransition();
  const [unmatchedInvoices, setUnmatchedInvoices] = useState<UnmatchedSquareInvoice[]>(
    initialData.unmatchedSquareInvoices ?? [],
  );
  const [linkTargetByInvoiceId, setLinkTargetByInvoiceId] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const inv of initialData.unmatchedSquareInvoices ?? []) {
      if (inv.suggestedOrderId) {
        initial[inv.invoiceId] = `ord:${inv.suggestedOrderId}`;
      }
    }
    return initial;
  });
  const [duplicateWarningByInvoiceId, setDuplicateWarningByInvoiceId] = useState<
    Record<string, { orderId: string; summary: string }>
  >({});
  const [busyInvoice, setBusyInvoice] = useState<{ id: string; kind: "create" | "link" } | null>(null);
  const [sheetStatus, setSheetStatus] = useState<SheetStatus | null>(null);
  const [moveToast, setMoveToast] = useState<MoveToast | null>(null);
  const [isUndoing, setIsUndoing] = useState(false);
  const [flashStage, setFlashStage] = useState<StudioBoardStage | null>(null);
  const [matchByInvoiceId, setMatchByInvoiceId] = useState<Record<string, AiCall<MatchSuggestion[]>>>({});

  const unmatchedRef = useRef<HTMLDetailsElement | null>(null);
  const todayGroups = useMemo(() => buildTodayGroups(tickets), [tickets]);
  const todayTitle = `Today, ${new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    weekday: "long",
  }).format(new Date(`${initialData.todayKey}T12:00:00Z`))}`;

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const stageRefs = useRef<Record<StudioBoardStage, HTMLElement | null>>({
    baking: null,
    inquiries: null,
    "picked-up": null,
    quoted: null,
  });

  useEffect(() => {
    setTickets(initialData.tickets);
    setUnmatchedInvoices(initialData.unmatchedSquareInvoices ?? []);
  }, [initialData.tickets, initialData.unmatchedSquareInvoices]);

  useEffect(() => {
    if (typeof HTMLElement !== "undefined") {
      setSupportsPopover("showPopover" in HTMLElement.prototype);
    }
  }, []);

  useEffect(() => {
    if (!toastBanner) {
      return;
    }
    const timer = window.setTimeout(() => setToastBanner(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toastBanner]);

  useEffect(() => {
    if (!moveToast || moveToast.tone === "warning") {
      return;
    }
    const timer = window.setTimeout(() => setMoveToast(null), 8000);
    return () => window.clearTimeout(timer);
  }, [moveToast]);

  useEffect(() => {
    if (!flashStage) {
      return;
    }
    const timer = window.setTimeout(() => setFlashStage(null), 1600);
    return () => window.clearTimeout(timer);
  }, [flashStage]);

  // Coming back to the tab (phone unlock, app switch): pull fresh orders, at most every 30s.
  useEffect(() => {
    let lastRefresh = Date.now();
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRefresh > 30_000) {
        lastRefresh = Date.now();
        router.refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router]);

  const filteredTickets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return tickets.filter((ticket) => {
      if (quickFilter === "needs-reply" && !ticketNeedsReply(ticket)) {
        return false;
      }
      if (quickFilter === "vip" && !ticket.vip.isReturningVip) {
        return false;
      }
      if (quickFilter === "delivery" && ticket.fulfillmentMethod !== "delivery") {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        ticket.clientName,
        ticket.clientEmail,
        ticket.clientPhone,
        ticket.eventType,
        ticket.itemConciseSummary,
        ticket.flavorSummary,
        ticket.referenceCode,
        ticket.venueName,
        ticket.eventDate,
        friendlyDate(ticket.eventDate),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [quickFilter, searchQuery, tickets]);

  const ticketsByStage = useMemo(() => {
    const grouped: Record<StudioBoardStage, StudioBoardTicket[]> = {
      baking: [],
      inquiries: [],
      "picked-up": [],
      quoted: [],
    };
    for (const ticket of filteredTickets) {
      grouped[ticket.stage].push(ticket);
    }
    return grouped;
  }, [filteredTickets]);

  const selectedTicket = useMemo(() => {
    if (!selectedTicketId) {
      return null;
    }
    const direct = tickets.find((t) => t.id === selectedTicketId);
    if (direct) {
      return direct;
    }
    // Pricing or locking an inquiry turns it into an order with a new ticket id.
    // Follow it so the sheet stays open on the same customer instead of vanishing.
    if (selectedTicketId.startsWith("inq:")) {
      const inquiryId = selectedTicketId.slice("inq:".length);
      return (
        tickets.find(
          (t) => t.kind === "order" && t.inquiryId === inquiryId && t.orderKind === "main",
        ) ?? null
      );
    }
    return null;
  }, [selectedTicketId, tickets]);

  function handleSelectMobileStage(stage: StudioBoardStage) {
    setActiveMobileStage(stage);
    const el = stageRefs.current[stage];
    if (el && scrollerRef.current) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
    }
  }

  function handleStageScroll() {
    const container = scrollerRef.current;
    if (!container) {
      return;
    }
    const scrollLeft = container.scrollLeft;
    let closestStage: StudioBoardStage = "inquiries";
    let smallestDelta = Number.POSITIVE_INFINITY;

    for (const stage of STUDIO_BOARD_STAGES) {
      const el = stageRefs.current[stage.key];
      if (!el) {
        continue;
      }
      const delta = Math.abs(el.offsetLeft - container.offsetLeft - scrollLeft);
      if (delta < smallestDelta) {
        smallestDelta = delta;
        closestStage = stage.key;
      }
    }

    if (closestStage !== activeMobileStage) {
      setActiveMobileStage(closestStage);
    }
  }

  async function handleOneTapAdvance(
    event: ReactMouseEvent<HTMLButtonElement>,
    ticket: StudioBoardTicket,
  ) {
    event.stopPropagation();
    if (!ticket.nextStage || advancingTicketId) {
      return;
    }

    const targetStage = ticket.nextStage;

    // Warn and require confirmation when completing an order that still has an unpaid balance
    if (targetStage === "picked-up" && ticket.balanceDueAmount > 0.01) {
      setActiveTab("overview");
      setSelectedTicketId(ticket.id);
      const owes = {
        message: `${ticket.clientName} still owes ${formatMoney(ticket.balanceDueAmount)}. Record final payment or confirm completion in the sheet.`,
        tone: "warning" as const,
      };
      setToastBanner(owes);
      setSheetStatus(owes);
      return;
    }

    const previousTickets = tickets;
    setAdvancingTicketId(ticket.id);

    runViewTransition(() => {
      setTickets((current) =>
        current.map((item) =>
          item.id === ticket.id ? { ...item, stage: targetStage } : item,
        ),
      );
    });

    const result = await advanceStudioTicketStageAction({
      inquiryId: ticket.inquiryId,
      kind: ticket.kind,
      orderId: ticket.orderId,
      targetStage,
    });

    setAdvancingTicketId(null);

    if (!result.ok) {
      setTickets(previousTickets);
      setMoveToast({ message: result.message, tone: "warning", undo: null });
      return;
    }

    announceMove(ticket, targetStage);
  }

  // On a phone the card just slid to an off-screen stage: say where it went, with Undo.
  function announceMove(ticket: StudioBoardTicket, targetStage: StudioBoardStage, paid?: PickupPaid) {
    const stageLabel = (key: StudioBoardStage) =>
      STUDIO_BOARD_STAGES.find((stage) => stage.key === key)?.label ?? key;
    const undoTarget = getStageMoveUndoTarget(ticket, targetStage);
    const moveBack = () =>
      advanceStudioTicketStageAction({
        inquiryId: ticket.inquiryId,
        kind: ticket.kind,
        orderId: ticket.orderId,
        targetStage: undoTarget ?? targetStage,
      });
    setFlashStage(targetStage);
    setMoveToast({
      message: `${paid ? `${paid.message} · ` : ""}${ticket.clientName} moved to ${stageLabel(targetStage)}`,
      undo: undoTarget
        ? {
            doneMessage: `${ticket.clientName} is back in ${stageLabel(undoTarget)}${paid ? ", payment removed" : ""}`,
            // Undo of a pickup payment takes the payment back out first, then moves the order back.
            run: paid
              ? async () => {
                  const removed = await undoMarkOrderPaidQuickAction({ orderId: paid.orderId, paymentId: paid.paymentId });
                  return removed.ok
                    ? moveBack()
                    : { message: "Undo didn't go through. Remove the payment on the order page.", ok: false };
                }
              : moveBack,
            stage: undoTarget,
          }
        : null,
    });
    router.refresh();
  }

  async function handleUndoMove() {
    const undo = moveToast?.undo;
    if (!undo || isUndoing) {
      return;
    }
    setIsUndoing(true);
    let result: StudioActionResponse;
    try {
      result = await undo.run();
    } catch {
      result = { message: "Undo didn't go through. Check your connection and move it back by hand.", ok: false };
    }
    setIsUndoing(false);
    setMoveToast(
      result.ok ? { message: undo.doneMessage, undo: null } : { message: result.message, tone: "warning", undo: null },
    );
    if (result.ok) {
      setFlashStage(undo.stage);
      router.refresh();
    }
  }

  async function handleSuggestMatch(invoice: UnmatchedSquareInvoice) {
    const candidates = buildMatchCandidates(tickets);
    const setCall = (call: AiCall<MatchSuggestion[]>) =>
      setMatchByInvoiceId((prev) => ({ ...prev, [invoice.invoiceId]: call }));
    if (candidates.length === 0) {
      setCall({ message: "There are no open orders or inquiries to compare with.", status: "error" });
      return;
    }
    setCall({ status: "loading" });
    try {
      const res = await suggestSquareInvoiceMatchAction({
        candidates,
        invoice: {
          amountDollars: Math.max(0, invoice.amountDollars),
          completedDollars: Math.max(0, invoice.completedDollars),
          createdAt: invoice.createdAt ?? "",
          customerEmail: invoice.customerEmail ?? "",
          customerName: invoice.customerName,
          eventDate: invoice.eventDate ?? "",
          title: invoice.title,
        },
      });
      setCall(res.ok ? { data: res.matches, status: "done" } : { message: res.message, status: "error" });
    } catch {
      setCall({ message: HELPER_OFFLINE, status: "error" });
    }
  }

  async function handleDismissPickedUpCard(
    event: ReactMouseEvent<HTMLButtonElement>,
    ticket: StudioBoardTicket,
  ) {
    event.stopPropagation();
    if (!ticket.orderId || advancingTicketId) {
      return;
    }

    const previousTickets = tickets;
    setAdvancingTicketId(ticket.id);

    runViewTransition(() => {
      setTickets((current) => current.filter((item) => item.id !== ticket.id));
    });

    const result = await dismissPickedUpOrderAction({ orderId: ticket.orderId });
    setAdvancingTicketId(null);

    if (!result.ok) {
      setTickets(previousTickets);
      setMoveToast({ message: result.message, tone: "warning", undo: null });
      return;
    }

    announceCleared(ticket);
  }

  function announceCleared(ticket: StudioBoardTicket) {
    const orderId = ticket.orderId;
    if (!orderId) {
      return;
    }
    setMoveToast({
      message: `${ticket.clientName} cleared from the Board`,
      undo: {
        doneMessage: `${ticket.clientName} is back in Picked Up`,
        run: () => dismissPickedUpOrderAction({ orderId, restore: true }),
        stage: "picked-up",
      },
    });
    router.refresh();
  }

  function handleSyncSquare() {
    startSyncTransition(async () => {
      const res = await syncStudioSquareAction();
      setToastBanner({
        message: res.message,
        tone: res.ok ? "positive" : "warning",
      });
      if (res.ok) {
        router.refresh();
      }
    });
  }

  async function handleCreateOrderFromSquareInvoice(
    invoice: UnmatchedSquareInvoice,
    forceCreateDuplicate = false,
  ) {
    setBusyInvoice({ id: invoice.invoiceId, kind: "create" });
    const res = await createOrderFromSquareInvoiceAction(invoice, { forceCreateDuplicate });
    setBusyInvoice(null);
    if (res.ok) {
      setDuplicateWarningByInvoiceId((prev) => {
        const next = { ...prev };
        delete next[invoice.invoiceId];
        return next;
      });
      setUnmatchedInvoices((curr) => curr.filter((item) => item.invoiceId !== invoice.invoiceId));
      router.refresh();
    } else if (res.duplicateMatchOrderId && res.duplicateMatchSummary) {
      setDuplicateWarningByInvoiceId((prev) => ({
        ...prev,
        [invoice.invoiceId]: {
          orderId: res.duplicateMatchOrderId!,
          summary: res.duplicateMatchSummary!,
        },
      }));
      setLinkTargetByInvoiceId((prev) => ({
        ...prev,
        [invoice.invoiceId]: `ord:${res.duplicateMatchOrderId!}`,
      }));
    }
    setToastBanner({ message: res.message, tone: res.ok ? "positive" : "warning" });
  }

  /** targetKey is a ticket id: "ord:<orderId>" or "inq:<inquiryId>". */
  async function handleLinkSquareInvoice(
    invoice: UnmatchedSquareInvoice,
    overrideTargetKey?: string,
  ) {
    const targetKey = overrideTargetKey ?? linkTargetByInvoiceId[invoice.invoiceId] ?? "";
    const orderId = targetKey.startsWith("ord:") ? targetKey.slice(4) : null;
    const inquiryId = targetKey.startsWith("inq:") ? targetKey.slice(4) : null;
    if (!orderId && !inquiryId) {
      setToastBanner({ message: "Choose an order or inquiry to link first.", tone: "warning" });
      return;
    }
    setBusyInvoice({ id: invoice.invoiceId, kind: "link" });
    const res = await linkSquareInvoiceToOrderAction({ inquiryId, invoice, orderId });
    setBusyInvoice(null);
    if (res.ok) {
      setDuplicateWarningByInvoiceId((prev) => {
        const next = { ...prev };
        delete next[invoice.invoiceId];
        return next;
      });
      setUnmatchedInvoices((curr) => curr.filter((item) => item.invoiceId !== invoice.invoiceId));
      router.refresh();
    }
    setToastBanner({ message: res.message, tone: res.ok ? "positive" : "warning" });
  }

  function openInspector(ticket: StudioBoardTicket, defaultTab?: InspectorTabKey) {
    // Every ticket opens on Overview (all details plus the next step) unless a
    // card shortcut asks for a specific tab.
    setActiveTab(defaultTab ?? "overview");
    setSheetStatus(null);
    setSelectedTicketId(ticket.id);
  }

  const { weekendTally } = initialData;

  return (
    <div className="space-y-4 pb-6">
      {/* Today / Next up: one glance at what needs her now, most urgent first. */}
      <section aria-labelledby="board-today-title" className="pass-card space-y-3 !p-4">
        <h2 className="studio-h2" id="board-today-title">
          {todayTitle}
        </h2>
        {todayGroups.length === 0 && unmatchedInvoices.length === 0 ? (
          <p className="text-[15px]" style={{ color: "var(--ink-secondary)" }}>
            Nothing needs you right now.
          </p>
        ) : (
          <div className="space-y-3">
            {todayGroups.map((group) => (
              <div key={group.key}>
                <h3
                  className="text-xs font-semibold uppercase tracking-[0.08em]"
                  style={{
                    color:
                      group.key === "overdue"
                        ? "var(--brand-rose-deep)"
                        : group.key === "today"
                          ? "var(--brand-gold-deep)"
                          : "var(--ink-secondary)",
                  }}
                >
                  {group.label}
                </h3>
                <ul className="m-0 list-none divide-y divide-[color:var(--hairline)] p-0">
                  {group.rows.map((row) => {
                    const target = tickets.find((item) => item.id === row.ticketId);
                    return (
                      <li className="flex items-center justify-between gap-3 py-1.5" key={row.ticketId}>
                        <div className="min-w-0">
                          <div className="truncate text-[15px] font-semibold" style={{ color: "var(--ink-primary)" }}>
                            {row.name}
                          </div>
                          <div className="truncate text-sm" style={{ color: "var(--ink-secondary)" }}>
                            {row.summary}
                          </div>
                        </div>
                        <button
                          aria-label={`${row.actionLabel}: ${row.name}`}
                          className="btn-soft shrink-0"
                          onClick={() => target && openInspector(target, row.tab)}
                          type="button"
                        >
                          <span>{row.actionLabel}</span>
                          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {group.hiddenCount > 0 ? (
                  <p className="pt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
                    +{group.hiddenCount} more on the Board below
                  </p>
                ) : null}
              </div>
            ))}
            {unmatchedInvoices.length > 0 ? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 text-[15px] font-semibold" style={{ color: "var(--ink-primary)" }}>
                  {unmatchedInvoices.length} Square {unmatchedInvoices.length === 1 ? "invoice needs" : "invoices need"} an
                  order
                </div>
                <button
                  className="btn-soft shrink-0"
                  onClick={() => {
                    const block = unmatchedRef.current;
                    if (block) {
                      block.open = true;
                      block.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                  }}
                  type="button"
                >
                  <span>Review</span>
                  <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* Studio Board Top Action Bar */}
      <section
        aria-label="Studio board controls"
        className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Declarative Popover Trigger (+ accessible state fallback) for Weekend Prep */}
          <div className="relative">
            <button
              aria-expanded={!supportsPopover ? weekendOpenFallback : undefined}
              className="btn-soft"
              onClick={
                !supportsPopover
                  ? () => setWeekendOpenFallback((open) => !open)
                  : undefined
              }
              popoverTarget={supportsPopover ? "weekend-prep-popover" : undefined}
              type="button"
            >
              <ChefHat
                className="h-4 w-4"
                strokeWidth={1.75}
                style={{ color: "var(--brand-gold-deep)" }}
              />
              <span>Weekend Prep</span>
              <span
                className="mono-num rounded-full px-2 py-0.5 text-xs font-semibold"
                style={{
                  background: "var(--brand-gold-soft)",
                  color: "var(--brand-gold-deep)",
                }}
              >
                {weekendTally.totalOrders}
              </span>
            </button>

            <div
              className={
                supportsPopover
                  ? "m-auto w-[min(24rem,calc(100vw-1.5rem))] p-4"
                  : weekendOpenFallback
                    ? "pass-card absolute left-0 top-12 z-40 w-[min(24rem,calc(100vw-1.5rem))] p-4"
                    : "hidden"
              }
              id="weekend-prep-popover"
              popover={supportsPopover ? "auto" : undefined}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="studio-h2">Weekend Bake Sheet</h2>
                  <p className="mt-0.5 text-sm" style={{ color: "var(--ink-secondary)" }}>
                    {weekendTally.windowLabel} · {weekendTally.totalOrders} locked{" "}
                    {weekendTally.totalOrders === 1 ? "order" : "orders"}
                  </p>
                </div>
                {!supportsPopover ? (
                  <button
                    aria-label="Close weekend prep"
                    className="btn-soft"
                    onClick={() => setWeekendOpenFallback(false)}
                    type="button"
                  >
                    <X className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                ) : null}
              </div>

              {weekendTally.totalOrders === 0 ? (
                <p
                  className="mt-3 rounded-xl p-3 text-sm"
                  style={{
                    background: "var(--bg-inset)",
                    color: "var(--ink-secondary)",
                  }}
                >
                  No confirmed Baking orders land on {weekendTally.windowLabel} yet. Orders move
                  here automatically once a 50% Square deposit is paid or locked.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-medium" style={{ color: "var(--ink-secondary)" }}>
                    <span
                      className="rounded-full px-2.5 py-1"
                      style={{ background: "var(--bg-inset)" }}
                    >
                      {weekendTally.pickupCount} Centerville{" "}
                      {weekendTally.pickupCount === 1 ? "pickup" : "pickups"}
                    </span>
                    <span
                      className="rounded-full px-2.5 py-1"
                      style={{ background: "var(--bg-inset)" }}
                    >
                      {weekendTally.deliveryCount}{" "}
                      {weekendTally.deliveryCount === 1 ? "delivery" : "deliveries"}
                    </span>
                  </div>

                  <div className="field-group">
                    {weekendTally.lines.map((line) => (
                      <div
                        className="field-row !flex-row items-center justify-between !py-2.5"
                        key={line.category}
                      >
                        <div>
                          <div className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                            {line.category}
                          </div>
                          <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                            {line.detail}
                          </div>
                        </div>
                        <span
                          className="mono-num rounded-full px-2.5 py-1 text-xs font-semibold"
                          style={{
                            background: "var(--brand-gold-soft)",
                            color: "var(--brand-gold-deep)",
                          }}
                        >
                          {line.countLabel}
                        </span>
                      </div>
                    ))}
                  </div>

                  {weekendTally.flavorBatches.length > 0 ? (
                    <div>
                      <div className="mb-1.5 text-xs font-medium" style={{ color: "var(--ink-secondary)" }}>
                        Mixer &amp; Filling Flavors
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {weekendTally.flavorBatches.map((batch) => (
                          <span
                            className="rounded-full px-2.5 py-1 text-xs font-medium"
                            key={batch.flavor}
                            style={{
                              background: "var(--bg-inset)",
                              border: "1px solid var(--hairline)",
                              color: "var(--ink-primary)",
                            }}
                          >
                            {batch.flavor}
                            {batch.count > 1 ? ` ×${batch.count}` : ""}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {/* Sync Square Button */}
          <button
            className="btn-soft"
            disabled={isSyncingSquare}
            onClick={handleSyncSquare}
            type="button"
          >
            <RefreshCw
              className={`h-4 w-4 ${isSyncingSquare ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            <span>{isSyncingSquare ? "Syncing Square…" : "Sync Square"}</span>
          </button>

          {/* Filter Chips */}
          <div
            aria-label="Quick ticket filters"
            className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1"
            role="group"
            style={{
              background: "var(--bg-well)",
              border: "1px solid var(--hairline)",
            }}
          >
            {(
              [
                { key: "all", label: "All" },
                { key: "needs-reply", label: "Missing details" },
                { key: "vip", label: "VIP" },
                { key: "delivery", label: "Delivery" },
              ] as const
            ).map((pill) => {
              const active = quickFilter === pill.key;
              return (
                <button
                  aria-pressed={active}
                  className="min-h-11 shrink-0 rounded-full px-3.5 text-sm font-medium transition-colors"
                  key={pill.key}
                  onClick={() => runViewTransition(() => setQuickFilter(pill.key))}
                  style={{
                    background: active ? "var(--bg-card)" : "transparent",
                    boxShadow: active ? "0 1px 3px rgba(31,25,20,0.08)" : "none",
                    color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                  }}
                  type="button"
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Search Input + Discreet Legacy Table Links */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[13.5rem] flex-1 sm:flex-initial">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
              strokeWidth={1.75}
              style={{ color: "var(--ink-muted)" }}
            />
            <input
              aria-label="Search clients, flavors, or order numbers"
              className="field-input !rounded-full !py-1.5 !pl-9 !pr-8"
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search client, flavor, date…"
              type="search"
              value={searchQuery}
            />
            {searchQuery ? (
              <button
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1"
                onClick={() => setSearchQuery("")}
                style={{ color: "var(--ink-muted)" }}
                type="button"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            ) : null}
          </div>

          <div
            className="hidden items-center gap-2 text-xs sm:inline-flex"
            style={{ color: "var(--ink-muted)" }}
          >
            <Link
              className="rounded-full px-2.5 py-1 transition-colors hover:underline"
              href="/admin/inquiries"
              style={{ color: "var(--ink-secondary)" }}
            >
              Inquiries table
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              className="rounded-full px-2.5 py-1 transition-colors hover:underline"
              href="/admin/orders"
              style={{ color: "var(--ink-secondary)" }}
            >
              Orders table
            </Link>
          </div>
        </div>
      </section>

      {/* Live Feedback Toast Banner */}
      {toastBanner ? (
        <div
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-sm font-medium"
          role="status"
          style={{
            background:
              toastBanner.tone === "positive"
                ? "var(--brand-sage-soft)"
                : toastBanner.tone === "warning"
                  ? "var(--brand-rose-soft)"
                  : "var(--brand-gold-soft)",
            border: "1px solid var(--hairline)",
            color: "var(--ink-primary)",
          }}
        >
          <div className="flex items-center gap-2">
            {toastBanner.tone === "warning" ? (
              <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            ) : (
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            )}
            <span>{toastBanner.message}</span>
          </div>
          <button
            aria-label="Dismiss notification"
            className="rounded-full p-1"
            onClick={() => setToastBanner(null)}
            type="button"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      ) : null}

      {initialData.loadError ? (
        <div
          className="flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm font-medium"
          role="alert"
          style={{
            background: "var(--brand-rose-soft)",
            border: "1px solid var(--hairline)",
            color: "var(--ink-primary)",
          }}
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{initialData.loadError}</span>
        </div>
      ) : null}

      {/* Unmatched Square Invoices ("Needs an order") */}
      {unmatchedInvoices.length > 0 ? (
        <details
          className="well-tray scroll-mt-20 space-y-2.5 !p-3.5"
          ref={unmatchedRef}
        >
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle
                className="h-4 w-4 shrink-0"
                strokeWidth={1.75}
                style={{ color: "var(--brand-gold-deep)" }}
              />
              <span className="studio-h3">
                Square Invoices — Needs an Order ({unmatchedInvoices.length})
              </span>
            </div>
            <span className="text-xs font-medium" style={{ color: "var(--ink-muted)" }}>
              Tap to open
            </span>
          </summary>

          <div className="grid gap-2.5 md:grid-cols-2">
            {unmatchedInvoices.map((inv) => {
              const isBusy = busyInvoice?.id === inv.invoiceId;
              const isCreating = isBusy && busyInvoice?.kind === "create";
              const orderTickets = tickets.filter((t) => t.kind === "order" && t.orderId);
              // Open inquiries (including ones marked Quoted) can be linked too:
              // they become a Quoted order priced from this invoice.
              const inquiryTickets = tickets.filter((t) => t.kind === "inquiry" && t.inquiryId);
              const dupWarning = duplicateWarningByInvoiceId[inv.invoiceId] ?? null;
              const selectedTarget =
                linkTargetByInvoiceId[inv.invoiceId] ??
                (inv.suggestedOrderId ? `ord:${inv.suggestedOrderId}` : "");
              const matchCall = matchByInvoiceId[inv.invoiceId] ?? { status: "idle" };
              return (
                <div
                  className="pass-card space-y-2.5 !p-3.5"
                  key={inv.invoiceId}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="studio-h3 truncate">{inv.customerName}</span>
                        <span
                          className="mono-num rounded-full px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            background: "var(--bg-inset)",
                            color: "var(--ink-secondary)",
                          }}
                        >
                          #{inv.invoiceNumber}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs" style={{ color: "var(--ink-secondary)" }}>
                        {inv.title}
                        {inv.eventDate ? ` · ${friendlyDate(inv.eventDate)}` : ""}
                      </p>
                      {inv.suggestedOrderSummary ? (
                        <p
                          className="mt-1 text-[11px] font-medium"
                          style={{ color: "var(--brand-gold-deep)" }}
                        >
                          Possible existing order: {inv.suggestedOrderSummary}
                        </p>
                      ) : null}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="mono-num text-sm font-semibold">
                        {formatMoney(inv.amountDollars)}
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {inv.completedDollars > 0
                          ? `${formatMoney(inv.completedDollars)} paid`
                          : squareStatusLabel(inv.status)}
                      </div>
                    </div>
                  </div>

                  {dupWarning ? (
                    <div
                      className="space-y-2 rounded-xl p-2.5 text-xs"
                      style={{
                        background: "var(--brand-rose-soft)",
                        border: "1px solid var(--hairline)",
                      }}
                    >
                      <p className="font-medium">
                        Matching order found: <strong>{dupWarning.summary}</strong>. Link instead of
                        creating a duplicate?
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          className="btn-soft font-semibold"
                          disabled={isBusy}
                          onClick={() => handleLinkSquareInvoice(inv, `ord:${dupWarning.orderId}`)}
                          type="button"
                        >
                          Link to Match
                        </button>
                        <button
                          className="btn-soft"
                          disabled={isBusy}
                          onClick={() => handleCreateOrderFromSquareInvoice(inv, true)}
                          type="button"
                        >
                          Create Separate Order Anyway
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    {orderTickets.length > 0 || inquiryTickets.length > 0 ? (
                      <div className="flex w-full min-w-0 items-center gap-1.5">
                        <select
                          aria-label={`Link Square invoice #${inv.invoiceNumber} to an order or inquiry`}
                          className="field-input"
                          onChange={(e) =>
                            setLinkTargetByInvoiceId((prev) => ({
                              ...prev,
                              [inv.invoiceId]: e.target.value,
                            }))
                          }
                          value={selectedTarget}
                        >
                          <option value="">Link to an order or inquiry…</option>
                          {orderTickets.length > 0 ? (
                            <optgroup label="Orders">
                              {orderTickets.map((ord) => (
                                <option key={ord.id} value={ord.id}>
                                  {ord.clientName} · {friendlyDate(ord.eventDate)} (
                                  {ord.totalAmount > 0 ? formatMoney(ord.totalAmount) : "no price yet"})
                                </option>
                              ))}
                            </optgroup>
                          ) : null}
                          {inquiryTickets.length > 0 ? (
                            <optgroup label="Inquiries (becomes a Quoted order)">
                              {inquiryTickets.map((inq) => (
                                <option key={inq.id} value={inq.id}>
                                  {inq.clientName} · {friendlyDate(inq.eventDate)} · {inq.itemConciseSummary}
                                </option>
                              ))}
                            </optgroup>
                          ) : null}
                        </select>
                        <button
                          className="btn-soft shrink-0 font-semibold"
                          disabled={isBusy || !selectedTarget}
                          onClick={() => handleLinkSquareInvoice(inv, selectedTarget)}
                          type="button"
                        >
                          Link
                        </button>
                      </div>
                    ) : null}

                    <button
                      className="btn-soft"
                      disabled={isBusy}
                      onClick={() => handleCreateOrderFromSquareInvoice(inv, false)}
                      type="button"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>{isCreating ? "Creating…" : "Create New Order"}</span>
                    </button>

                    {orderTickets.length > 0 || inquiryTickets.length > 0 ? (
                      <button
                        className="btn-soft"
                        disabled={isBusy || matchCall.status === "loading"}
                        onClick={() => handleSuggestMatch(inv)}
                        type="button"
                      >
                        <Sparkles aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                        <span>{matchCall.status === "loading" ? "Looking…" : "Suggest match"}</span>
                      </button>
                    ) : null}
                  </div>

                  {/* Suggestions only. Linking always takes Melissa's own tap. */}
                  <div aria-live="polite">
                    {matchCall.status === "error" ? (
                      <p className="text-sm font-medium" style={{ color: "var(--brand-rose-deep)" }}>
                        {matchCall.message}
                      </p>
                    ) : null}
                    {matchCall.status === "done" && matchCall.data.length === 0 ? (
                      <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                        No likely match found. Pick one from the list or create a new order.
                      </p>
                    ) : null}
                    {matchCall.status === "done" && matchCall.data.length > 0 ? (
                      <ul className="m-0 list-none space-y-2 p-0">
                        {matchCall.data.map((match) => {
                          const target = tickets.find((item) => item.id === match.id);
                          if (!target) {
                            return null;
                          }
                          return (
                            <li
                              className="space-y-2 rounded-xl p-3"
                              key={match.id}
                              style={{ background: "var(--bg-inset)", border: "1px solid var(--hairline)" }}
                            >
                              <div>
                                <div className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                                  {target.clientName} · {friendlyDate(target.eventDate)}
                                  {target.totalAmount > 0 ? ` · ${formatMoney(target.totalAmount)}` : ""}
                                </div>
                                <p className="mt-0.5 text-sm" style={{ color: "var(--ink-secondary)" }}>
                                  {match.reason}
                                </p>
                              </div>
                              <button
                                className="btn-soft w-full justify-center font-semibold sm:w-auto"
                                disabled={isBusy}
                                onClick={() => handleLinkSquareInvoice(inv, match.id)}
                                type="button"
                              >
                                Link to this {target.kind === "order" ? "order" : "inquiry"}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      ) : null}

      {/* Mobile Synced Stage Pills (<768px) */}
      <nav
        aria-label="Board stages"
        className="grid grid-cols-4 gap-1 rounded-full p-1 md:hidden"
        style={{
          background: "var(--bg-well)",
          border: "1px solid var(--hairline)",
        }}
      >
        {STUDIO_BOARD_STAGES.map((stage) => {
          const isActive = activeMobileStage === stage.key;
          const count = ticketsByStage[stage.key].length;
          return (
            <button
              aria-current={isActive ? "step" : undefined}
              className="flex min-h-11 min-w-0 flex-col items-center justify-center rounded-full px-1 py-1 text-sm font-semibold leading-tight transition-all"
              key={stage.key}
              onClick={() => handleSelectMobileStage(stage.key)}
              style={{
                background: isActive ? "var(--bg-card)" : "transparent",
                boxShadow: isActive ? "0 1px 3px rgba(31,25,20,0.08)" : "none",
                color: isActive ? "var(--ink-primary)" : "var(--ink-secondary)",
              }}
              type="button"
            >
              <span className="max-w-full truncate">{stage.shortLabel}</span>
              <span
                className={`mono-num px-1.5 text-xs ${flashStage === stage.key ? "stage-count-flash" : ""}`}
                style={{ color: isActive ? "var(--brand-gold-deep)" : "var(--ink-muted)" }}
              >
                {count}
              </span>
            </button>
          );
        })}
      </nav>

      {searchQuery && filteredTickets.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3" role="status" style={{ background: "var(--bg-inset)" }}>
          <span className="text-sm font-medium" style={{ color: "var(--ink-secondary)" }}>
            No matches.
          </span>
          <button className="btn-soft" onClick={() => setSearchQuery("")} type="button">
            Clear search
          </button>
        </div>
      ) : null}

      {/* 4 Recessed Stage Wells (Snap Scroller on Mobile, 2x2 on iPad, 4-Column on Desktop) */}
      <div
        className="stage-scroller md:grid md:grid-cols-2 md:gap-3.5 xl:grid-cols-4 items-start"
        onScroll={handleStageScroll}
        ref={scrollerRef}
      >
        {STUDIO_BOARD_STAGES.map((stage) => {
          const stageTickets = ticketsByStage[stage.key];

          return (
            <section
              aria-label={`${stage.label} stage`}
              className="well-tray flex flex-col gap-2.5"
              key={stage.key}
              ref={(node) => {
                stageRefs.current[stage.key] = node;
              }}
            >
              <header className="flex items-center justify-between px-2 pt-1">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="studio-h3">{stage.label}</h2>
                    <span
                      className={`mono-num inline-flex min-w-[1.5rem] items-center justify-center rounded-full px-2 py-0.5 text-xs font-semibold ${
                        flashStage === stage.key ? "stage-count-flash" : ""
                      }`}
                      style={{
                        background: "var(--bg-card)",
                        border: "1px solid var(--hairline)",
                        color: "var(--ink-secondary)",
                      }}
                    >
                      {stageTickets.length}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm" style={{ color: "var(--ink-secondary)" }}>
                    {stage.description}
                  </p>
                </div>
              </header>

              {stageTickets.length === 0 ? (
                <div
                  className="flex min-h-[8.5rem] flex-col items-center justify-center rounded-2xl px-4 py-6 text-center"
                  style={{
                    background: "var(--bg-inset)",
                    border: "1px dashed var(--hairline-strong)",
                  }}
                >
                  <p className="text-sm font-medium" style={{ color: "var(--ink-secondary)" }}>
                    {searchQuery ? "No matches." : "You're all caught up."}
                  </p>
                  <p className="mt-1 text-xs" style={{ color: "var(--ink-muted)" }}>
                    {stage.key === "inquiries"
                      ? "New website requests land here automatically."
                      : stage.key === "quoted"
                        ? "Price any inquiry to create a Square draft."
                        : stage.key === "baking"
                          ? "Paid 50% Square deposits lock onto Baking."
                          : "Completed pickups appear here for review follow-up."}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {stageTickets.map((ticket) => (
                    <OrderPassCard
                      isAdvancing={advancingTicketId === ticket.id}
                      key={ticket.id}
                      onAdvance={handleOneTapAdvance}
                      onDismissPickedUp={handleDismissPickedUpCard}
                      onOpen={openInspector}
                      ticket={ticket}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Mobile Legacy Table Links Footer */}
      <div
        className="flex items-center justify-center gap-3 pt-1 text-xs sm:hidden"
        style={{ color: "var(--ink-muted)" }}
      >
        <Link className="underline" href="/admin/inquiries">
          All inquiries list
        </Link>
        <span aria-hidden="true">·</span>
        <Link className="underline" href="/admin/orders">
          All orders list
        </Link>
      </div>

      {/* Stage-move toast: sits above the bottom dock so a card that slid off screen is still accounted for. */}
      <div aria-live="polite" className="board-move-toast" role="status">
        {moveToast ? (
          <div
            className="pointer-events-auto flex items-center justify-between gap-3 rounded-2xl py-2 pl-4 pr-2 text-sm font-medium"
            style={{
              background: "var(--ink-primary)",
              boxShadow: "var(--shadow-dock)",
              color: "var(--bg-canvas)",
            }}
          >
            <span className="flex min-w-0 items-center gap-2 py-1.5">
              {moveToast.tone === "warning" ? (
                <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              ) : (
                <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              )}
              <span className="min-w-0 break-words">{moveToast.message}</span>
            </span>
            {moveToast.undo ? (
              <button
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold"
                disabled={isUndoing}
                onClick={handleUndoMove}
                style={{ background: "var(--bg-canvas)", color: "var(--ink-primary)" }}
                type="button"
              >
                <RotateCcw aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                <span>{isUndoing ? "Undoing…" : "Undo"}</span>
              </button>
            ) : (
              <button
                aria-label="Dismiss"
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full"
                onClick={() => setMoveToast(null)}
                type="button"
              >
                <X aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
              </button>
            )}
          </div>
        ) : null}
      </div>

      {/* Native <dialog closedby="any"> Ticket Inspector Sheet */}
      <TicketInspectorDialog
        activeTab={activeTab}
        allOrderTickets={tickets.filter((item) => item.kind === "order" && item.orderId)}
        key={selectedTicket?.id ?? "closed-inspector"}
        onChangeTab={(tab) => {
          setSheetStatus(null);
          runViewTransition(() => setActiveTab(tab));
        }}
        onClose={() => {
          setSheetStatus(null);
          setSelectedTicketId(null);
        }}
        onEdit={() => setSheetStatus((current) => (current?.tone === "positive" ? null : current))}
        onMoved={(movedTicket, target, paid) =>
          target === "cleared" ? announceCleared(movedTicket) : announceMove(movedTicket, target, paid)
        }
        onNotify={(message, tone = "positive") => {
          // The sheet is a modal: the Board toast sits behind it, so the sheet
          // shows the same message itself. The toast still covers actions that close it.
          setToastBanner({ message, tone });
          setSheetStatus({ message, tone });
          router.refresh();
        }}
        onRemoveTicket={(ticketId) => {
          runViewTransition(() => {
            setTickets((current) => current.filter((item) => item.id !== ticketId));
          });
        }}
        onToggleReviewedLocal={(ticketId, reviewed) => {
          setTickets((current) =>
            current.map((item) =>
              item.id === ticketId ? { ...item, hasLeftReview: reviewed } : item,
            ),
          );
        }}
        recipePresets={initialData.recipePresets ?? STUDIO_RECIPE_PRESETS}
        sheetStatus={sheetStatus}
        squareConfigured={initialData.squareConfigured}
        ticket={selectedTicket}
      />
    </div>
  );
}

function OrderPassCard({
  isAdvancing,
  onAdvance,
  onDismissPickedUp,
  onOpen,
  ticket,
}: {
  isAdvancing: boolean;
  onAdvance: (event: ReactMouseEvent<HTMLButtonElement>, ticket: StudioBoardTicket) => void;
  onDismissPickedUp: (event: ReactMouseEvent<HTMLButtonElement>, ticket: StudioBoardTicket) => void;
  onOpen: (ticket: StudioBoardTicket, defaultTab?: InspectorTabKey) => void;
  ticket: StudioBoardTicket;
}) {
  const missingCount = ticket.intakeReview.missingFlags.length;
  const showMissingAlert =
    missingCount > 0 && (ticket.stage === "inquiries" || ticket.stage === "quoted");

  // Before a price is set, an inquiry's total is only the website estimate: say so.
  const isPriced = !ticket.lockBakingBlockers.includes("Quote needed") && ticket.totalAmount > 0;
  const priceHeadline = isPriced
    ? formatMoney(ticket.totalAmount)
    : ticket.estimatedRangeLabel ?? "Quote needed";

  const paymentSublabel = !isPriced
    ? ticket.estimatedRangeLabel
      ? "Estimate"
      : ticket.relativeDateLabel
    : ticket.paymentStatus === "paid"
      ? "Paid in full"
      : ticket.paymentStatus === "deposit-paid"
        ? `50% paid · ${formatMoney(ticket.balanceDueAmount)} left`
        : ticket.isPartialDeposit
          ? `${formatMoney(ticket.totalPaidAmount)} partial (< deposit)`
          : ticket.squareStatus === "DRAFT"
            ? "Square draft ready"
            : ticket.stage === "quoted"
              ? "Awaiting deposit"
              : ticket.relativeDateLabel;

  const isSoon = ticket.relativeDateLabel === "Today" || ticket.relativeDateLabel === "Tomorrow";

  return (
    <article
      aria-label={`${ticket.clientName}, ${ticket.eventType}, ${friendlyDate(ticket.eventDate)}`}
      className="pass-card interactive-pass flex flex-col gap-3 !p-3.5"
      onClick={() => onOpen(ticket)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(ticket);
        }
      }}
      role="button"
      tabIndex={0}
    >
      {/* Top Row: Stacked Date Tile + Client & Occasion + Square Radial Ring */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          {/* Apple-Wallet Stacked Date Tile */}
          <div
            className="flex min-h-12 min-w-12 shrink-0 flex-col items-center justify-center rounded-xl px-1.5 py-1"
            style={{
              background: isSoon ? "var(--brand-gold-soft)" : "var(--bg-inset)",
              border: "1px solid var(--hairline)",
            }}
          >
            <span
              className="mono-num text-[10px] font-semibold leading-none"
              style={{ color: "var(--brand-gold-deep)" }}
            >
              {ticket.dateBadgeMonth}
            </span>
            <span
              className="mono-num mt-0.5 text-base font-bold leading-none"
              style={{ color: "var(--ink-primary)" }}
            >
              {ticket.dateBadgeDay}
            </span>
            {isSoon ? (
              <span
                className="mt-1 text-xs font-bold leading-none"
                style={{ color: "var(--brand-gold-deep)" }}
              >
                {ticket.relativeDateLabel}
              </span>
            ) : null}
          </div>

          <div className="min-w-0">
            <h3 className="studio-h3 truncate">{ticket.clientName}</h3>
            <div
              className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs"
              style={{ color: "var(--ink-secondary)" }}
            >
              <span>{ticket.eventType}</span>
              <span className="inline-flex items-center gap-1">
                {ticket.fulfillmentMethod === "delivery" ? (
                  <Truck className="h-3 w-3" strokeWidth={1.75} />
                ) : (
                  <MapPin className="h-3 w-3" strokeWidth={1.75} />
                )}
                {ticket.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup"}
                {ticket.timeWindow ? ` ${ticket.timeWindow}` : ""}
              </span>
            </div>
          </div>
        </div>

        {/* Square Radial Progress + Tabular Price */}
        <div className="flex shrink-0 items-center gap-2 text-right">
          <div>
            <div
              className="mono-num text-sm font-semibold leading-tight"
              style={{ color: "var(--ink-primary)" }}
            >
              {priceHeadline}
            </div>
            <div
              className="tabular text-[11px] leading-tight"
              style={{
                color: ticket.isPartialDeposit
                  ? "var(--brand-rose-deep)"
                  : ticket.paymentStatus === "paid"
                    ? "var(--brand-sage)"
                    : "var(--ink-muted)",
              }}
            >
              {paymentSublabel}
            </div>
          </div>
          <SquareRadialRing
            isPartialDeposit={ticket.isPartialDeposit}
            percent={ticket.squareProgressPercent}
          />
        </div>
      </div>

      {/* Item & Flavor Concise Line */}
      <div
        className="rounded-xl px-2.5 py-2 text-xs leading-relaxed"
        style={{
          background: "var(--bg-inset)",
          color: "var(--ink-primary)",
        }}
      >
        <div className="line-clamp-2 font-medium">{ticket.itemConciseSummary}</div>
        {ticket.flavorSummary ? (
          <div className="mt-0.5 truncate" style={{ color: "var(--ink-secondary)" }}>
            Flavor: {ticket.flavorSummary}
          </div>
        ) : null}
      </div>

      {/* Contextual Badges: Returning VIP · Missing Details · Skylight Sync */}
      <div className="flex flex-wrap items-center gap-1.5">
        {ticket.vip.isReturningVip ? (
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
            style={{
              background: "var(--brand-gold-soft)",
              color: "var(--brand-gold-deep)",
            }}
          >
            <Award className="h-3 w-3" strokeWidth={1.75} />
            <span>VIP · {ticket.vip.badgeLabel}</span>
          </span>
        ) : null}

        {ticket.request.allergyNotes && ticket.stage !== "picked-up" ? (
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
            style={{
              background: "var(--brand-rose-soft)",
              color: "var(--brand-rose-deep)",
            }}
            title={ticket.request.allergyNotes}
          >
            <AlertCircle className="h-3 w-3" strokeWidth={1.75} />
            <span>Allergy note</span>
          </span>
        ) : null}

        {ticket.squareSyncNeedsReview ? (
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
            style={{
              background: "var(--brand-rose-soft)",
              color: "var(--brand-rose-deep)",
            }}
            title={
              ticket.squareSyncReviewReason ??
              "Automatic Square sync paused on refunded order — verify payments manually."
            }
          >
            <AlertCircle className="h-3 w-3" strokeWidth={1.75} />
            <span>Needs Square review</span>
          </span>
        ) : null}

        {showMissingAlert ? (
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
            style={{
              background: "var(--brand-rose-soft)",
              color: "var(--brand-rose-deep)",
            }}
          >
            <AlertCircle className="h-3 w-3" strokeWidth={1.75} />
            <span>
              {missingCount === 1
                ? ticket.intakeReview.missingFlags[0]
                : `${missingCount} details needed`}
            </span>
          </span>
        ) : null}

        {(ticket.stage === "baking" || ticket.stage === "quoted") ? (
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
            style={{
              background:
                ticket.skylightStatus === "synced"
                  ? "var(--brand-sage-soft)"
                  : ticket.skylightStatus === "fuzzy_match"
                    ? "var(--brand-gold-soft)"
                    : "var(--bg-inset)",
              color:
                ticket.skylightStatus === "synced"
                  ? "var(--brand-sage)"
                  : ticket.skylightStatus === "fuzzy_match"
                    ? "var(--brand-gold-deep)"
                    : "var(--ink-muted)",
            }}
          >
            {ticket.skylightStatus === "synced" ? (
              <CalendarCheck2 className="h-3 w-3" strokeWidth={1.75} />
            ) : (
              <CalendarClock className="h-3 w-3" strokeWidth={1.75} />
            )}
            <span>{ticket.skylightLabel}</span>
          </span>
        ) : null}

        {ticket.squareInvoiceNumber ? (
          <span
            className="mono-num inline-flex items-center rounded-full px-2 py-0.5 text-[11px]"
            style={{
              background: "var(--bg-inset)",
              color: "var(--ink-secondary)",
            }}
          >
            Sq #{ticket.squareInvoiceNumber}
          </span>
        ) : null}

        {ticket.kind === "order" && ticket.orderKind !== "main" ? (
          <span
            className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize"
            style={{
              background: "var(--brand-gold-soft)",
              color: "var(--brand-gold-deep)",
            }}
          >
            {ticket.orderKind}
          </span>
        ) : null}

        {ticket.appliedCreditsTotal > 0 ? (
          <span
            className="mono-num inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
            style={{
              background: "var(--brand-sage-soft)",
              color: "var(--brand-sage)",
            }}
          >
            −{formatMoney(ticket.appliedCreditsTotal)} credit
          </span>
        ) : null}

        {ticket.rentalItem && !ticket.rentalReturned ? (
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
            style={{
              background: ticket.isRentalOverdue
                ? "var(--brand-rose-soft)"
                : "var(--brand-gold-soft)",
              color: ticket.isRentalOverdue
                ? "var(--brand-rose-deep)"
                : "var(--brand-gold-deep)",
            }}
          >
            <AlertCircle className="h-3 w-3" strokeWidth={1.75} />
            <span>
              {ticket.isRentalOverdue
                ? `Rental overdue (${ticket.rentalReturnBy})`
                : `Rental out${ticket.rentalReturnBy ? ` · due ${ticket.rentalReturnBy}` : ""}`}
            </span>
          </span>
        ) : null}
      </div>

      {/* Bottom Pass Footer: Relative Date / Review Prompt + 1-Tap Stage Advance */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 pt-2"
        style={{ borderTop: "1px solid var(--hairline)" }}
      >
        <span className="text-xs font-medium" style={{ color: "var(--ink-muted)" }}>
          {ticket.stage === "picked-up"
            ? ticket.hasLeftReview
              ? "5★ Review Linked"
              : "Ready for review ask"
            : ticket.relativeDateLabel}
        </span>

        {ticketNeedsPrice(ticket) ? (
          // No "Quoted" without a price: go set one instead.
          <button
            className="inline-flex min-h-11 items-center gap-1 rounded-full px-4 text-sm font-semibold transition-transform active:scale-95"
            onClick={(event) => {
              event.stopPropagation();
              onOpen(ticket, "square");
            }}
            style={{
              background: "var(--brand-gold-soft)",
              border: "1px solid var(--hairline)",
              color: "var(--brand-gold-deep)",
            }}
            type="button"
          >
            <span>Set price</span>
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        ) : ticket.nextStage && ticket.nextStageActionLabel ? (
          ticket.nextStage === "baking" && ticket.lockBakingBlockers.length > 0 ? (
            <button
              className="inline-flex min-h-11 items-center gap-1 rounded-full px-4 text-sm font-semibold transition-transform active:scale-95"
              onClick={(event) => {
                event.stopPropagation();
                onOpen(
                  ticket,
                  ticket.lockBakingBlockers[0] === "Quote needed" ? "square" : "edit",
                );
              }}
              style={{
                background: "var(--brand-rose-soft)",
                border: "1px solid var(--hairline)",
                color: "var(--brand-rose-deep)",
              }}
              title={`Fix before locking Baking: ${ticket.lockBakingBlockers.join(", ")}`}
              type="button"
            >
              <AlertCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{ticket.lockBakingBlockers[0]}</span>
            </button>
          ) : (
            <button
              className="inline-flex min-h-11 items-center gap-1 rounded-full px-4 text-sm font-semibold transition-transform active:scale-95"
              disabled={isAdvancing}
              onClick={(event) => onAdvance(event, ticket)}
              style={{
                background:
                  ticket.nextStage === "baking"
                    ? "var(--brand-gold-soft)"
                    : "var(--bg-inset)",
                border: "1px solid var(--hairline)",
                color:
                  ticket.nextStage === "baking"
                    ? "var(--brand-gold-deep)"
                    : "var(--ink-primary)",
              }}
              type="button"
            >
              <span>{isAdvancing ? "Moving…" : ticket.nextStageActionLabel}</span>
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          )
        ) : ticket.stage === "picked-up" ? (
          <div className="flex items-center gap-1.5">
            {!ticket.hasLeftReview && ticket.reviewSmsHref ? (
              <a
                className="inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-sm font-semibold"
                href={ticket.reviewSmsHref}
                onClick={(event) => event.stopPropagation()}
                style={{
                  background: "var(--brand-gold-soft)",
                  color: "var(--brand-gold-deep)",
                }}
              >
                <Star className="h-3 w-3" strokeWidth={1.75} />
                <span>Review Text</span>
              </a>
            ) : null}
            {ticket.orderId ? (
              <button
                aria-label={`Clear ${ticket.clientName} from Board`}
                className="inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-sm font-semibold transition-transform active:scale-95"
                disabled={isAdvancing}
                onClick={(event) => onDismissPickedUp(event, ticket)}
                style={{
                  background: "var(--bg-inset)",
                  border: "1px solid var(--hairline)",
                  color: "var(--ink-secondary)",
                }}
                title="Clear from Board (order stays saved in Client Book)"
                type="button"
              >
                <Archive className="h-3 w-3" strokeWidth={1.75} />
                <span>{isAdvancing ? "Clearing…" : "Clear"}</span>
              </button>
            ) : null}
          </div>
        ) : (
          <span
            className="inline-flex items-center gap-1 text-xs font-medium"
            style={{ color: "var(--brand-sage)" }}
          >
            <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Complete</span>
          </span>
        )}
      </div>
    </article>
  );
}

type ItemDraft = {
  designNotes: string;
  flavorNotes: string;
  id: string;
  label: string;
};

/** Textarea that grows with its content so long customer notes are never clipped. */
function AutoGrowTextarea({
  className,
  minRows = 2,
  onKeyDown,
  singleLine = false,
  style,
  value,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "rows" | "value"> & {
  minRows?: number;
  singleLine?: boolean;
  value: string;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);

  return (
    <textarea
      {...rest}
      className={className}
      onKeyDown={(event) => {
        if (singleLine && event.key === "Enter") {
          event.preventDefault();
        }
        onKeyDown?.(event);
      }}
      ref={ref}
      rows={minRows}
      style={{ ...style, overflow: "hidden", resize: "none" }}
      value={value}
    />
  );
}

/** "Sat, Dec 19 · Tomorrow"; tolerates an empty or non-ISO date from older rows. */
function friendlyDate(dateKey: string, status?: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? formatFriendlyDate(dateKey, undefined, status) : dateKey || "Date not set";
}

const SQUARE_STATUS_LABELS: Record<string, string> = {
  CANCELED: "Cancelled",
  DRAFT: "Draft",
  FAILED: "Payment failed",
  PAID: "Paid",
  PARTIALLY_PAID: "Part paid",
  PARTIALLY_REFUNDED: "Part refunded",
  PAYMENT_PENDING: "Payment pending",
  REFUNDED: "Refunded",
  SCHEDULED: "Scheduled",
  UNPAID: "Sent, not paid",
};

function squareStatusLabel(status: string | null | undefined): string {
  return status ? (SQUARE_STATUS_LABELS[status.toUpperCase()] ?? "Sent") : "";
}

function formatSubmittedAt(iso: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZone: "America/Denver",
    year: "numeric",
  }).format(date);
}

function formatPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const local = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (local.length === 10) {
    return `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
  }
  return phone;
}

function describePreferredContact(preference: StudioBoardTicket["preferredContact"]): string {
  switch (preference) {
    case "text":
      return "Text message";
    case "phone":
      return "Phone call";
    case "email":
      return "Email";
    default:
      return preference;
  }
}

function normalizeInstagramHandle(raw: string | null): string | null {
  if (!raw) {
    return null;
  }
  const handle = raw
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(handle) ? handle : null;
}

/** "round" → "Round", "semi-naked" → "Semi naked" for stored option codes. */
function formatOptionLabel(value: string | null): string | null {
  const clean = value?.trim().replace(/[-_]+/g, " ");
  return clean ? `${clean.charAt(0).toUpperCase()}${clean.slice(1)}` : null;
}

function shortLinkLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    const label = `${parsed.hostname.replace(/^www\./, "")}${path}`;
    return label.length > 44 ? `${label.slice(0, 43)}…` : label;
  } catch {
    return url;
  }
}

function SheetSection({
  action,
  children,
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  title: string;
}) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <h3
          className="text-xs font-semibold uppercase tracking-[0.08em]"
          style={{ color: "var(--ink-secondary)" }}
        >
          {title}
        </h3>
        {action}
      </div>
      <div
        className="divide-y divide-[color:var(--hairline)] rounded-2xl px-4"
        style={{ background: "var(--bg-inset)", border: "1px solid var(--hairline)" }}
      >
        {children}
      </div>
    </section>
  );
}

function DetailRow({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="grid grid-cols-[5.75rem_minmax(0,1fr)] gap-3 py-3">
      <dt className="pt-px text-[13px] font-medium" style={{ color: "var(--ink-secondary)" }}>
        {label}
      </dt>
      <dd
        className="m-0 whitespace-pre-wrap break-words text-[15px] leading-relaxed"
        style={{ color: "var(--ink-primary)" }}
      >
        {children}
      </dd>
    </div>
  );
}

function ItemNote({ label, value }: { label: string; value: string | null }) {
  if (!value?.trim()) {
    return null;
  }
  return (
    <div>
      <div className="text-xs font-medium" style={{ color: "var(--ink-secondary)" }}>
        {label}
      </div>
      <p
        className="mt-0.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed"
        style={{ color: "var(--ink-primary)" }}
      >
        {value.trim()}
      </p>
    </div>
  );
}

/** Baking order with a balance: pick how they paid, one tap records it and marks the order picked up. */
function PickupPayPanel({
  disabled,
  onDone,
  ticket,
}: {
  disabled?: boolean;
  onDone: (paid: PickupPaid | undefined) => void;
  ticket: StudioBoardTicket;
}) {
  const offer = getPickupPayOffer(ticket);
  const [method, setMethod] = useState<PickupPayMethod | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, startSaving] = useTransition();

  if (!offer || !ticket.orderId) {
    return null;
  }
  const orderId = ticket.orderId;
  const methodLabel = PICKUP_PAY_METHODS.find((option) => option.value === method)?.label;

  const confirm = () => {
    if (!method) return;
    setError(null);
    startSaving(async () => {
      const result = await payBalanceAndPickUpAction({ method, orderId }).catch(() => ({
        message: "That didn't go through. Check your connection and try again.",
        ok: false as const,
        paymentId: undefined,
      }));
      if (result.ok && result.paymentId) {
        onDone({ message: `${offer.label.replace(" at pickup", "")} by ${methodLabel}`, orderId, paymentId: result.paymentId });
      } else if (result.ok) {
        onDone(undefined); // already paid in full: a plain move
      } else {
        setError(result.message);
      }
    });
  };

  return (
    <div className="space-y-2 rounded-2xl p-3" style={{ background: "var(--bg-canvas)", border: "1px solid var(--hairline)" }}>
      <p className="text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
        {offer.label}? How did they pay?
      </p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How they paid">
        {PICKUP_PAY_METHODS.map((option) => (
          <button
            aria-checked={method === option.value}
            className="btn-soft"
            disabled={disabled || isSaving}
            key={option.value}
            onClick={() => setMethod(option.value)}
            role="radio"
            style={method === option.value ? { background: "var(--ink-primary)", color: "var(--bg-canvas)" } : undefined}
            type="button"
          >
            {option.label}
          </button>
        ))}
      </div>
      <button className="btn-island" disabled={!method || disabled || isSaving} onClick={confirm} type="button">
        <span className="btn-island-circle">
          <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
        </span>
        <span>
          {isSaving
            ? "Saving…"
            : method
              ? `${offer.label.replace(" at pickup", "")} by ${methodLabel} · mark ${ticket.fulfillmentMethod === "delivery" ? "delivered" : "picked up"}`
              : "Pick how they paid"}
        </span>
      </button>
      {error ? (
        <p className="text-sm font-medium" role="alert" style={{ color: "var(--brand-rose-deep)" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

function NextStepCard({
  actionLabel,
  children,
  detail,
  disabled,
  href,
  onAction,
  title,
  tone,
}: {
  actionLabel?: string;
  children?: ReactNode;
  detail?: string;
  disabled?: boolean;
  href?: string;
  onAction?: () => void;
  title: string;
  tone: "action" | "waiting" | "done";
}) {
  return (
    <section
      aria-label="Next step"
      className="space-y-3 rounded-2xl p-4"
      style={{
        background:
          tone === "action"
            ? "var(--brand-gold-soft)"
            : tone === "done"
              ? "var(--brand-sage-soft)"
              : "var(--bg-inset)",
        border: "1px solid var(--hairline)",
      }}
    >
      <div>
        <div
          className="text-xs font-semibold uppercase tracking-[0.08em]"
          style={{ color: tone === "done" ? "var(--brand-sage)" : "var(--brand-gold-deep)" }}
        >
          Next step
        </div>
        <p className="studio-h3 mt-1">{title}</p>
        {detail ? (
          <p className="mt-0.5 text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            {detail}
          </p>
        ) : null}
      </div>
      {children}
      {actionLabel && href ? (
        <a className="btn-island" href={href} rel="noreferrer" target="_blank">
          <span className="btn-island-circle">
            <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
          </span>
          <span>{actionLabel}</span>
        </a>
      ) : actionLabel && onAction ? (
        <button className="btn-island" disabled={disabled} onClick={onAction} type="button">
          <span className="btn-island-circle">
            <ArrowRight className="h-4 w-4" strokeWidth={2} />
          </span>
          <span>{actionLabel}</span>
        </button>
      ) : null}
    </section>
  );
}

function TicketInspectorDialog({
  activeTab,
  allOrderTickets,
  onChangeTab,
  onClose,
  onEdit,
  onMoved,
  onNotify,
  onRemoveTicket,
  onToggleReviewedLocal,
  recipePresets,
  sheetStatus,
  squareConfigured,
  ticket,
}: {
  activeTab: InspectorTabKey;
  allOrderTickets: StudioBoardTicket[];
  onChangeTab: (tab: InspectorTabKey) => void;
  onClose: () => void;
  /** Any typed edit: a stale "Saved" line should not sit over unsaved changes. */
  onEdit: () => void;
  /** Successful stage move or Clear: the Board shows the 8s Undo toast once the sheet closes. */
  onMoved: (ticket: StudioBoardTicket, target: StudioBoardStage | "cleared", paid?: PickupPaid) => void;
  onNotify: (message: string, tone?: NoticeTone) => void;
  onRemoveTicket: (ticketId: string) => void;
  onToggleReviewedLocal: (ticketId: string, reviewed: boolean) => void;
  recipePresets: ReadonlyArray<StudioRecipePreset>;
  sheetStatus: SheetStatus | null;
  squareConfigured: boolean;
  ticket: StudioBoardTicket | null;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  // Editable fields (Edit tab). Customer-given time and venue prefill empty fields.
  const [clientName, setClientName] = useState(ticket?.clientName ?? "");
  const [clientPhone, setClientPhone] = useState(ticket?.clientPhone ?? "");
  const [clientEmail, setClientEmail] = useState(ticket?.clientEmail ?? "");
  const [contactUpdateScope, setContactUpdateScope] = useState<
    "order_only" | "customer_everywhere"
  >("customer_everywhere");
  const [eventDate, setEventDate] = useState(ticket?.eventDate ?? "");
  const [eventType, setEventType] = useState(ticket?.eventType ?? "");
  const [fulfillmentMethod, setFulfillmentMethod] = useState<"pickup" | "delivery">(
    ticket?.fulfillmentMethod ?? "pickup",
  );
  const [timeWindow, setTimeWindow] = useState(
    ticket?.timeWindow || ticket?.request.requestedTimeWindow || "",
  );
  const [venueName, setVenueName] = useState(ticket?.venueName ?? "");
  const [venueAddress, setVenueAddress] = useState(
    ticket?.venueAddress ||
      (ticket && ticket.fulfillmentMethod === "delivery" && !ticket.venueName
        ? ticket.request.requestedVenue
        : "") ||
      "",
  );
  const [itemDrafts, setItemDrafts] = useState<ItemDraft[]>(() =>
    (ticket?.items ?? []).map((item) => ({
      designNotes: item.designNotes ?? "",
      flavorNotes: item.flavorNotes ?? "",
      id: item.id,
      label: item.label,
    })),
  );
  const [summaryLabel, setSummaryLabel] = useState(ticket?.itemConciseSummary ?? "");
  const [kitchenNotes, setKitchenNotes] = useState(ticket?.kitchenNotes ?? "");
  const [rentalItem, setRentalItem] = useState(ticket?.rentalItem ?? "");
  const [rentalDepositInput, setRentalDepositInput] = useState(
    ticket && ticket.rentalDepositAmount > 0 ? String(ticket.rentalDepositAmount) : "",
  );
  const [rentalReturnBy, setRentalReturnBy] = useState(ticket?.rentalReturnBy ?? "");
  const [rentalReturned, setRentalReturned] = useState(Boolean(ticket?.rentalReturned));

  // Square & Quick Price fields
  const [totalInput, setTotalInput] = useState(
    ticket && ticket.totalAmount > 0 ? String(ticket.totalAmount) : "",
  );
  const [depositInput, setDepositInput] = useState(
    ticket && ticket.depositDueAmount > 0 ? String(ticket.depositDueAmount) : "",
  );
  const [depositManuallyEdited, setDepositManuallyEdited] = useState(false);
  const [copiedSquareText, setCopiedSquareText] = useState(false);

  // Client & Reply fields
  const [replyDraft, setReplyDraft, clearReplyDraft] = useSessionDraft(
    ticket ? `board-reply:${ticket.id}` : null,
    ticket?.intakeReview.smsDraft ?? "",
  );
  const [emailSubject, setEmailSubject] = useState(ticket?.intakeReview.emailSubject ?? "");
  const [reviewDraft, setReviewDraft] = useState(ticket?.reviewSmsDraft ?? "");
  const [copiedReply, setCopiedReply] = useState(false);

  // On-demand AI helpers. Both wait for a tap; neither sends or saves anything.
  const [gapCheck, setGapCheck] = useState<AiCall<string[]>>(() => {
    const cached = ticket ? aiGapsCache.get(ticket.id) : undefined;
    return cached ? { data: cached, status: "done" } : { status: "idle" };
  });
  const [draftCall, setDraftCall] = useState<AiCall<string>>({ status: "idle" });
  const [draftBeforeAi, setDraftBeforeAi] = useState<string | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [closeReason, setCloseReason] = useState<StudioCloseReason>("no_response");
  const [depositDisposition, setDepositDisposition] = useState<"keep" | "refund">("keep");
  const [cancelSquareOnClose, setCancelSquareOnClose] = useState(
    Boolean(squareConfigured && ticket?.squareInvoiceNumber),
  );
  const [confirmingCompleteBalance, setConfirmingCompleteBalance] = useState(false);

  // Linked Tasting / Rental order creation & tasting credit fields
  const [linkedOrderKind, setLinkedOrderKind] = useState<"tasting" | "rental" | "other">("tasting");
  const [linkedOrderLabel, setLinkedOrderLabel] = useState("Cake Tasting Box");
  const [linkedOrderAmount, setLinkedOrderAmount] = useState("20");
  const [linkedOrderDate, setLinkedOrderDate] = useState(ticket?.eventDate ?? "");
  const [creditTargetId, setCreditTargetId] = useState(ticket?.creditTowardOrderId ?? "");
  const [creditAmountInput, setCreditAmountInput] = useState(
    ticket && ticket.creditAmount > 0
      ? String(ticket.creditAmount)
      : ticket && (ticket.totalPaidAmount > 0 || ticket.totalAmount > 0)
        ? String(ticket.totalPaidAmount || ticket.totalAmount)
        : "",
  );

  const [isPending, startTransition] = useTransition();
  // Which button started the shared transition, so only that one says "Saving…".
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const isBusy = (action: string) => isPending && pendingAction === action;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (ticket) {
      if (!dialog.open) {
        dialog.showModal();
      }
      document.querySelector(".floating-dock-wrap")?.setAttribute("data-suppressed", "true");
    } else if (dialog.open) {
      dialog.close();
      document.querySelector(".floating-dock-wrap")?.removeAttribute("data-suppressed");
    }

    return () => {
      document.querySelector(".floating-dock-wrap")?.removeAttribute("data-suppressed");
    };
  }, [ticket]);

  if (!ticket) {
    return null;
  }

  const parsedTotal = Number(totalInput.replace(/[$,\s]/g, "")) || 0;
  const parsedDeposit = depositManuallyEdited
    ? Math.min(Number(depositInput.replace(/[$,\s]/g, "")) || 0, parsedTotal)
    : roundMoney(parsedTotal * 0.5);
  const computedBalance = Math.max(roundMoney(parsedTotal - parsedDeposit), 0);

  const request = ticket.request;
  const firstName = ticket.clientName.trim().split(/\s+/)[0] || "the client";
  const isDelivery = ticket.fulfillmentMethod === "delivery";
  const fulfillmentWord = isDelivery ? "Delivery" : "Pickup";
  const hasQuote = !ticket.lockBakingBlockers.includes("Quote needed");
  const depositCovered =
    ticket.paymentStatus === "deposit-paid" || ticket.paymentStatus === "paid";
  const needsTimeConfirmed = !ticket.timeWindow.trim() && Boolean(request.requestedTimeWindow);
  const venueFromWebsiteOnly =
    isDelivery && !ticket.venueAddress.trim() && !ticket.venueName.trim() && Boolean(request.requestedVenue);
  const displayVenueAddress = ticket.venueAddress || (venueFromWebsiteOnly ? request.requestedVenue : "");
  const instagramHandle = normalizeInstagramHandle(request.instagramHandle);
  const submittedLabel = formatSubmittedAt(request.submittedAt);
  const missingSummary = ticket.intakeReview.missingFlags
    .map((flag) => flag.replace(/ needed$/i, "").toLowerCase())
    .join(", ");
  const otherBakingBlockers = ticket.lockBakingBlockers.filter(
    (blocker) => blocker !== "Quote needed",
  );

  function handleTotalChange(nextValue: string) {
    setTotalInput(nextValue);
    if (!depositManuallyEdited) {
      const numeric = Number(nextValue.replace(/[$,\s]/g, "")) || 0;
      setDepositInput(numeric > 0 ? String(roundMoney(numeric * 0.5)) : "");
    }
  }

  function updateItemDraft(itemId: string, patch: Partial<ItemDraft>) {
    setItemDrafts((current) =>
      current.map((draft) => (draft.id === itemId ? { ...draft, ...patch } : draft)),
    );
  }

  // Safari backdrop click light-dismiss fallback (when clicking ::backdrop directly on <dialog>)
  function handleDialogBackdropClick(event: ReactMouseEvent<HTMLDialogElement>) {
    if (event.target === dialogRef.current) {
      onClose();
    }
  }

  // Touch grab-handle drag-to-dismiss
  function handleGrabPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    dragStartYRef.current = event.clientY;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleGrabPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragStartYRef.current === null) {
      return;
    }
    const delta = Math.max(0, event.clientY - dragStartYRef.current);
    setDragOffsetY(delta);
  }

  function handleGrabPointerUp() {
    if (dragOffsetY > 85) {
      setDragOffsetY(0);
      dragStartYRef.current = null;
      onClose();
      return;
    }
    setDragOffsetY(0);
    dragStartYRef.current = null;
  }

  function handleSaveDetails(action = "save") {
    if (!ticket) {
      return;
    }
    setPendingAction(action);
    startTransition(async () => {
      const res = await saveStudioTicketEditsAction({
        clientEmail,
        clientId: ticket.clientId,
        clientName,
        clientPhone,
        contactUpdateScope: ticket.kind === "order" ? contactUpdateScope : "customer_everywhere",
        eventDate,
        eventType,
        fulfillmentMethod,
        inquiryId: ticket.inquiryId,
        items: itemDrafts,
        kind: ticket.kind,
        kitchenNotes,
        orderId: ticket.orderId,
        pinnedNoteId: ticket.pinnedNoteId,
        rentalDepositAmount: Number(rentalDepositInput) || 0,
        rentalItem,
        rentalReturnBy,
        rentalReturned,
        summaryLabel: ticket.items.length === 0 ? summaryLabel : undefined,
        timeWindow,
        venueAddress,
        venueName,
      });
      onNotify(res.message, res.ok ? "positive" : "warning");
    });
  }

  function handlePriceAndSquare(pushToSquare: boolean) {
    if (!ticket) {
      return;
    }
    setPendingAction(pushToSquare ? "push" : "price");
    startTransition(async () => {
      const res = await quickPriceAndPushSquareAction({
        depositDueAmount: parsedDeposit,
        inquiryId: ticket.inquiryId,
        kind: ticket.kind,
        orderId: ticket.orderId,
        pushToSquare,
        totalAmount: parsedTotal,
      });

      if (res.copySummary && !res.pushedToSquare && pushToSquare) {
        try {
          await navigator.clipboard.writeText(res.copySummary);
          setCopiedSquareText(true);
          window.setTimeout(() => setCopiedSquareText(false), 2500);
        } catch {
          // Clipboard permission optional
        }
      }

      onNotify(res.message, res.ok ? "positive" : "warning");
    });
  }

  async function handleCopySquareSummary() {
    if (!ticket) {
      return;
    }
    const summary = buildCopyForSquareSummary({
      clientEmail,
      clientName,
      clientPhone,
      depositDueAmount: parsedDeposit,
      eventDate,
      eventType,
      fulfillmentMethod,
      itemSummary: ticket.itemConciseSummary,
      timeWindow,
      totalAmount: parsedTotal || ticket.totalAmount,
    });
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedSquareText(true);
      window.setTimeout(() => setCopiedSquareText(false), 2500);
    } catch {
      onNotify("Unable to access clipboard in this browser.", "warning");
    }
  }

  async function handleCheckMissingDetails() {
    if (!ticket || gapCheck.status === "loading") {
      return;
    }
    setGapCheck({ status: "loading" });
    try {
      const res = await checkMissingDetailsAction({ ticket: buildTicketAiContext(ticket) });
      if (res.ok) {
        aiGapsCache.set(ticket.id, res.gaps);
      }
      setGapCheck(res.ok ? { data: res.gaps, status: "done" } : { message: res.message, status: "error" });
    } catch {
      setGapCheck({ message: HELPER_OFFLINE, status: "error" });
    }
  }

  /** Fills the editable Reply box. Sending stays with the Copy / Text / Email buttons. */
  async function handleDraftReply() {
    if (!ticket || draftCall.status === "loading") {
      return;
    }
    setDraftCall({ status: "loading" });
    try {
      const res = await draftReplyAction({
        aiGaps: gapCheck.status === "done" ? gapCheck.data : [],
        ticket: buildTicketAiContext(ticket),
      });
      if (res.ok) {
        setDraftBeforeAi(replyDraft);
        setReplyDraft(res.message);
        setDraftCall({
          data:
            res.channel === "email"
              ? "Draft ready, written for email. Read it over, change anything, then send it yourself."
              : "Draft ready, kept short for a text. Read it over, change anything, then send it yourself.",
          status: "done",
        });
      } else {
        setDraftCall({ message: res.message, status: "error" });
      }
    } catch {
      setDraftCall({ message: HELPER_OFFLINE, status: "error" });
    }
  }

  function handleStageJump(targetStage: StudioBoardStage, forceCompleteWithBalance = false) {
    if (!ticket || targetStage === ticket.stage) {
      return;
    }
    if (targetStage === "baking" && ticket.lockBakingBlockers.length > 0) {
      // Tab first: switching tabs clears the status line.
      onChangeTab(ticket.lockBakingBlockers[0] === "Quote needed" ? "square" : "edit");
      onNotify(
        `Cannot lock Baking yet: ${ticket.lockBakingBlockers.join(", ")}.`,
        "warning",
      );
      return;
    }
    if (
      targetStage === "picked-up" &&
      ticket.balanceDueAmount > 0.01 &&
      !forceCompleteWithBalance
    ) {
      setConfirmingCompleteBalance(true);
      return;
    }
    setConfirmingCompleteBalance(false);
    setPendingAction("move");
    startTransition(async () => {
      const res = await advanceStudioTicketStageAction({
        forceCompleteWithBalance,
        inquiryId: ticket.inquiryId,
        kind: ticket.kind,
        orderId: ticket.orderId,
        targetStage,
      });
      if (res.ok) {
        onMoved(ticket, targetStage);
        onClose();
      } else {
        onNotify(res.message, "warning");
      }
    });
  }

  function handleConfirmCloseTicket() {
    if (!ticket) {
      return;
    }
    setPendingAction("close");
    startTransition(async () => {
      const res = await closeStudioTicketAction({
        cancelSquareInvoice: cancelSquareOnClose,
        closeReason,
        depositDisposition: ticket.totalPaidAmount > 0 ? depositDisposition : undefined,
        inquiryId: ticket.inquiryId,
        kind: ticket.kind,
        orderId: ticket.orderId,
      });
      if (res.ok) {
        onRemoveTicket(ticket.id);
        onClose();
      }
      onNotify(res.message, res.ok ? "neutral" : "warning");
    });
  }

  function handleClearPickedUp() {
    if (!ticket?.orderId) {
      return;
    }
    setPendingAction("clear");
    startTransition(async () => {
      const res = await dismissPickedUpOrderAction({
        orderId: ticket.orderId as string,
      });
      if (res.ok) {
        onRemoveTicket(ticket.id);
        onMoved(ticket, "cleared");
        onClose();
      } else {
        onNotify(res.message, "warning");
      }
    });
  }

  function handleToggleReviewed(reviewed: boolean) {
    if (!ticket) {
      return;
    }
    startTransition(async () => {
      const res = await toggleTicketReviewedAction({
        customerId: ticket.clientId,
        orderId: ticket.orderId,
        reviewed,
      });
      if (res.ok) {
        onToggleReviewedLocal(ticket.id, reviewed);
      }
      onNotify(res.message, res.ok ? "positive" : "warning");
    });
  }

  function handleCreateLinkedOrder() {
    if (!ticket?.inquiryId) {
      return;
    }
    const amount = Number(linkedOrderAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      onNotify("Enter a valid dollar amount for the linked order.", "warning");
      return;
    }
    setPendingAction("linked");
    startTransition(async () => {
      const res = await createLinkedOrderFromInquiryAction({
        eventDate: linkedOrderDate || ticket.eventDate,
        inquiryId: ticket.inquiryId as string,
        label: linkedOrderLabel,
        orderKind: linkedOrderKind,
        totalAmount: amount,
      });
      onNotify(res.message, res.ok ? "positive" : "warning");
    });
  }

  function handleApplyOrderCredit() {
    if (!ticket?.orderId) {
      return;
    }
    const parsedCredit = Number(creditAmountInput) || 0;
    setPendingAction("credit");
    startTransition(async () => {
      const res = await applyOrderCreditAction({
        creditAmount: parsedCredit,
        sourceOrderId: ticket.orderId as string,
        targetOrderId: creditTargetId || null,
      });
      onNotify(res.message, res.ok ? "positive" : "warning");
    });
  }

  const liveSmsHref = buildSmsActionHref(clientPhone, replyDraft);
  const liveMailtoHref = buildMailtoActionHref(clientEmail, emailSubject, replyDraft);
  const liveReviewSmsHref = buildSmsActionHref(clientPhone, reviewDraft);
  const contactPhoneHref = ticket.clientPhone.replace(/[^\d+]/g, "");
  const contactSmsHref = buildSmsActionHref(ticket.clientPhone, "");

  // One clear "what now" per stage, so every phase starts from the same place.
  function renderNextStep() {
    if (!ticket) {
      return null;
    }

    if (ticket.stage === "inquiries") {
      if (ticket.intakeReview.missingFlags.length > 0) {
        return (
          <NextStepCard
            actionLabel="Write reply"
            detail={`Still need: ${missingSummary}.`}
            onAction={() => onChangeTab("reply")}
            title={`Reply to ${firstName}`}
            tone="action"
          />
        );
      }
      return (
        <NextStepCard
          actionLabel="Set price"
          detail={
            ticket.estimatedRangeLabel
              ? `Everything needed for a quote is here. Website estimate: ${ticket.estimatedRangeLabel}.`
              : "Everything needed for a quote is here."
          }
          onAction={() => onChangeTab("square")}
          title="Ready to price"
          tone="action"
        />
      );
    }

    if (ticket.stage === "quoted") {
      if (!hasQuote) {
        return (
          <NextStepCard
            actionLabel="Set price"
            detail={
              ticket.estimatedRangeLabel
                ? `Website estimate: ${ticket.estimatedRangeLabel}.`
                : "Add a total so the deposit invoice can go out."
            }
            onAction={() => onChangeTab("square")}
            title="Set the price"
            tone="action"
          />
        );
      }
      if (depositCovered) {
        return otherBakingBlockers.length > 0 ? (
          <NextStepCard
            actionLabel={otherBakingBlockers[0]}
            detail={`Before baking: ${otherBakingBlockers.join(" · ").toLowerCase()}.`}
            onAction={() => onChangeTab("edit")}
            title="Deposit paid"
            tone="action"
          />
        ) : (
          <NextStepCard
            actionLabel="Lock Baking"
            detail={`${formatMoney(ticket.totalPaidAmount)} paid of ${formatMoney(ticket.totalAmount)}.`}
            disabled={isPending}
            onAction={() => handleStageJump("baking")}
            title="Deposit paid, ready to bake"
            tone="action"
          />
        );
      }
      return (
        <NextStepCard
          actionLabel={ticket.squareInvoiceUrl ? "Open in Square" : "Price & Square"}
          detail={`${formatMoney(ticket.depositDueAmount)} deposit on a ${formatMoney(ticket.totalAmount)} order${
            ticket.squareInvoiceNumber ? ` · Square #${ticket.squareInvoiceNumber}` : ""
          }${otherBakingBlockers.length > 0 ? `. Before baking: ${otherBakingBlockers.join(" · ").toLowerCase()}.` : "."}`}
          href={ticket.squareInvoiceUrl ?? undefined}
          onAction={ticket.squareInvoiceUrl ? undefined : () => onChangeTab("square")}
          title="Waiting on the deposit"
          tone="waiting"
        />
      );
    }

    if (ticket.stage === "baking") {
      return (
        <NextStepCard
          actionLabel={isDelivery ? "Mark Delivered" : "Mark Picked Up"}
          detail={
            ticket.balanceDueAmount > 0.01
              ? `Collect the ${formatMoney(ticket.balanceDueAmount)} balance.`
              : "Paid in full."
          }
          disabled={isPending}
          onAction={() => handleStageJump("picked-up")}
          title={`${fulfillmentWord} ${friendlyDate(ticket.eventDate)}${
            ticket.timeWindow ? ` · ${ticket.timeWindow}` : ""
          }`}
          tone="action"
        >
          <PickupPayPanel
            disabled={isPending}
            onDone={(paid) => {
              onMoved(ticket, "picked-up", paid);
              onClose();
            }}
            ticket={ticket}
          />
        </NextStepCard>
      );
    }

    if (ticket.balanceDueAmount > 0.01 && ticket.orderId) {
      return (
        <NextStepCard
          detail={`${formatMoney(ticket.balanceDueAmount)} isn't recorded as paid yet.`}
          title="Balance still open"
          tone="action"
        >
          <Link className="btn-island" href={`/admin/orders/${ticket.orderId}#payments`}>
            <span className="btn-island-circle">
              <ArrowRight className="h-4 w-4" strokeWidth={2} />
            </span>
            <span>Record payment</span>
          </Link>
        </NextStepCard>
      );
    }
    if (ticket.rentalItem && !ticket.rentalReturned) {
      return (
        <NextStepCard
          actionLabel="Update rental"
          detail={`${ticket.rentalItem}${ticket.rentalReturnBy ? ` · due back ${ticket.rentalReturnBy}` : ""}.`}
          onAction={() => onChangeTab("edit")}
          title={ticket.isRentalOverdue ? "Rental is overdue" : "Rental still out"}
          tone={ticket.isRentalOverdue ? "action" : "waiting"}
        />
      );
    }
    if (!ticket.hasLeftReview) {
      return (
        <NextStepCard
          actionLabel="Thank-you text"
          detail="Ask for a Google review while it's fresh."
          onAction={() => onChangeTab("reply")}
          title={`Thank ${firstName}`}
          tone="action"
        />
      );
    }
    return (
      <NextStepCard
        actionLabel={ticket.orderId ? "Clear from Board" : undefined}
        detail="Reviewed and paid. History stays in the Client Book."
        disabled={isPending}
        onAction={ticket.orderId ? handleClearPickedUp : undefined}
        title="All wrapped up"
        tone="done"
      />
    );
  }

  const inspectorTabs: ReadonlyArray<{ badge?: number; key: InspectorTabKey; label: string }> = [
    { key: "overview", label: "Overview" },
    { key: "square", label: "Price" },
    { badge: ticket.intakeReview.missingFlags.length, key: "reply", label: "Reply" },
    { key: "edit", label: "Edit" },
  ];

  return (
    <dialog
      aria-labelledby="studio-ticket-sheet-title"
      className="studio-dialog"
      closedby="any"
      onClick={handleDialogBackdropClick}
      onClose={onClose}
      onInput={onEdit}
      ref={dialogRef}
      style={
        dragOffsetY > 0
          ? {
              transform: `translateY(${dragOffsetY}px)`,
              transition: "none",
            }
          : undefined
      }
    >
      <div className="flex flex-col">
        {/* Touch Drag-to-Dismiss Grab Handle */}
        <div
          aria-hidden="true"
          className="flex cursor-grab touch-none justify-center pb-1 pt-3 active:cursor-grabbing"
          onPointerCancel={handleGrabPointerUp}
          onPointerDown={handleGrabPointerDown}
          onPointerMove={handleGrabPointerMove}
          onPointerUp={handleGrabPointerUp}
        >
          <span
            className="h-1.5 w-11 rounded-full"
            style={{ background: "var(--hairline-strong)" }}
          />
        </div>

        {/* Sheet Header */}
        <header className="px-5 pb-3 pt-1">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div
                className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl"
                style={{
                  background: "var(--brand-gold-soft)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <span
                  className="mono-num text-[10px] font-semibold leading-none"
                  style={{ color: "var(--brand-gold-deep)" }}
                >
                  {ticket.dateBadgeMonth}
                </span>
                <span
                  className="mono-num mt-0.5 text-base font-bold leading-none"
                  style={{ color: "var(--ink-primary)" }}
                >
                  {ticket.dateBadgeDay}
                </span>
              </div>

              <div className="min-w-0">
                <h2 className="studio-h2 truncate" id="studio-ticket-sheet-title">
                  {ticket.clientName}
                </h2>
                <div
                  className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  <span>{ticket.eventType}</span>
                  <span aria-hidden="true">·</span>
                  <span className="mono-num">{ticket.referenceCode}</span>
                </div>
              </div>
            </div>

            <button
              aria-label="Close inspector"
              className="btn-soft !w-11 !p-0"
              onClick={onClose}
              type="button"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          {/* Stage progress (read-only): moves happen from the Next-step card, which has Undo. */}
          <ol aria-label="Stage" className="mt-3 grid list-none grid-cols-4 gap-1.5 p-0">
            {STUDIO_BOARD_STAGES.map((st) => {
              const current = ticket.stage === st.key;
              const stageLabel = st.key === "picked-up" && isDelivery ? "Delivered" : st.shortLabel;
              return (
                <li
                  aria-current={current ? "step" : undefined}
                  className="flex min-h-9 items-center justify-center rounded-xl px-1.5 text-center text-sm font-semibold"
                  key={st.key}
                  style={{
                    background: current ? "var(--ink-primary)" : "var(--bg-inset)",
                    color: current ? "var(--bg-canvas)" : "var(--ink-muted)",
                  }}
                >
                  {stageLabel}
                </li>
              );
            })}
          </ol>
          {confirmingCompleteBalance ? (
            <div
              className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3"
              role="alert"
              style={{
                background: "var(--brand-gold-soft)",
                border: "1px solid var(--hairline)",
              }}
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                  Balance still owed: {formatMoney(ticket.balanceDueAmount)}
                </p>
                <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                  Record the final payment first, or confirm marking this order{" "}
                  {isDelivery ? "Delivered" : "Picked Up"} anyway.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {ticket.orderId ? (
                  <Link
                    className="btn-soft"
                    href={`/admin/orders/${ticket.orderId}#payments`}
                  >
                    Record Payment
                  </Link>
                ) : null}
                <button
                  className="btn-soft"
                  disabled={isPending}
                  onClick={() => setConfirmingCompleteBalance(false)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold"
                  disabled={isPending}
                  onClick={() => handleStageJump("picked-up", true)}
                  style={{
                    background: "var(--ink-primary)",
                    color: "var(--bg-canvas)",
                  }}
                  type="button"
                >
                  Complete Anyway
                </button>
              </div>
            </div>
          ) : null}
          {(ticket.stage === "inquiries" || ticket.stage === "quoted") &&
          ticket.lockBakingBlockers.length > 0 ? (
            <p
              className="mt-2 flex items-start gap-1.5 text-xs font-medium"
              style={{ color: "var(--brand-rose-deep)" }}
            >
              <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>
                Needed before Lock Baking: {ticket.lockBakingBlockers.join(" · ")}
              </span>
            </p>
          ) : null}
        </header>

        {/* Sticky tabs: always reachable while scrolling long details */}
        <div
          className="sticky top-0 z-10 px-5 py-2.5"
          style={{
            background: "var(--bg-card)",
            borderBottom: "1px solid var(--hairline)",
            borderTop: "1px solid var(--hairline)",
          }}
        >
          <div
            aria-label="Ticket sections"
            className="grid grid-cols-4 gap-1 rounded-full p-1"
            role="tablist"
            style={{
              background: "var(--bg-well)",
              border: "1px solid var(--hairline)",
            }}
          >
            {inspectorTabs.map((tab) => {
              const selected = activeTab === tab.key;
              return (
                <button
                  aria-controls="studio-ticket-tabpanel"
                  aria-selected={selected}
                  className="flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-full px-1.5 text-sm font-semibold transition-all"
                  id={`studio-ticket-tab-${tab.key}`}
                  key={tab.key}
                  onClick={() => onChangeTab(tab.key)}
                  role="tab"
                  style={{
                    background: selected ? "var(--bg-card)" : "transparent",
                    boxShadow: selected ? "0 1px 3px rgba(31,25,20,0.08)" : "none",
                    color: selected ? "var(--ink-primary)" : "var(--ink-secondary)",
                  }}
                  type="button"
                >
                  <span className="truncate">{tab.label}</span>
                  {tab.badge && tab.badge > 0 ? (
                    <span
                      aria-label={`${tab.badge} to confirm`}
                      className="mono-num rounded-full px-1.5 text-[10px]"
                      style={{
                        background: "var(--brand-rose-soft)",
                        color: "var(--brand-rose-deep)",
                      }}
                    >
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Save feedback lives here because the Board toast is hidden behind this modal. */}
          <div aria-live="polite" role="status">
            {sheetStatus ? (
              <p
                className="mt-2 flex items-start gap-2 rounded-xl px-3 py-2 text-sm font-medium"
                style={{
                  background:
                    sheetStatus.tone === "positive"
                      ? "var(--brand-sage-soft)"
                      : sheetStatus.tone === "warning"
                        ? "var(--brand-rose-soft)"
                        : "var(--brand-gold-soft)",
                  border: "1px solid var(--hairline)",
                  color: "var(--ink-primary)",
                }}
              >
                {sheetStatus.tone === "warning" ? (
                  <AlertCircle
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0"
                    strokeWidth={1.75}
                    style={{ color: "var(--brand-rose-deep)" }}
                  />
                ) : (
                  <Check
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0"
                    strokeWidth={2}
                    style={{ color: "var(--brand-sage)" }}
                  />
                )}
                <span className="min-w-0 break-words">{sheetStatus.message}</span>
              </p>
            ) : null}
          </div>
        </div>

        {/* Sheet Body */}
        <div
          aria-labelledby={`studio-ticket-tab-${activeTab}`}
          className="space-y-4 p-5"
          id="studio-ticket-tabpanel"
          role="tabpanel"
        >
          {activeTab === "overview" ? (
            <div className="space-y-5">
              {renderNextStep()}

              {/* Up top so it is one tap away on a phone, before the long detail list. */}
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  className="btn-island w-full justify-center gap-2 text-sm sm:w-auto"
                  href={
                    ticket.orderId
                      ? `/admin/update-details/order/${ticket.orderId}`
                      : `/admin/update-details/inquiry/${ticket.inquiryId}`
                  }
                >
                  <Sparkles className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                  <span>Update details</span>
                </Link>
                {ticket.stage !== "picked-up" ? (
                  <button
                    className={AI_BUTTON_CLASS}
                    disabled={gapCheck.status === "loading"}
                    onClick={handleCheckMissingDetails}
                    type="button"
                  >
                    <Sparkles aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                    <span>
                      {gapCheck.status === "loading"
                        ? "Checking…"
                        : gapCheck.status === "done"
                          ? "Check again"
                          : "Check missing details"}
                    </span>
                  </button>
                ) : null}
              </div>

              <div aria-live="polite">
                {gapCheck.status === "loading" ? (
                  <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                    Reading the request…
                  </p>
                ) : null}
                {gapCheck.status === "error" ? (
                  <p className="text-sm font-medium" style={{ color: "var(--brand-rose-deep)" }}>
                    {gapCheck.message}
                  </p>
                ) : null}
                {gapCheck.status === "done" ? (
                  <div
                    className="rounded-2xl p-4"
                    style={{
                      background: gapCheck.data.length > 0 ? "var(--brand-gold-soft)" : "var(--brand-sage-soft)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    {gapCheck.data.length === 0 ? (
                      <p className="flex items-center gap-2 text-[15px] font-medium">
                        <Check aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={2} />
                        <span>Looks complete — nothing obvious missing</span>
                      </p>
                    ) : (
                      <>
                        <div className="text-sm font-semibold">Worth asking</div>
                        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[15px] leading-snug">
                          {gapCheck.data.map((gap) => (
                            <li key={gap}>{gap}</li>
                          ))}
                        </ul>
                        <p className="mt-2 text-sm" style={{ color: "var(--ink-secondary)" }}>
                          Draft reply on the Reply tab will ask about these.
                        </p>
                      </>
                    )}
                  </div>
                ) : null}
              </div>

              {request.allergyNotes ? (
                <div
                  className="flex items-start gap-2.5 rounded-2xl p-4"
                  role="note"
                  style={{
                    background: "var(--brand-rose-soft)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    strokeWidth={1.75}
                    style={{ color: "var(--brand-rose-deep)" }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold" style={{ color: "var(--brand-rose-deep)" }}>
                      Allergy or dietary note
                    </div>
                    <p
                      className="mt-0.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed"
                      style={{ color: "var(--ink-primary)" }}
                    >
                      {request.allergyNotes}
                    </p>
                  </div>
                </div>
              ) : null}

              <SheetSection title="Event">
                <dl className="m-0 divide-y divide-[color:var(--hairline)]">
                  <DetailRow label="Date">
                    {friendlyDate(ticket.eventDate, ticket.stage === "picked-up" ? "completed" : undefined)}
                  </DetailRow>
                  <DetailRow label="Occasion">{ticket.eventType || "Not given"}</DetailRow>
                  {request.guestCount ? (
                    <DetailRow label="Guests">{request.guestCount.toLocaleString("en-US")}</DetailRow>
                  ) : null}
                  <DetailRow label={fulfillmentWord}>
                    <span className="inline-flex items-center gap-1.5">
                      {isDelivery ? (
                        <Truck className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      ) : (
                        <MapPin className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      )}
                      {isDelivery ? "Delivery" : "Centerville pickup"}
                    </span>
                    {"\n"}
                    {ticket.timeWindow ? (
                      ticket.timeWindow
                    ) : request.requestedTimeWindow ? (
                      <span>
                        Prefers {request.requestedTimeWindow}
                        <span className="block text-[13px]" style={{ color: "var(--brand-rose-deep)" }}>
                          Not confirmed yet
                        </span>
                      </span>
                    ) : (
                      <span style={{ color: "var(--brand-rose-deep)" }}>Time not set yet</span>
                    )}
                    {needsTimeConfirmed ? (
                      <span className="mt-2 block">
                        <button
                          className="btn-soft"
                          disabled={isPending}
                          onClick={() => handleSaveDetails("confirm-time")}
                          type="button"
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>{isBusy("confirm-time") ? "Saving…" : "Confirm this time"}</span>
                        </button>
                      </span>
                    ) : null}
                  </DetailRow>
                  {isDelivery ? (
                    <DetailRow label="Address">
                      {ticket.venueName ? `${ticket.venueName}\n` : ""}
                      {displayVenueAddress ? (
                        <a
                          className="underline decoration-[color:var(--hairline-strong)] underline-offset-2"
                          href={`https://maps.apple.com/?q=${encodeURIComponent(displayVenueAddress)}`}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {displayVenueAddress}
                        </a>
                      ) : !ticket.venueName ? (
                        <span style={{ color: "var(--brand-rose-deep)" }}>No address yet</span>
                      ) : null}
                      {request.deliveryZip ? `\nZIP ${request.deliveryZip}` : ""}
                      {venueFromWebsiteOnly ? (
                        <span className="mt-1 block">
                          <span className="block text-[13px]" style={{ color: "var(--brand-rose-deep)" }}>
                            From the website, not confirmed yet
                          </span>
                          <span className="mt-2 block">
                            <button
                              className="btn-soft"
                              disabled={isPending}
                              onClick={() => handleSaveDetails("confirm-address")}
                              type="button"
                            >
                              <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>{isBusy("confirm-address") ? "Saving…" : "Confirm this address"}</span>
                            </button>
                          </span>
                        </span>
                      ) : null}
                    </DetailRow>
                  ) : null}
                </dl>
              </SheetSection>

              <SheetSection title={ticket.items.length > 1 ? `What they ordered (${ticket.items.length})` : "What they ordered"}>
                {ticket.items.length === 0 ? (
                  <p className="py-3.5 text-[15px] leading-relaxed">{ticket.itemConciseSummary}</p>
                ) : (
                  ticket.items.map((item) => {
                    const specs = [
                      item.sizeLabel,
                      item.tiers ? `${item.tiers} tier${item.tiers === 1 ? "" : "s"}` : null,
                      formatOptionLabel(item.shape),
                      formatOptionLabel(item.icingStyle),
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <div className="space-y-2.5 py-3.5" key={item.id}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="text-[15px] font-semibold leading-snug">{item.label}</div>
                          <span
                            className="mono-num shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                            style={{
                              background: "var(--brand-gold-soft)",
                              color: "var(--brand-gold-deep)",
                            }}
                          >
                            {item.quantityLabel}
                          </span>
                        </div>
                        {specs ? (
                          <p className="text-[13px]" style={{ color: "var(--ink-secondary)" }}>
                            {specs}
                          </p>
                        ) : null}
                        <ItemNote label="Flavor" value={item.flavorNotes} />
                        <ItemNote label="Design" value={item.designNotes} />
                        <ItemNote label="Colors" value={item.colorPalette} />
                        <ItemNote label="Topper or message" value={item.topperText} />
                        <ItemNote label="Inspiration" value={item.inspirationNotes} />
                        {!item.flavorNotes?.trim() && !item.designNotes?.trim() ? (
                          <p className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
                            No flavor or design notes for this item.
                          </p>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </SheetSection>

              {request.customerNotes ||
              request.colorPalette ||
              request.inspirationText ||
              request.inspirationLinks.length > 0 ? (
                <SheetSection title={`${firstName}'s notes`}>
                  <dl className="m-0 divide-y divide-[color:var(--hairline)]">
                    {request.customerNotes ? (
                      <DetailRow label="In their words">{request.customerNotes}</DetailRow>
                    ) : null}
                    {request.colorPalette ? (
                      <DetailRow label="Colors">{request.colorPalette}</DetailRow>
                    ) : null}
                    {request.inspirationText ? (
                      <DetailRow label="Inspiration">{request.inspirationText}</DetailRow>
                    ) : null}
                    {request.inspirationLinks.length > 0 ? (
                      <DetailRow label="Links">
                        <span className="flex flex-col gap-1.5">
                          {request.inspirationLinks.map((link) => (
                            <a
                              className="inline-flex items-center gap-1 underline decoration-[color:var(--hairline-strong)] underline-offset-2"
                              href={link}
                              key={link}
                              rel="noreferrer noopener"
                              style={{ color: "var(--brand-gold-deep)" }}
                              target="_blank"
                            >
                              <span className="break-all">{shortLinkLabel(link)}</span>
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                            </a>
                          ))}
                        </span>
                      </DetailRow>
                    ) : null}
                  </dl>
                </SheetSection>
              ) : null}

              <SheetSection title="Budget & payment">
                <dl className="m-0 divide-y divide-[color:var(--hairline)]">
                  <DetailRow label="Budget">{request.budgetLabel ?? "Not given"}</DetailRow>
                  {ticket.estimatedRangeLabel ? (
                    <DetailRow label="Estimate">{ticket.estimatedRangeLabel} (website)</DetailRow>
                  ) : null}
                  <DetailRow label="Quote">
                    {hasQuote && ticket.totalAmount > 0 ? (
                      <span className="mono-num">{formatMoney(ticket.totalAmount)}</span>
                    ) : (
                      <span style={{ color: "var(--ink-secondary)" }}>Not priced yet</span>
                    )}
                  </DetailRow>
                  {ticket.kind === "order" && hasQuote ? (
                    <>
                      <DetailRow label="Deposit">
                        <span className="mono-num">{formatMoney(ticket.depositDueAmount)}</span>
                      </DetailRow>
                      <DetailRow label="Paid">
                        <span className="mono-num">{formatMoney(ticket.totalPaidAmount)}</span>
                        {ticket.squareInvoiceNumber
                          ? ` · Square #${ticket.squareInvoiceNumber}${ticket.squareStatus ? ` (${squareStatusLabel(ticket.squareStatus).toLowerCase()})` : ""}`
                          : ""}
                      </DetailRow>
                      <DetailRow label="Balance">
                        <span
                          className="mono-num font-semibold"
                          style={{
                            color:
                              ticket.balanceDueAmount > 0.01
                                ? "var(--ink-primary)"
                                : "var(--brand-sage)",
                          }}
                        >
                          {ticket.balanceDueAmount > 0.01
                            ? formatMoney(ticket.balanceDueAmount)
                            : "Paid in full"}
                        </span>
                        {ticket.appliedCreditsTotal > 0
                          ? ` · ${formatMoney(ticket.appliedCreditsTotal)} credit applied`
                          : ""}
                      </DetailRow>
                    </>
                  ) : null}
                </dl>
              </SheetSection>

              <SheetSection title="Contact">
                <dl className="m-0 divide-y divide-[color:var(--hairline)]">
                  <DetailRow label="Name">{ticket.clientName}</DetailRow>
                  <DetailRow label="Phone">
                    {ticket.clientPhone ? (
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <a className="mono-num underline underline-offset-2" href={`tel:${contactPhoneHref}`}>
                          {formatPhoneDisplay(ticket.clientPhone)}
                        </a>
                        {contactSmsHref ? (
                          <a
                            className="inline-flex items-center gap-1 text-[13px] font-semibold"
                            href={contactSmsHref}
                            style={{ color: "var(--brand-gold-deep)" }}
                          >
                            <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Text
                          </a>
                        ) : null}
                      </span>
                    ) : (
                      <span style={{ color: "var(--ink-secondary)" }}>Not given</span>
                    )}
                  </DetailRow>
                  <DetailRow label="Email">
                    {ticket.clientEmail ? (
                      <a className="break-all underline underline-offset-2" href={`mailto:${ticket.clientEmail}`}>
                        {ticket.clientEmail}
                      </a>
                    ) : (
                      <span style={{ color: "var(--ink-secondary)" }}>Not given</span>
                    )}
                  </DetailRow>
                  <DetailRow label="Prefers">{describePreferredContact(ticket.preferredContact)}</DetailRow>
                  {instagramHandle ? (
                    <DetailRow label="Instagram">
                      <a
                        className="underline underline-offset-2"
                        href={`https://www.instagram.com/${instagramHandle}/`}
                        rel="noreferrer noopener"
                        target="_blank"
                      >
                        @{instagramHandle}
                      </a>
                    </DetailRow>
                  ) : null}
                  {request.howDidYouHear ? (
                    <DetailRow label="Found us">{request.howDidYouHear}</DetailRow>
                  ) : null}
                  {ticket.vip.isReturningVip ? (
                    <DetailRow label="History">
                      Returning client · {ticket.vip.badgeLabel}
                      {ticket.vip.pastFlavorNotes.length > 0
                        ? `\nPast favorites: ${ticket.vip.pastFlavorNotes.join(" · ")}`
                        : ""}
                      {ticket.vip.customerNotes ? `\nNote: ${ticket.vip.customerNotes}` : ""}
                    </DetailRow>
                  ) : null}
                  {submittedLabel ? (
                    <DetailRow label="Submitted">{submittedLabel}</DetailRow>
                  ) : null}
                  <DetailRow label="Reference">
                    <span className="mono-num">{ticket.referenceCode}</span>
                  </DetailRow>
                </dl>
              </SheetSection>

              <SheetSection
                action={
                  <button
                    className="text-xs font-semibold underline underline-offset-2"
                    onClick={() => onChangeTab("edit")}
                    style={{ color: "var(--brand-gold-deep)" }}
                    type="button"
                  >
                    {ticket.kitchenNotes ? "Edit" : "Add note"}
                  </button>
                }
                title="Kitchen notes"
              >
                <p
                  className="whitespace-pre-wrap break-words py-3.5 text-[15px] leading-relaxed"
                  style={{ color: ticket.kitchenNotes ? "var(--ink-primary)" : "var(--ink-secondary)" }}
                >
                  {ticket.kitchenNotes || "No kitchen notes yet."}
                </p>
              </SheetSection>

              {ticket.kind === "order" && ticket.rentalItem ? (
                <SheetSection title="Rental">
                  <dl className="m-0 divide-y divide-[color:var(--hairline)]">
                    <DetailRow label="Item">{ticket.rentalItem}</DetailRow>
                    <DetailRow label="Status">
                      {ticket.rentalReturned
                        ? "Returned"
                        : ticket.isRentalOverdue
                          ? `Overdue (due ${ticket.rentalReturnBy})`
                          : ticket.rentalReturnBy
                            ? `Out · due back ${ticket.rentalReturnBy}`
                            : "Out"}
                    </DetailRow>
                    {ticket.rentalDepositAmount > 0 ? (
                      <DetailRow label="Deposit">{formatMoney(ticket.rentalDepositAmount)}</DetailRow>
                    ) : null}
                  </dl>
                </SheetSection>
              ) : null}
            </div>
          ) : null}

          {activeTab === "edit" ? (
            <div className="space-y-4">
              <p className="px-1 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                Changes here update the order. The customer&apos;s original notes stay on Overview.
              </p>
              <div className="field-group">
                <div className="grid grid-cols-1 sm:grid-cols-2">
                  <div className="field-row">
                    <label className="field-label" htmlFor="studio-edit-date">
                      Event Date
                    </label>
                    <input
                      className="field-input mono-num"
                      id="studio-edit-date"
                      onChange={(e) => setEventDate(e.target.value)}
                      type="date"
                      value={eventDate}
                    />
                  </div>
                  <div
                    className="field-row"
                    style={{ borderTop: "1px solid var(--hairline)" }}
                  >
                    <label className="field-label" htmlFor="studio-edit-occasion">
                      Occasion
                    </label>
                    <input
                      className="field-input"
                      id="studio-edit-occasion"
                      onChange={(e) => setEventType(e.target.value)}
                      placeholder="Birthday, Wedding, Baby Shower…"
                      type="text"
                      value={eventType}
                    />
                  </div>
                </div>

                <div
                  className="grid grid-cols-1 sm:grid-cols-2"
                  style={{ borderTop: "1px solid var(--hairline)" }}
                >
                  <div className="field-row">
                    <span className="field-label" id="studio-edit-fulfillment-label">
                      Pickup or delivery
                    </span>
                    <div
                      aria-labelledby="studio-edit-fulfillment-label"
                      className="grid grid-cols-2 gap-1.5"
                      role="group"
                    >
                      {(["pickup", "delivery"] as const).map((method) => {
                        const active = fulfillmentMethod === method;
                        return (
                          <button
                            aria-pressed={active}
                            className="rounded-xl px-3 py-2 text-sm font-medium transition-colors"
                            key={method}
                            onClick={() => setFulfillmentMethod(method)}
                            style={{
                              background: active ? "var(--ink-primary)" : "var(--bg-card)",
                              border: "1px solid var(--hairline)",
                              color: active ? "var(--bg-canvas)" : "var(--ink-primary)",
                            }}
                            type="button"
                          >
                            {method === "pickup" ? "Centerville Pickup" : "Delivery"}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="field-row">
                    <label className="field-label" htmlFor="studio-edit-window">
                      {fulfillmentMethod === "delivery" ? "Delivery Time" : "Pickup Time"}
                    </label>
                    <input
                      aria-describedby={
                        request.requestedTimeWindow ? "studio-edit-window-hint" : undefined
                      }
                      className="field-input"
                      id="studio-edit-window"
                      onChange={(e) => setTimeWindow(e.target.value)}
                      placeholder="e.g. Saturday 10:30 AM"
                      type="text"
                      value={timeWindow}
                    />
                    {request.requestedTimeWindow ? (
                      <p
                        className="text-xs"
                        id="studio-edit-window-hint"
                        style={{ color: "var(--ink-secondary)" }}
                      >
                        Customer picked: {request.requestedTimeWindow}
                      </p>
                    ) : null}
                  </div>
                </div>

                {fulfillmentMethod === "delivery" ? (
                  <div
                    className="grid grid-cols-1 sm:grid-cols-2"
                    style={{ borderTop: "1px solid var(--hairline)" }}
                  >
                    <div className="field-row">
                      <label className="field-label" htmlFor="studio-edit-venue">
                        Venue Name
                      </label>
                      <input
                        className="field-input"
                        id="studio-edit-venue"
                        onChange={(e) => setVenueName(e.target.value)}
                        placeholder="e.g. Eldredge Manor"
                        type="text"
                        value={venueName}
                      />
                    </div>
                    <div className="field-row">
                      <label className="field-label" htmlFor="studio-edit-address">
                        Venue / Delivery Address
                      </label>
                      <AutoGrowTextarea
                        className="field-input"
                        id="studio-edit-address"
                        minRows={1}
                        onChange={(e) => setVenueAddress(e.target.value)}
                        placeholder="Street, City, ZIP"
                        value={venueAddress}
                      />
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Per-item specs: each item saves to its own row */}
              {itemDrafts.length === 0 ? (
                <div className="field-group">
                  <div className="field-row">
                    <label className="field-label" htmlFor="studio-edit-summary">
                      Order Summary
                    </label>
                    <AutoGrowTextarea
                      className="field-input"
                      id="studio-edit-summary"
                      minRows={1}
                      onChange={(e) => setSummaryLabel(e.target.value)}
                      placeholder="e.g. 8-inch Custom Cake + 2 doz Cupcakes"
                      value={summaryLabel}
                    />
                  </div>
                </div>
              ) : (
                itemDrafts.map((draft, index) => {
                  const sourceItem = ticket.items.find((item) => item.id === draft.id);
                  const fieldPrefix = `studio-edit-item-${index}`;
                  return (
                    <div className="field-group" key={draft.id}>
                      <div
                        className="flex items-center justify-between gap-2 px-[0.9375rem] pt-3 text-xs font-semibold"
                        style={{ color: "var(--ink-secondary)" }}
                      >
                        <span>
                          {itemDrafts.length > 1
                            ? `Item ${index + 1} of ${itemDrafts.length}`
                            : "Item"}
                        </span>
                        {sourceItem ? (
                          <span className="mono-num">{sourceItem.quantityLabel}</span>
                        ) : null}
                      </div>
                      <div className="field-row">
                        <label className="field-label" htmlFor={`${fieldPrefix}-label`}>
                          Item Name
                        </label>
                        <input
                          className="field-input"
                          id={`${fieldPrefix}-label`}
                          onChange={(e) => updateItemDraft(draft.id, { label: e.target.value })}
                          type="text"
                          value={draft.label}
                        />
                      </div>
                      <div className="field-row">
                        <label className="field-label" htmlFor={`${fieldPrefix}-flavor`}>
                          Flavors &amp; Filling
                        </label>
                        <AutoGrowTextarea
                          className="field-input"
                          id={`${fieldPrefix}-flavor`}
                          minRows={1}
                          onChange={(e) =>
                            updateItemDraft(draft.id, { flavorNotes: e.target.value })
                          }
                          placeholder="e.g. Almond cake, raspberry compote, vanilla bean buttercream"
                          value={draft.flavorNotes}
                        />
                      </div>
                      <div className="field-row">
                        <label className="field-label" htmlFor={`${fieldPrefix}-design`}>
                          Design &amp; Colors
                        </label>
                        <AutoGrowTextarea
                          className="field-input !min-h-[4.25rem]"
                          id={`${fieldPrefix}-design`}
                          onChange={(e) =>
                            updateItemDraft(draft.id, { designNotes: e.target.value })
                          }
                          placeholder="Piping style, florals, topper wording, palette…"
                          value={draft.designNotes}
                        />
                      </div>
                    </div>
                  );
                })
              )}

              <div className="field-group">
                <div className="field-row">
                  <label className="field-label" htmlFor="studio-edit-kitchen">
                    Kitchen &amp; Prep Notes (private)
                  </label>
                  <AutoGrowTextarea
                    className="field-input !min-h-[4.25rem]"
                    id="studio-edit-kitchen"
                    onChange={(e) => setKitchenNotes(e.target.value)}
                    placeholder="Internal prep reminders, dowel/box size, chill notes…"
                    value={kitchenNotes}
                  />
                </div>
              </div>

              {/* Client Contact Inline Group */}
              <div className="field-group">
                <div className="field-row">
                  <label className="field-label" htmlFor="studio-edit-name">
                    Client Full Name
                  </label>
                  <input
                    autoComplete="off"
                    className="field-input"
                    id="studio-edit-name"
                    onChange={(e) => setClientName(e.target.value)}
                    type="text"
                    value={clientName}
                  />
                </div>
                <div
                  className="grid grid-cols-1 sm:grid-cols-2"
                  style={{ borderTop: "1px solid var(--hairline)" }}
                >
                  <div className="field-row">
                    <label className="field-label" htmlFor="studio-edit-phone">
                      Mobile Phone
                    </label>
                    <input
                      autoComplete="off"
                      className="field-input mono-num"
                      id="studio-edit-phone"
                      onChange={(e) => setClientPhone(e.target.value)}
                      type="tel"
                      value={clientPhone}
                    />
                  </div>
                  <div className="field-row">
                    <label className="field-label" htmlFor="studio-edit-email">
                      Email Address
                    </label>
                    <input
                      autoComplete="off"
                      className="field-input"
                      id="studio-edit-email"
                      onChange={(e) => setClientEmail(e.target.value)}
                      type="email"
                      value={clientEmail}
                    />
                  </div>
                </div>
                {ticket.kind === "order" &&
                (clientName.trim() !== ticket.clientName.trim() ||
                  clientPhone.trim() !== ticket.clientPhone.trim() ||
                  clientEmail.trim() !== ticket.clientEmail.trim()) ? (
                  <div
                    className="field-row"
                    style={{
                      background: "var(--brand-gold-soft)",
                      borderTop: "1px solid var(--hairline)",
                    }}
                  >
                    <span className="field-label">
                      Contact info changed — where should this update apply?
                    </span>
                    <div className="mt-1 flex flex-wrap gap-3 text-xs font-medium">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          checked={contactUpdateScope === "order_only"}
                          name="contactUpdateScope"
                          onChange={() => setContactUpdateScope("order_only")}
                          type="radio"
                          value="order_only"
                        />
                        <span>This order only</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          checked={contactUpdateScope === "customer_everywhere"}
                          name="contactUpdateScope"
                          onChange={() => setContactUpdateScope("customer_everywhere")}
                          type="radio"
                          value="customer_everywhere"
                        />
                        <span>Customer everywhere (Client Book)</span>
                      </label>
                    </div>
                  </div>
                ) : null}
              </div>

              {ticket.kind === "order" ? (
                <details
                  className="rounded-2xl p-3.5"
                  open={Boolean(rentalItem)}
                  style={{
                    background: "var(--bg-inset)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold">
                    <span>Rental Stand / Display Return</span>
                    <span className="text-xs font-medium" style={{ color: "var(--ink-secondary)" }}>
                      {rentalItem
                        ? rentalReturned
                          ? "Returned"
                          : ticket.isRentalOverdue
                            ? "Overdue!"
                            : "Out"
                        : "Optional"}
                    </span>
                  </summary>
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="field-label" htmlFor="studio-edit-rental-item">
                        Rental Item
                      </label>
                      <input
                        className="field-input"
                        id="studio-edit-rental-item"
                        onChange={(e) => setRentalItem(e.target.value)}
                        placeholder="e.g. Gold 14in cake stand"
                        type="text"
                        value={rentalItem}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor="studio-edit-rental-deposit">
                        Rental Deposit ($)
                      </label>
                      <input
                        className="field-input mono-num"
                        id="studio-edit-rental-deposit"
                        inputMode="decimal"
                        onChange={(e) => setRentalDepositInput(e.target.value)}
                        placeholder="50"
                        type="text"
                        value={rentalDepositInput}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor="studio-edit-rental-return">
                        Return-by Date
                      </label>
                      <input
                        className="field-input"
                        id="studio-edit-rental-return"
                        onChange={(e) => setRentalReturnBy(e.target.value)}
                        type="date"
                        value={rentalReturnBy}
                      />
                    </div>
                    <label className="flex items-center gap-2 self-end pb-2 text-xs font-semibold">
                      <input
                        checked={rentalReturned}
                        onChange={(e) => setRentalReturned(e.target.checked)}
                        type="checkbox"
                      />
                      <span>Rental returned</span>
                    </label>
                  </div>
                </details>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                <button
                  className="btn-island"
                  disabled={isPending}
                  onClick={() => handleSaveDetails()}
                  type="button"
                >
                  <span className="btn-island-circle">
                    <Check className="h-4 w-4" strokeWidth={2} />
                  </span>
                  <span>{isBusy("save") ? "Saving…" : "Save Changes"}</span>
                </button>
              </div>
            </div>
          ) : null}
          {activeTab === "square" ? (
            <div className="space-y-4">
              {ticket.squareSyncNeedsReview ? (
                <div
                  className="flex items-start gap-2.5 rounded-2xl px-4 py-3 text-xs font-medium"
                  role="alert"
                  style={{
                    background: "var(--brand-rose-soft)",
                    border: "1px solid var(--hairline)",
                    color: "var(--brand-rose-deep)",
                  }}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>
                    <strong>Needs Square review:</strong>{" "}
                    {ticket.squareSyncReviewReason ??
                      "This order has a refund row, so automatic Square payment sync is paused. Check Square manually if a later payment arrives."}
                  </span>
                </div>
              ) : null}

              {/* Square Invoice Status Card */}
              <div
                className="flex items-center justify-between gap-3 rounded-2xl p-4"
                style={{
                  background: "var(--bg-inset)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <div className="flex items-center gap-3">
                  <SquareRadialRing
                    isPartialDeposit={ticket.isPartialDeposit}
                    percent={ticket.squareProgressPercent}
                    size={38}
                  />
                  <div>
                    <div className="studio-h3">
                      {ticket.squareInvoiceNumber
                        ? `Square Invoice #${ticket.squareInvoiceNumber}`
                        : "Square invoice (not created yet)"}
                    </div>
                    <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                      {ticket.squareStatus
                        ? `${squareStatusLabel(ticket.squareStatus)} · ${formatMoney(ticket.totalPaidAmount)} paid of ${formatMoney(ticket.totalAmount)}`
                        : ticket.estimatedRangeLabel
                          ? `Website estimate: ${ticket.estimatedRangeLabel} · 50% deposit locks Baking`
                          : "Set total below — Square splits 50% deposit now + 50% day before pickup"}
                    </p>
                  </div>
                </div>

                {ticket.squareInvoiceUrl ? (
                  <a
                    className="btn-soft"
                    href={ticket.squareInvoiceUrl}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <span>Open in Square</span>
                    <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </a>
                ) : null}
              </div>

              {/* Quick Price + Live 50% Deposit / Balance Split */}
              <div className="field-group">
                <div className="grid grid-cols-1 sm:grid-cols-2">
                  <div className="field-row">
                    <label className="field-label" htmlFor="studio-quick-total">
                      Order Total ($)
                    </label>
                    <input
                      className="field-input mono-num text-lg font-semibold"
                      id="studio-quick-total"
                      inputMode="decimal"
                      onChange={(e) => handleTotalChange(e.target.value)}
                      placeholder="320"
                      type="text"
                      value={totalInput}
                    />
                  </div>
                  <div className="field-row">
                    <div className="flex items-center justify-between">
                      <label className="field-label" htmlFor="studio-quick-deposit">
                        Deposit Due Now (50% default)
                      </label>
                      {depositManuallyEdited ? (
                        <button
                          className="text-xs font-medium underline"
                          onClick={() => {
                            setDepositManuallyEdited(false);
                            setDepositInput(
                              parsedTotal > 0 ? String(roundMoney(parsedTotal * 0.5)) : "",
                            );
                          }}
                          style={{ color: "var(--brand-gold-deep)" }}
                          type="button"
                        >
                          Reset 50%
                        </button>
                      ) : null}
                    </div>
                    <input
                      className="field-input mono-num"
                      id="studio-quick-deposit"
                      inputMode="decimal"
                      onChange={(e) => {
                        setDepositManuallyEdited(true);
                        setDepositInput(e.target.value);
                      }}
                      placeholder="160"
                      type="text"
                      value={depositManuallyEdited ? depositInput : parsedDeposit > 0 ? String(parsedDeposit) : ""}
                    />
                  </div>
                </div>

                <div
                  className="field-row !flex-row items-center justify-between"
                  style={{ background: "var(--bg-card)" }}
                >
                  <span className="text-xs font-medium" style={{ color: "var(--ink-secondary)" }}>
                    Remaining balance (due the day before {friendlyDate(eventDate || ticket.eventDate)})
                  </span>
                  <span className="mono-num text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                    {formatMoney(computedBalance)}
                  </span>
                </div>
              </div>

              {/* Expandable <details> Recipe & Labor Presets + Deep 6-Stage Quote Engine Link */}
              <details
                className="rounded-2xl p-3.5"
                style={{
                  background: "var(--bg-inset)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold">
                  <span className="inline-flex items-center gap-2">
                    <Sparkles
                      className="h-4 w-4"
                      strokeWidth={1.75}
                      style={{ color: "var(--brand-gold-deep)" }}
                    />
                    <span>Recipe &amp; Size Quick-Add Presets</span>
                  </span>
                  <span className="text-xs font-medium" style={{ color: "var(--ink-muted)" }}>
                    Tap to add
                  </span>
                </summary>

                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {recipePresets.map((preset) => (
                    <button
                      className="flex items-center justify-between rounded-xl p-2.5 text-left transition-transform active:scale-98"
                      key={preset.id}
                      onClick={() => {
                        const nextTotal = roundMoney(parsedTotal + preset.basePrice);
                        handleTotalChange(String(nextTotal));
                      }}
                      style={{
                        background: "var(--bg-card)",
                        border: "1px solid var(--hairline)",
                      }}
                      type="button"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate text-xs font-semibold">{preset.label}</div>
                        <div
                          className="truncate text-[11px]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {preset.description}
                        </div>
                      </div>
                      <span
                        className="mono-num inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold"
                        style={{
                          background: "var(--brand-gold-soft)",
                          color: "var(--brand-gold-deep)",
                        }}
                      >
                        <Plus className="h-3 w-3" strokeWidth={2} />${preset.basePrice}
                      </span>
                    </button>
                  ))}
                </div>

                {ticket.inquiryId ? (
                  <div
                    className="mt-3 flex items-center justify-between gap-2 pt-3"
                    style={{ borderTop: "1px solid var(--hairline)" }}
                  >
                    <span className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                      Complex tiered wedding or custom sculpted labor?
                    </span>
                    <Link
                      className="inline-flex items-center gap-1.5 text-xs font-semibold underline"
                      href={`/admin/inquiries/${ticket.inquiryId}/quote`}
                      style={{ color: "var(--brand-gold-deep)" }}
                    >
                      <Calculator className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Build quote</span>
                    </Link>
                  </div>
                ) : null}
              </details>

              {/* Multi-Order Support: Add Tasting / Rental Order from an Inquiry without hiding it */}
              {ticket.kind === "inquiry" && ticket.inquiryId ? (
                <details
                  className="rounded-2xl p-3.5"
                  style={{
                    background: "var(--bg-inset)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold">
                    <span>+ Add Tasting, Rental, or Add-On Order</span>
                    <span className="text-xs font-medium" style={{ color: "var(--ink-muted)" }}>
                      Keeps inquiry open
                    </span>
                  </summary>
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="field-label" htmlFor="studio-linked-kind">
                        Order Kind
                      </label>
                      <select
                        className="field-input"
                        id="studio-linked-kind"
                        onChange={(e) => {
                          const next = e.target.value as "tasting" | "rental" | "other";
                          setLinkedOrderKind(next);
                          if (next === "tasting") {
                            setLinkedOrderLabel("Cake Tasting Box");
                            setLinkedOrderAmount("20");
                          } else if (next === "rental") {
                            setLinkedOrderLabel("Cake Stand Rental");
                          }
                        }}
                        value={linkedOrderKind}
                      >
                        <option value="tasting">Tasting</option>
                        <option value="rental">Rental</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="field-label" htmlFor="studio-linked-price">
                        Price ($)
                      </label>
                      <input
                        className="field-input mono-num"
                        id="studio-linked-price"
                        inputMode="decimal"
                        onChange={(e) => setLinkedOrderAmount(e.target.value)}
                        value={linkedOrderAmount}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor="studio-linked-label">
                        Item Description
                      </label>
                      <input
                        className="field-input"
                        id="studio-linked-label"
                        onChange={(e) => setLinkedOrderLabel(e.target.value)}
                        value={linkedOrderLabel}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor="studio-linked-date">
                        Pickup Date
                      </label>
                      <input
                        className="field-input"
                        id="studio-linked-date"
                        onChange={(e) => setLinkedOrderDate(e.target.value)}
                        type="date"
                        value={linkedOrderDate}
                      />
                    </div>
                  </div>
                  <div className="mt-3 flex justify-end">
                    <button
                      className="btn-soft"
                      disabled={isPending}
                      onClick={handleCreateLinkedOrder}
                      type="button"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>{isBusy("linked") ? "Creating…" : "Create Linked Order"}</span>
                    </button>
                  </div>
                </details>
              ) : null}

              {/* Credit Toward Main Order (for Tasting / Rental / Other orders) */}
              {ticket.kind === "order" && ticket.orderId && ticket.orderKind !== "main" ? (
                <div
                  className="space-y-2.5 rounded-2xl p-3.5"
                  style={{
                    background: "var(--bg-inset)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  <div className="studio-h3">Credit Toward Main Order</div>
                  <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                    Apply this {ticket.orderKind} payment (e.g. $20 tasting) toward a main order&apos;s balance.
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-[1fr_7rem_auto] sm:items-end">
                    <div>
                      <label className="field-label" htmlFor="studio-credit-target">
                        Target Main Order
                      </label>
                      <select
                        className="field-input"
                        id="studio-credit-target"
                        onChange={(e) => setCreditTargetId(e.target.value)}
                        value={creditTargetId}
                      >
                        <option value="">No credit applied</option>
                        {allOrderTickets
                          .filter(
                            (candidate) =>
                              candidate.orderId &&
                              candidate.orderId !== ticket.orderId &&
                              candidate.orderKind === "main",
                          )
                          .map((candidate) => (
                            <option key={candidate.orderId} value={candidate.orderId ?? ""}>
                              {candidate.clientName} · {candidate.eventType} ({friendlyDate(candidate.eventDate)})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="field-label" htmlFor="studio-credit-amount">
                        Credit ($)
                      </label>
                      <input
                        className="field-input mono-num"
                        id="studio-credit-amount"
                        inputMode="decimal"
                        onChange={(e) => setCreditAmountInput(e.target.value)}
                        value={creditAmountInput}
                      />
                    </div>
                    <button
                      className="btn-soft"
                      disabled={isPending}
                      onClick={handleApplyOrderCredit}
                      type="button"
                    >
                      {isBusy("credit") ? "Saving…" : "Save Credit"}
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Primary Square Draft & Fallback Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    className="btn-soft"
                    disabled={isPending || parsedTotal <= 0}
                    onClick={() => handlePriceAndSquare(false)}
                    type="button"
                  >
                    <span>{isBusy("price") ? "Saving…" : "Save Quote Price"}</span>
                  </button>

                  <button
                    className="btn-soft"
                    onClick={handleCopySquareSummary}
                    type="button"
                  >
                    {copiedSquareText ? (
                      <Check className="h-4 w-4" strokeWidth={1.75} />
                    ) : (
                      <Copy className="h-4 w-4" strokeWidth={1.75} />
                    )}
                    <span>{copiedSquareText ? "Copied for Square!" : "Copy for Square"}</span>
                  </button>
                </div>

                <button
                  className="btn-island"
                  disabled={isPending || parsedTotal <= 0}
                  onClick={() => handlePriceAndSquare(true)}
                  type="button"
                >
                  <span className="btn-island-circle">
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </span>
                  <span>
                    {isBusy("push")
                      ? "Pushing…"
                      : squareConfigured
                        ? "Push Draft to Square"
                        : "Save & Copy for Square"}
                  </span>
                </button>
              </div>
            </div>
          ) : null}

          {activeTab === "reply" ? (
            <div className="space-y-4">
              {/* Returning VIP Hospitality Callout */}
              {ticket.vip.isReturningVip ? (
                <div
                  className="rounded-2xl p-3.5"
                  style={{
                    background: "var(--brand-gold-soft)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: "var(--brand-gold-deep)" }}>
                    <Award className="h-4 w-4" strokeWidth={1.75} />
                    <span>Returning VIP Client · {ticket.vip.badgeLabel}</span>
                  </div>
                  {ticket.vip.pastFlavorNotes.length > 0 ? (
                    <p className="mt-1 text-xs" style={{ color: "var(--ink-primary)" }}>
                      Past favorites: {ticket.vip.pastFlavorNotes.join(" · ")}
                    </p>
                  ) : null}
                  {ticket.vip.customerNotes ? (
                    <p className="mt-0.5 text-xs" style={{ color: "var(--ink-secondary)" }}>
                      Note: {ticket.vip.customerNotes}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {/* Missing-Detail Checklist */}
              <div
                className="rounded-2xl p-3.5"
                style={{
                  background:
                    ticket.intakeReview.missingFlags.length > 0
                      ? "var(--brand-rose-soft)"
                      : "var(--brand-sage-soft)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                    {ticket.intakeReview.missingFlags.length > 0
                      ? "Check these details before you quote"
                      : "Everything you need to quote is here"}
                  </span>
                  <span className="text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                    {ticket.intakeReview.reviewedBy === "hydrogen" ? "Checked by the helper" : "Quick check"}
                  </span>
                </div>

                {ticket.intakeReview.missingFlags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {ticket.intakeReview.missingFlags.map((flag) => (
                      <button
                        className="inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-sm font-medium"
                        key={flag}
                        onClick={() => {
                          if (!replyDraft.toLowerCase().includes(flag.toLowerCase())) {
                            setReplyDraft(`${replyDraft.trim()} Also, could you confirm: ${flag.toLowerCase()}?`);
                          }
                        }}
                        style={{
                          background: "var(--bg-card)",
                          color: "var(--brand-rose-deep)",
                        }}
                        type="button"
                      >
                        <AlertCircle className="h-3 w-3" strokeWidth={1.75} />
                        <span>{flag}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                {ticket.intakeReview.attentionNotes.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
                    {ticket.intakeReview.attentionNotes.map((note) => (
                      <li key={note}>• {note}</li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {/* Draft only: it lands in the box below for Melissa to edit and send herself. */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    className={AI_BUTTON_CLASS}
                    disabled={draftCall.status === "loading"}
                    onClick={handleDraftReply}
                    type="button"
                  >
                    <Sparkles aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                    <span>{draftCall.status === "loading" ? "Writing…" : "Draft reply"}</span>
                  </button>
                  {draftBeforeAi !== null ? (
                    <button
                      className="btn-soft w-full justify-center sm:w-auto"
                      onClick={() => {
                        setReplyDraft(draftBeforeAi);
                        setDraftBeforeAi(null);
                        setDraftCall({ status: "idle" });
                      }}
                      type="button"
                    >
                      <RotateCcw aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                      <span>Put my message back</span>
                    </button>
                  ) : null}
                </div>
                <div aria-live="polite">
                  {draftCall.status === "error" ? (
                    <p className="text-sm font-medium" style={{ color: "var(--brand-rose-deep)" }}>
                      {draftCall.message}
                    </p>
                  ) : null}
                  {draftCall.status === "done" ? (
                    <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                      {draftCall.data}
                    </p>
                  ) : null}
                </div>
              </div>

              {/* Editable Follow-Up Message */}
              <div className="field-group">
                <div className="field-row">
                  <label className="field-label" htmlFor="studio-reply-subject">
                    Email Subject
                  </label>
                  <AutoGrowTextarea
                    className="field-input"
                    id="studio-reply-subject"
                    minRows={1}
                    onChange={(e) => setEmailSubject(e.target.value.replace(/\s*\n\s*/g, " "))}
                    singleLine
                    value={emailSubject}
                  />
                </div>
                <div className="field-row">
                  <label className="field-label" htmlFor="studio-reply-body">
                    Personal Text / Email Message
                  </label>
                  <AutoGrowTextarea
                    className="field-input !min-h-[6rem]"
                    id="studio-reply-body"
                    minRows={4}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    value={replyDraft}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {liveMailtoHref ? (
                    <a className="btn-soft" href={liveMailtoHref} onClick={() => window.setTimeout(clearReplyDraft, 0)}>
                      <Mail className="h-4 w-4" strokeWidth={1.75} />
                      <span>Send Email</span>
                    </a>
                  ) : null}

                  <button
                    className="btn-soft"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(replyDraft);
                        setCopiedReply(true);
                        window.setTimeout(() => setCopiedReply(false), 2000);
                      } catch {
                        // ignore
                      }
                    }}
                    type="button"
                  >
                    {copiedReply ? (
                      <Check className="h-4 w-4" strokeWidth={1.75} />
                    ) : (
                      <Copy className="h-4 w-4" strokeWidth={1.75} />
                    )}
                    <span>{copiedReply ? "Copied!" : "Copy Text"}</span>
                  </button>
                </div>

                {liveSmsHref ? (
                  <a className="btn-island" href={liveSmsHref} onClick={() => window.setTimeout(clearReplyDraft, 0)}>
                    <span className="btn-island-circle">
                      <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} />
                    </span>
                    <span>Text via Messages</span>
                  </a>
                ) : (
                  <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                    Add a 10-digit phone number to open iOS/macOS Messages
                  </span>
                )}
              </div>

              {/* Picked-Up Google Review Link Ask OR Linked Status */}
              {ticket.stage === "picked-up" && !ticket.hasLeftReview ? (
                <div
                  className="space-y-3 rounded-2xl p-4"
                  style={{
                    background: "var(--brand-gold-soft)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Star
                        className="h-4 w-4"
                        strokeWidth={1.75}
                        style={{ color: "var(--brand-gold-deep)" }}
                      />
                      <span className="studio-h3">Thank-You &amp; Google Review Ask</span>
                    </div>
                    <span className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                      Not yet reviewed
                    </span>
                  </div>

                  <AutoGrowTextarea
                    aria-label="Google review thank-you text"
                    className="field-input !min-h-[4.75rem]"
                    minRows={3}
                    onChange={(e) => setReviewDraft(e.target.value)}
                    value={reviewDraft}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      className="btn-soft"
                      disabled={isPending}
                      onClick={() => handleToggleReviewed(true)}
                      type="button"
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Mark Already Reviewed</span>
                    </button>

                    {liveReviewSmsHref ? (
                      <a className="btn-island" href={liveReviewSmsHref}>
                        <span className="btn-island-circle">
                          <Send className="h-3.5 w-3.5" strokeWidth={2} />
                        </span>
                        <span>Text Google Review Link</span>
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : ticket.stage === "picked-up" && ticket.hasLeftReview ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4"
                  style={{
                    background: "var(--brand-sage-soft)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  <div className="flex items-center gap-2">
                    <Star
                      className="h-4 w-4"
                      strokeWidth={1.75}
                      style={{ color: "var(--brand-sage)" }}
                    />
                    <div>
                      <div className="studio-h3">5-Star Google Review Linked</div>
                      <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                        Ready to clear from your Board whenever you&apos;d like.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      className="btn-soft"
                      disabled={isPending}
                      onClick={() => handleToggleReviewed(false)}
                      type="button"
                    >
                      Undo mark
                    </button>
                    {ticket.orderId ? (
                      <button
                        className="btn-soft"
                        disabled={isPending}
                        onClick={handleClearPickedUp}
                        type="button"
                      >
                        <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Clear from Board</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Persistent Ticket Sheet Footer: Full Record Link + Close / Clear Actions */}
          <div
            className="mt-5 space-y-3 pt-4"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            {confirmingClose ? (
              <div
                className="space-y-3 rounded-2xl p-3.5"
                style={{
                  background: "var(--brand-rose-soft)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <div>
                  <p className="text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                    {ticket.stage === "baking"
                      ? "Cancel this order & remove from Board & Calendar?"
                      : "Close & remove from Board?"}
                  </p>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--ink-secondary)" }}>
                    History stays saved in Clients. Its calendar entry is removed too.
                  </p>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="field-label" htmlFor="studio-close-reason">
                      Close Reason
                    </label>
                    <select
                      className="field-input"
                      id="studio-close-reason"
                      onChange={(e) => setCloseReason(e.target.value as StudioCloseReason)}
                      value={closeReason}
                    >
                      <option value="no_response">No response</option>
                      <option value="customer_declined">Customer declined</option>
                      <option value="melissa_declined">Melissa declined</option>
                      <option value="scam_spam">Scam / spam</option>
                      <option value="other">Other</option>
                    </select>
                  </div>

                  {ticket.kind === "order" && ticket.totalPaidAmount > 0 ? (
                    <div>
                      <span className="field-label block">
                        Paid Deposit ({formatMoney(ticket.totalPaidAmount)})
                      </span>
                      <div className="mt-1 grid grid-cols-2 gap-1.5">
                        <button
                          aria-pressed={depositDisposition === "keep"}
                          className="min-h-11 rounded-xl px-2.5 text-sm font-semibold"
                          onClick={() => setDepositDisposition("keep")}
                          style={{
                            background:
                              depositDisposition === "keep" ? "var(--ink-primary)" : "var(--bg-card)",
                            color:
                              depositDisposition === "keep" ? "var(--bg-canvas)" : "var(--ink-primary)",
                          }}
                          type="button"
                        >
                          Keep Deposit
                        </button>
                        <button
                          aria-pressed={depositDisposition === "refund"}
                          className="min-h-11 rounded-xl px-2.5 text-sm font-semibold"
                          onClick={() => setDepositDisposition("refund")}
                          style={{
                            background:
                              depositDisposition === "refund"
                                ? "var(--brand-rose-deep)"
                                : "var(--bg-card)",
                            color:
                              depositDisposition === "refund" ? "#FFFFFF" : "var(--ink-primary)",
                          }}
                          type="button"
                        >
                          Record Refund
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                {ticket.squareInvoiceNumber ? (
                  <label className="flex items-center gap-2 text-xs font-medium" style={{ color: "var(--ink-primary)" }}>
                    <input
                      checked={cancelSquareOnClose}
                      onChange={(e) => setCancelSquareOnClose(e.target.checked)}
                      type="checkbox"
                    />
                    <span>
                      Also cancel open Square invoice #{ticket.squareInvoiceNumber}
                      {!squareConfigured ? " (Square API not configured)" : ""}
                    </span>
                  </label>
                ) : null}

                <div className="flex items-center justify-end gap-2">
                  <button
                    className="btn-soft"
                    disabled={isPending}
                    onClick={() => setConfirmingClose(false)}
                    type="button"
                  >
                    Keep Open
                  </button>
                  <button
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-transform active:scale-95"
                    disabled={isPending}
                    onClick={handleConfirmCloseTicket}
                    style={{
                      background: "var(--brand-rose-deep)",
                      color: "#FFFFFF",
                    }}
                    type="button"
                  >
                    <span>{isBusy("close") ? "Closing…" : "Confirm Close"}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Link
                  className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
                  href={
                    ticket.orderId
                      ? `/admin/orders/${ticket.orderId}`
                      : `/admin/inquiries/${ticket.inquiryId}`
                  }
                  style={{ color: "var(--ink-secondary)" }}
                >
                  <span>Open full {ticket.orderId ? "order" : "inquiry"} record</span>
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                </Link>

                {ticket.stage === "picked-up" && ticket.orderId ? (
                  <button
                    className="btn-soft"
                    disabled={isPending}
                    onClick={handleClearPickedUp}
                    type="button"
                  >
                    <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{isBusy("clear") ? "Clearing…" : "Clear from Board"}</span>
                  </button>
                ) : ticket.stage !== "picked-up" ? (
                  <button
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors"
                    disabled={isPending}
                    onClick={() => setConfirmingClose(true)}
                    style={{
                      background: "var(--bg-inset)",
                      border: "1px solid var(--hairline)",
                      color: "var(--brand-rose-deep)",
                    }}
                    type="button"
                  >
                    <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>
                      {ticket.stage === "baking" ? "Cancel Order" : "No Response / Close"}
                    </span>
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
