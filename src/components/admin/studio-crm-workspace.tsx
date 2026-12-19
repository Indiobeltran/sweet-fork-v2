"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  BarChart3,
  Bell,
  Check,
  ChevronDown,
  CreditCard,
  ExternalLink,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  X,
} from "lucide-react";

import {
  createStudioClientAction,
  saveStudioClientProfile,
  toggleStudioClientReviewedAction,
} from "@/app/admin/(protected)/studio/actions";
import { SubmitButton } from "@/components/admin/submit-button";
import { formatDate, toTitleCase } from "@/lib/utils";
import type { Enums } from "@/types/supabase.generated";

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface DialogHTMLAttributes<T> {
    closedby?: "any" | "closerequest" | "none";
  }
}

export type StudioPulseTile = {
  detail: string;
  key: "booked-ahead" | "open-quotes" | "completed-revenue";
  label: string;
  valueLabel: string;
};

export type StudioSquareInvoiceEntry = {
  amountLabel: string;
  eventDate: string;
  invoiceNumber: string | null;
  invoiceStatus: string;
  invoiceUrl: string | null;
  orderId: string;
  paymentStatus: Enums<"payment_status">;
};

export type StudioClientOrderItem = {
  eventDate: string;
  eventType: string;
  fulfillmentMethod: Enums<"fulfillment_method">;
  id: string;
  itemsSummary: string;
  paymentStatus: Enums<"payment_status">;
  status: Enums<"order_status">;
  totalAmount: number;
  totalLabel: string;
};

export type StudioClientInquiryItem = {
  eventDate: string;
  eventType: string;
  id: string;
  itemsSummary: string;
  referenceCode: string;
  status: Enums<"inquiry_status">;
  submittedAt: string;
};

export type StudioClientLinkedReview = {
  carouselExcerpt: string;
  comment: string;
  createdAt: string;
  isPublished: boolean;
  reviewerName: string;
  source: "gbp" | "testimonial" | "manual";
  starRating: number;
};

export type StudioCrmClient = {
  defaultFulfillmentMethod: Enums<"fulfillment_method"> | null;
  email: string | null;
  flavorAndProductTags: string[];
  fullName: string;
  id: string;
  inquiries: StudioClientInquiryItem[];
  instagramHandle: string | null;
  isFiveStarReviewer: boolean;
  isRepeat: boolean;
  lastTouchAt: string | null;
  leadSource: string | null;
  lifetimeSpend: number;
  lifetimeSpendLabel: string;
  linkedReview: StudioClientLinkedReview | null;
  monogram: string;
  notes: string | null;
  orderCount: number;
  orders: StudioClientOrderItem[];
  phone: string | null;
  preferredContact: Enums<"contact_preference">;
  squareInvoiceCount: number;
  squareInvoices: StudioSquareInvoiceEntry[];
};

type ClientFilterKey = "all" | "repeat" | "reviewers" | "awaiting-review";

type StudioCrmWorkspaceProps = {
  clients: StudioCrmClient[];
  initialClientId: string | null;
  notice: string | null;
  pulseTiles: StudioPulseTile[];
  reviewRequestUrl: string;
};

const STUDIO_NOTICES: Record<string, { message: string; tone: "ok" | "warn" }> = {
  "client-created": {
    message: "Client added.",
    tone: "ok",
  },
  "client-error": {
    message: "Unable to save client profile. Check the client name and try again.",
    tone: "warn",
  },
  "client-review-cleared": {
    message: "Removed manual Google review mark for this client.",
    tone: "ok",
  },
  "client-reviewed": {
    message: "Marked as a 5-star Google reviewer.",
    tone: "ok",
  },
  "client-saved": {
    message: "Client contact preferences and hospitality notes saved.",
    tone: "ok",
  },
};

function normalizeSmsDigits(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) {
    return digits;
  }
  if (digits.length === 10) {
    return `+1${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }
  return digits;
}

function buildThankYouSmsHref(
  phone: string,
  fullName: string,
  reviewRequestUrl: string,
): string {
  const firstName = fullName.trim().split(/\s+/)[0] || "there";
  const cleanPhone = normalizeSmsDigits(phone);
  const message = `Hi ${firstName}! Thank you so much for letting me bake for your celebration — it was a joy creating your order at The Sweet Fork. If you have a quick moment, a Google review means the world to my small bakery: ${reviewRequestUrl}`;
  return `sms:${cleanPhone}?body=${encodeURIComponent(message)}`;
}

function GoldStarBadge({ label = "5-Star Reviewer" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-gold-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--brand-gold-deep)]">
      <svg
        viewBox="0 0 20 20"
        className="h-3.5 w-3.5 fill-[var(--brand-gold)] text-[var(--brand-gold)]"
        aria-hidden="true"
      >
        <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.184 3.643a1 1 0 00.95.69h3.831c.969 0 1.371 1.24.588 1.81l-3.1 2.252a1 1 0 00-.364 1.118l1.184 3.643c.3.921-.755 1.688-1.54 1.118l-3.1-2.252a1 1 0 00-1.175 0l-3.1 2.252c-.784.57-1.838-.197-1.539-1.118l1.184-3.643a1 1 0 00-.364-1.118L2.49 9.07c-.783-.57-.38-1.81.588-1.81h3.83a1 1 0 00.951-.69l1.19-3.643z" />
      </svg>
      <span>{label}</span>
    </span>
  );
}

export function StudioCrmWorkspace({
  clients,
  initialClientId,
  notice,
  pulseTiles,
  reviewRequestUrl,
}: Readonly<StudioCrmWorkspaceProps>) {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<ClientFilterKey>("all");
  const [selectedClientId, setSelectedClientId] = useState<string | null>(initialClientId);

  const clientDialogRef = useRef<HTMLDialogElement | null>(null);

  const selectedClient = useMemo(
    () => (selectedClientId ? clients.find((c) => c.id === selectedClientId) ?? null : null),
    [clients, selectedClientId],
  );

  useEffect(() => {
    if (initialClientId && clients.some((c) => c.id === initialClientId)) {
      setSelectedClientId(initialClientId);
      const dialog = clientDialogRef.current;
      if (dialog && !dialog.open) {
        dialog.showModal();
      }
    }
  }, [initialClientId, clients]);

  const openClientSheet = (clientId: string) => {
    setSelectedClientId(clientId);
    const dialog = clientDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  };

  const closeClientSheet = () => {
    const dialog = clientDialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    setSelectedClientId(null);
  };

  const filteredClients = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return clients.filter((client) => {
      if (activeFilter === "repeat" && !client.isRepeat) {
        return false;
      }
      if (activeFilter === "reviewers" && !client.isFiveStarReviewer) {
        return false;
      }
      if (
        activeFilter === "awaiting-review" &&
        (client.linkedReview !== null || client.orderCount === 0)
      ) {
        return false;
      }

      if (!query) {
        return true;
      }

      const haystack = [
        client.fullName,
        client.email ?? "",
        client.phone ?? "",
        client.instagramHandle ?? "",
        client.notes ?? "",
        ...client.flavorAndProductTags,
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(query);
    });
  }, [clients, activeFilter, searchQuery]);

  const noticeInfo = notice ? STUDIO_NOTICES[notice] ?? null : null;
  const [noticeVisible, setNoticeVisible] = useState(true);

  useEffect(() => {
    if (!notice) return;
    // Same as AdminNoticeBanner: a refresh or bookmark must not replay the message.
    const url = new URL(window.location.href);
    if (url.searchParams.has("notice")) {
      url.searchParams.delete("notice");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
    const timer = window.setTimeout(() => setNoticeVisible(false), noticeInfo?.tone === "warn" ? 10000 : 5000);
    return () => window.clearTimeout(timer);
  }, [notice, noticeInfo?.tone]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-3 pb-28 pt-2 sm:px-5">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="studio-h1">Studio & Client Book</h1>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">
            Revenue pulse, boutique bakery CRM, flavor memory, Square invoices, and review follow-ups.
          </p>
        </div>
        <span className="mono-num text-xs font-medium text-[var(--ink-muted)]">
          {clients.length} {clients.length === 1 ? "client" : "clients"} on file
        </span>
      </header>

      {/* Save feedback: a short toast above the dock so it is seen wherever she scrolled. */}
      <div aria-live="polite" className="board-move-toast" role="status">
        {noticeInfo && noticeVisible ? (
          <div
            className="flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-medium"
            style={{ background: "var(--ink-primary)", boxShadow: "var(--shadow-dock)", color: "var(--bg-canvas)" }}
          >
            {noticeInfo.message}
          </div>
        ) : null}
      </div>

      {/* =====================================================================
          1. REVENUE PULSE STRIP (3-Tile .well-tray)
          ===================================================================== */}
      <section aria-label="Revenue Pulse">
        <div className="well-tray grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {pulseTiles.map((tile) => (
            <div key={tile.key} className="pass-card flex flex-col justify-between gap-2">
              <span className="text-sm font-medium text-[var(--ink-secondary)]">
                {tile.label}
              </span>
              <p className="mono-num tabular text-2xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-[1.75rem]">
                {tile.valueLabel}
              </p>
              <p className="text-xs text-[var(--ink-muted)]">{tile.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* =====================================================================
          2. BOUTIQUE CLIENT BOOK (Full Bakery CRM)
          ===================================================================== */}
      <section className="space-y-4" aria-label="Client book">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-md">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, phone, or flavor notes..."
              aria-label="Search Client Book"
              className="field-input !rounded-full !pl-10"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "all", label: `All (${clients.length})` },
                {
                  key: "repeat",
                  label: `Repeat (${clients.filter((c) => c.isRepeat).length})`,
                },
                {
                  key: "reviewers",
                  label: `5-Star Reviewers (${clients.filter((c) => c.isFiveStarReviewer).length})`,
                },
                {
                  key: "awaiting-review",
                  label: `Awaiting Review (${
                    clients.filter((c) => !c.linkedReview && c.orderCount > 0).length
                  })`,
                },
              ] as const
            ).map((pill) => {
              const active = activeFilter === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setActiveFilter(pill.key)}
                  className={
                    active
                      ? "btn-island !px-3.5 !py-1.5 text-xs"
                      : "btn-soft !px-3.5 !py-1.5 text-xs"
                  }
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick Add Client Disclosure */}
        <details className="pass-card group !py-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-[var(--ink-secondary)] [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-2 text-[var(--ink-primary)]">
              <UserPlus className="h-4 w-4 text-[var(--brand-gold-deep)]" strokeWidth={1.75} />
              <span>Add Walk-In or Instagram Client</span>
            </span>
            <ChevronDown
              className="h-4 w-4 text-[var(--ink-muted)] transition-transform group-open:rotate-180"
              strokeWidth={1.75}
            />
          </summary>

          <form action={createStudioClientAction} className="mt-3 space-y-3 pt-2">
            <input type="hidden" name="redirectTo" value="/admin/studio" />
            <div className="field-group">
              <div className="field-row sm:grid sm:grid-cols-3 sm:gap-3">
                <div className="space-y-1">
                  <label htmlFor="new-client-name" className="field-label">
                    Full Name
                  </label>
                  <input
                    id="new-client-name"
                    name="fullName"
                    placeholder="e.g. Lauren Mitchell"
                    className="field-input"
                    required
                  />
                </div>
                <div className="mt-2 space-y-1 sm:mt-0">
                  <label htmlFor="new-client-phone" className="field-label">
                    Phone
                  </label>
                  <input
                    id="new-client-phone"
                    name="phone"
                    type="tel"
                    placeholder="(801) 555-0192"
                    className="field-input"
                  />
                </div>
                <div className="mt-2 space-y-1 sm:mt-0">
                  <label htmlFor="new-client-email" className="field-label">
                    Email
                  </label>
                  <input
                    id="new-client-email"
                    name="email"
                    type="email"
                    placeholder="lauren@example.com"
                    className="field-input"
                  />
                </div>
              </div>
              <div className="field-row sm:grid sm:grid-cols-3 sm:gap-3">
                <div className="space-y-1">
                  <label htmlFor="new-client-pref" className="field-label">
                    Preferred Channel
                  </label>
                  <select id="new-client-pref" name="preferredContact" className="field-input">
                    <option value="text">Text message</option>
                    <option value="email">Email</option>
                    <option value="phone">Phone call</option>
                  </select>
                </div>
                <div className="mt-2 space-y-1 sm:col-span-2 sm:mt-0">
                  <label htmlFor="new-client-notes" className="field-label">
                    Hospitality & Flavor Notes
                  </label>
                  <input
                    id="new-client-notes"
                    name="notes"
                    placeholder="Loves almond raspberry, prefers less-sweet Swiss meringue..."
                    className="field-input"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <SubmitButton pendingLabel="Saving…" className="btn-island">
                <span className="btn-island-circle" aria-hidden="true">
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                </span>
                <span>Save to Client Book</span>
              </SubmitButton>
            </div>
          </form>
        </details>

        {/* Client Cards Grid */}
        {filteredClients.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredClients.map((client) => (
              <button
                key={client.id}
                type="button"
                onClick={() => openClientSheet(client.id)}
                className="pass-card interactive-pass flex flex-col justify-between gap-3.5 text-left"
              >
                <div className="flex w-full items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-[var(--brand-gold-soft)] text-sm font-semibold text-[var(--brand-gold-deep)]"
                      aria-hidden="true"
                    >
                      {client.monogram}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="studio-h3 truncate">{client.fullName}</h3>
                        {client.isFiveStarReviewer ? <GoldStarBadge /> : null}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                        {[
                          client.phone,
                          client.email,
                          `Prefers ${client.preferredContact}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <p className="mono-num tabular text-sm font-semibold text-[var(--ink-primary)]">
                      {client.lifetimeSpendLabel}
                    </p>
                    <p className="mono-num text-xs text-[var(--ink-muted)]">
                      {client.orderCount} {client.orderCount === 1 ? "order" : "orders"}
                    </p>
                  </div>
                </div>

                {/* Flavor/Product Tags + Square Invoice Count */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--hairline)] pt-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {client.flavorAndProductTags.length > 0 ? (
                      client.flavorAndProductTags.slice(0, 4).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-[var(--bg-inset)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)]"
                        >
                          {tag}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-[var(--ink-muted)]">
                        {client.notes ? client.notes.slice(0, 56) : "No flavor tags recorded yet"}
                      </span>
                    )}
                  </div>

                  <span className="mono-num inline-flex shrink-0 items-center gap-1 rounded-full border border-[color:var(--hairline)] bg-[var(--bg-canvas)] px-2.5 py-0.5 text-xs text-[var(--ink-secondary)]">
                    <Receipt className="h-3 w-3 text-[var(--ink-muted)]" strokeWidth={1.75} />
                    <span>
                      {client.squareInvoiceCount} Square{" "}
                      {client.squareInvoiceCount === 1 ? "invoice" : "invoices"}
                    </span>
                  </span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="pass-card py-12 text-center">
            <p className="text-sm text-[var(--ink-secondary)]">
              No matches.{" "}
              <button
                type="button"
                className="min-h-11 font-semibold text-[var(--ink-primary)] underline underline-offset-4"
                onClick={() => {
                  setSearchQuery("");
                  setActiveFilter("all");
                }}
              >
                Clear search
              </button>
            </p>
          </div>
        )}
      </section>

      {/* =====================================================================
          3. QUIET <details> SYSTEM & ACCESS FOOTER AT BOTTOM
          ===================================================================== */}
      <footer className="pt-4">
        <details className="well-tray group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm font-medium text-[var(--ink-secondary)] [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-2">
              <Settings className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.75} />
              <span>Team & sign-in</span>
            </span>
            <span className="inline-flex items-center gap-1 text-xs text-[var(--ink-muted)]">
              <span>Team, messages, pricing, totals</span>
              <ChevronDown
                className="h-4 w-4 transition-transform group-open:rotate-180"
                strokeWidth={1.75}
              />
            </span>
          </summary>

          <div className="mt-2.5 flex flex-wrap gap-2 border-t border-[color:var(--hairline)] px-2 pb-1 pt-3">
            <Link href="/admin/users" className="btn-soft text-xs">
              <ShieldCheck className="h-4 w-4 text-[var(--ink-secondary)]" strokeWidth={1.75} />
              <span>Who can sign in</span>
            </Link>
            <Link href="/admin/notifications" className="btn-soft text-xs">
              <Bell className="h-4 w-4 text-[var(--ink-secondary)]" strokeWidth={1.75} />
              <span>Message history</span>
            </Link>
            <Link href="/admin/settings" className="btn-soft text-xs">
              <SlidersHorizontal
                className="h-4 w-4 text-[var(--ink-secondary)]"
                strokeWidth={1.75}
              />
              <span>Pricing settings</span>
            </Link>
            <Link href="/admin/reports" className="btn-soft text-xs">
              <BarChart3 className="h-4 w-4 text-[var(--ink-secondary)]" strokeWidth={1.75} />
              <span>Monthly totals</span>
            </Link>
          </div>
        </details>
      </footer>

      {/* =====================================================================
          NATIVE <dialog closedby="any"> CRM CLIENT SHEET
          ===================================================================== */}
      <dialog
        ref={clientDialogRef}
        closedby="any"
        onClose={() => setSelectedClientId(null)}
        className="studio-dialog"
        aria-label={selectedClient ? `${selectedClient.fullName} Client Sheet` : "Client Sheet"}
      >
        {selectedClient ? (
          <div className="flex flex-col">
            {/* Sheet Header */}
            <div className="sticky top-0 z-20 flex items-start justify-between gap-3 border-b border-[color:var(--hairline)] bg-[var(--bg-card)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--brand-gold-soft)] text-sm font-semibold text-[var(--brand-gold-deep)]"
                  aria-hidden="true"
                >
                  {selectedClient.monogram}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="studio-h2 truncate">{selectedClient.fullName}</h2>
                    {selectedClient.isFiveStarReviewer ? <GoldStarBadge /> : null}
                  </div>
                  <p className="mono-num mt-0.5 text-xs text-[var(--ink-secondary)]">
                    {selectedClient.lifetimeSpendLabel} lifetime · {selectedClient.orderCount}{" "}
                    {selectedClient.orderCount === 1 ? "order" : "orders"} ·{" "}
                    {selectedClient.inquiries.length}{" "}
                    {selectedClient.inquiries.length === 1 ? "inquiry" : "inquiries"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={closeClientSheet}
                className="btn-soft !h-11 !min-h-11 !w-11 !p-0"
                aria-label="Close client sheet"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="space-y-5 p-5">
              {/* Direct Contact Actions */}
              <div className="flex flex-wrap items-center gap-2">
                {selectedClient.phone ? (
                  <>
                    <a
                      href={`sms:${normalizeSmsDigits(selectedClient.phone)}`}
                      className="btn-soft text-xs"
                    >
                      <MessageSquare
                        className="h-3.5 w-3.5 text-[var(--brand-gold-deep)]"
                        strokeWidth={1.75}
                      />
                      <span>Text {selectedClient.phone}</span>
                    </a>
                    <a
                      href={`tel:${normalizeSmsDigits(selectedClient.phone)}`}
                      className="btn-soft text-xs"
                    >
                      <Phone
                        className="h-3.5 w-3.5 text-[var(--ink-secondary)]"
                        strokeWidth={1.75}
                      />
                      <span>Call</span>
                    </a>
                  </>
                ) : null}

                {selectedClient.email ? (
                  <a href={`mailto:${selectedClient.email}`} className="btn-soft text-xs">
                    <Mail
                      className="h-3.5 w-3.5 text-[var(--ink-secondary)]"
                      strokeWidth={1.75}
                    />
                    <span>{selectedClient.email}</span>
                  </a>
                ) : null}
              </div>

              {/* Linked Google Review OR Smart "Text Thank-You & Google Review Link" (sms:) */}
              {selectedClient.linkedReview ? (
                <div className="well-tray space-y-2 !p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <GoldStarBadge
                      label={
                        selectedClient.linkedReview.source === "gbp"
                          ? "Linked Google Review"
                          : selectedClient.linkedReview.source === "manual"
                            ? "5-Star Reviewer (Marked)"
                            : "Linked Client Testimonial"
                      }
                    />
                    {selectedClient.linkedReview.source === "manual" ? (
                      <form action={toggleStudioClientReviewedAction}>
                        <input type="hidden" name="redirectTo" value="/admin/studio" />
                        <input type="hidden" name="customerId" value={selectedClient.id} />
                        <input type="hidden" name="reviewed" value="false" />
                        <SubmitButton
                          pendingLabel="Saving…"
                          className="btn-soft !px-2.5 !py-1 text-xs"
                        >
                          Undo review mark
                        </SubmitButton>
                      </form>
                    ) : (
                      <Link
                        href="/admin/website?view=reviews"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      >
                        <span>Manage in Website Studio</span>
                        <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </Link>
                    )}
                  </div>
                  <p className="text-sm leading-relaxed text-[var(--ink-primary)]">
                    {selectedClient.linkedReview.source === "manual"
                      ? selectedClient.linkedReview.comment
                      : `“${selectedClient.linkedReview.comment}”`}
                  </p>
                  <p className="text-xs text-[var(--ink-muted)]">
                    {formatDate(selectedClient.linkedReview.createdAt)} ·{" "}
                    {selectedClient.linkedReview.source === "manual"
                      ? "Marked manually (for historical Google reviews or different display names)"
                      : selectedClient.linkedReview.isPublished
                        ? "Live on homepage carousel"
                        : "Saved in review library"}
                  </p>
                </div>
              ) : (
                <div className="well-tray flex flex-col gap-3 !p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <p className="studio-h3">No Google review linked yet</p>
                    <p className="text-xs text-[var(--ink-secondary)]">
                      Send a thank-you review text, or mark them reviewed if they already posted under another name.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <form action={toggleStudioClientReviewedAction}>
                      <input type="hidden" name="redirectTo" value="/admin/studio" />
                      <input type="hidden" name="customerId" value={selectedClient.id} />
                      <input type="hidden" name="reviewed" value="true" />
                      <SubmitButton pendingLabel="Saving…" className="btn-soft !px-3 !py-1.5 text-xs">
                        <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Mark Reviewed</span>
                      </SubmitButton>
                    </form>
                    {selectedClient.phone ? (
                      <a
                        href={buildThankYouSmsHref(
                          selectedClient.phone,
                          selectedClient.fullName,
                          reviewRequestUrl,
                        )}
                        className="btn-island shrink-0"
                      >
                        <span className="btn-island-circle" aria-hidden="true">
                          <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} />
                        </span>
                        <span>Text Thank-You & Google Review Link</span>
                      </a>
                    ) : selectedClient.email ? (
                      <a
                        href={`mailto:${selectedClient.email}?subject=${encodeURIComponent(
                          "Thank you from The Sweet Fork!",
                        )}&body=${encodeURIComponent(
                          `Hi ${selectedClient.fullName.split(" ")[0] ?? "there"},\n\nThank you so much for letting me bake for your celebration! If you have a quick moment, a Google review means the world to my small bakery:\n${reviewRequestUrl}\n\nWarmly,\nMelissa`,
                        )}`}
                        className="btn-soft shrink-0"
                      >
                        <Mail className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Email Thank-You & Review Link</span>
                      </a>
                    ) : null}
                  </div>
                </div>
              )}

              {/* Inline-Editable Contact, Preferred Channel & Hospitality / Flavor Notes */}
              <form
                key={selectedClient.id}
                action={saveStudioClientProfile}
                className="space-y-3"
              >
                <input type="hidden" name="redirectTo" value="/admin/studio" />
                <input type="hidden" name="customerId" value={selectedClient.id} />

                <div className="field-group">
                  <div className="field-row sm:grid sm:grid-cols-2 sm:gap-3">
                    <div className="space-y-1">
                      <label htmlFor="sheet-full-name" className="field-label">
                        Client Name
                      </label>
                      <input
                        id="sheet-full-name"
                        name="fullName"
                        defaultValue={selectedClient.fullName}
                        className="field-input"
                        required
                      />
                    </div>
                    <div className="mt-2 space-y-1 sm:mt-0">
                      <label htmlFor="sheet-preferred-contact" className="field-label">
                        Preferred Channel
                      </label>
                      <select
                        id="sheet-preferred-contact"
                        name="preferredContact"
                        defaultValue={selectedClient.preferredContact}
                        className="field-input"
                      >
                        <option value="text">Text message</option>
                        <option value="email">Email</option>
                        <option value="phone">Phone call</option>
                      </select>
                    </div>
                  </div>

                  <div className="field-row sm:grid sm:grid-cols-3 sm:gap-3">
                    <div className="space-y-1">
                      <label htmlFor="sheet-phone" className="field-label">
                        Phone
                      </label>
                      <input
                        id="sheet-phone"
                        name="phone"
                        type="tel"
                        defaultValue={selectedClient.phone ?? ""}
                        placeholder="(801) 555-0199"
                        className="field-input"
                      />
                    </div>
                    <div className="mt-2 space-y-1 sm:mt-0">
                      <label htmlFor="sheet-email" className="field-label">
                        Email
                      </label>
                      <input
                        id="sheet-email"
                        name="email"
                        type="email"
                        defaultValue={selectedClient.email ?? ""}
                        placeholder="client@example.com"
                        className="field-input"
                      />
                    </div>
                    <div className="mt-2 space-y-1 sm:mt-0">
                      <label htmlFor="sheet-fulfillment" className="field-label">
                        Usually picks up or delivered
                      </label>
                      <select
                        id="sheet-fulfillment"
                        name="defaultFulfillmentMethod"
                        defaultValue={selectedClient.defaultFulfillmentMethod ?? ""}
                        className="field-input"
                      >
                        <option value="">No default</option>
                        <option value="pickup">Centerville Pickup</option>
                        <option value="delivery">Local Delivery</option>
                      </select>
                    </div>
                  </div>

                  <div className="field-row">
                    <label htmlFor="sheet-instagram" className="field-label">
                      Instagram Handle
                    </label>
                    <input
                      id="sheet-instagram"
                      name="instagramHandle"
                      defaultValue={selectedClient.instagramHandle ?? ""}
                      placeholder="@handle"
                      className="field-input"
                    />
                  </div>

                  <div className="field-row">
                    <label htmlFor="sheet-notes" className="field-label">
                      Hospitality & Flavor Notes
                    </label>
                    <textarea
                      id="sheet-notes"
                      name="notes"
                      rows={3}
                      defaultValue={selectedClient.notes ?? ""}
                      placeholder="Favorite cake & filling pairings, icing sweetness, family birthdays, delivery gate code..."
                      className="field-input"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <SubmitButton pendingLabel="Saving…" className="btn-island">
                    <span className="btn-island-circle" aria-hidden="true">
                      <Check className="h-3.5 w-3.5" strokeWidth={2} />
                    </span>
                    <span>Save Client Notes</span>
                  </SubmitButton>
                </div>
              </form>

              {/* Square Invoice Statuses */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="studio-h3">
                    Square Invoices ({selectedClient.squareInvoices.length})
                  </h3>
                </div>

                {selectedClient.squareInvoices.length > 0 ? (
                  <div className="space-y-2">
                    {selectedClient.squareInvoices.map((inv) => (
                      <div
                        key={`${inv.orderId}-${inv.invoiceNumber ?? "sq"}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[color:var(--hairline)] bg-[var(--bg-inset)] px-3.5 py-2.5 text-sm"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <CreditCard
                              className="h-4 w-4 text-[var(--brand-gold-deep)]"
                              strokeWidth={1.75}
                            />
                            <span className="font-medium text-[var(--ink-primary)]">
                              {inv.invoiceNumber ? `Square #${inv.invoiceNumber}` : "Square Invoice"}
                            </span>
                            <span className="rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                              {inv.invoiceStatus}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--ink-muted)]">
                            Event {formatDate(inv.eventDate)} · {toTitleCase(inv.paymentStatus)}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="mono-num font-semibold text-[var(--ink-primary)]">
                            {inv.amountLabel}
                          </span>
                          {inv.invoiceUrl ? (
                            <a
                              href={inv.invoiceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="btn-soft !px-2.5 !py-1 text-xs"
                            >
                              <span>Open</span>
                              <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                            </a>
                          ) : (
                            <Link
                              href={`/admin/orders/${inv.orderId}`}
                              className="btn-soft !px-2.5 !py-1 text-xs"
                            >
                              <span>Order</span>
                              <ArrowUpRight className="h-3 w-3" strokeWidth={1.75} />
                            </Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-2xl border border-[color:var(--hairline)] bg-[var(--bg-inset)] px-3.5 py-3 text-xs text-[var(--ink-muted)]">
                    No Square invoice references saved on this client’s orders yet.
                  </p>
                )}
              </div>

              {/* Order & Inquiry History */}
              <div className="space-y-2.5">
                <h3 className="studio-h3">Order & Inquiry History</h3>

                {selectedClient.orders.length === 0 && selectedClient.inquiries.length === 0 ? (
                  <p className="rounded-2xl border border-[color:var(--hairline)] bg-[var(--bg-inset)] px-3.5 py-3 text-xs text-[var(--ink-muted)]">
                    No orders or inquiries linked yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedClient.orders.map((order) => (
                      <Link
                        key={order.id}
                        href={`/admin/orders/${order.id}`}
                        className="interactive-pass flex items-center justify-between gap-3 rounded-2xl border border-[color:var(--hairline)] bg-[var(--bg-inset)] px-3.5 py-3 text-sm"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[var(--ink-primary)]">
                              {toTitleCase(order.eventType)} Order
                            </span>
                            <span className="rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-xs text-[var(--ink-secondary)]">
                              {toTitleCase(order.status)}
                            </span>
                          </div>
                          <p className="truncate text-xs text-[var(--ink-secondary)]">
                            {formatDate(order.eventDate)}
                            {order.itemsSummary ? ` · ${order.itemsSummary}` : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="mono-num font-semibold text-[var(--ink-primary)]">
                            {order.totalLabel}
                          </span>
                          <ArrowUpRight
                            className="h-4 w-4 text-[var(--ink-muted)]"
                            strokeWidth={1.75}
                          />
                        </div>
                      </Link>
                    ))}

                    {selectedClient.inquiries.map((inquiry) => (
                      <Link
                        key={inquiry.id}
                        href={`/admin/inquiries/${inquiry.id}`}
                        className="interactive-pass flex items-center justify-between gap-3 rounded-2xl border border-[color:var(--hairline)] bg-[var(--bg-card)] px-3.5 py-2.5 text-sm"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="mono-num text-xs font-semibold text-[var(--ink-secondary)]">
                              {inquiry.referenceCode}
                            </span>
                            <span className="font-medium text-[var(--ink-primary)]">
                              {toTitleCase(inquiry.eventType)} Inquiry
                            </span>
                            <span className="rounded-full bg-[var(--bg-inset)] px-2 py-0.5 text-xs text-[var(--ink-secondary)]">
                              {toTitleCase(inquiry.status)}
                            </span>
                          </div>
                          <p className="truncate text-xs text-[var(--ink-muted)]">
                            Event {formatDate(inquiry.eventDate)}
                            {inquiry.itemsSummary ? ` · ${inquiry.itemsSummary}` : ""}
                          </p>
                        </div>
                        <ArrowUpRight
                          className="h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                          strokeWidth={1.75}
                        />
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}
