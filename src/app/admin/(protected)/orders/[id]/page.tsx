import Link from "next/link";
import { notFound } from "next/navigation";

import { addOrderNote, addOrderPayment, deleteOrder, updateOrderDetails, updateOrderPayment } from "@/app/admin/(protected)/orders/actions";
import { AdminNoticeBanner } from "@/components/admin/admin-notice-banner";
import { CorrectionButton } from "@/components/admin/decisions/correction-button";
import { OrderDeleteForm } from "@/components/admin/order-delete-form";
import { SubmitButton } from "@/components/admin/submit-button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { requireAdmin } from "@/lib/auth";
import { getOrderDeletionEligibility } from "@/lib/admin/order-deletion";
import { getOrderDetail, type OrderDetail } from "@/lib/admin/orders";
import {
  formatOptionalDateTime,
  getDateInputValue,
  getOrderNextAction,
  getOrderNextActionClasses,
  getOrderStatusClasses,
  getOrderStatusLabel,
  getPaymentRecordStatusClasses,
  getPaymentStatusClasses,
  getPaymentStatusLabel,
  formatOrderMoneySummary,
} from "@/lib/admin/order-workflow";
import { formatFriendlyDate } from "@/lib/admin/friendly-date";
import { formatBusinessDate, getBusinessDateKey } from "@/lib/business-time";
import { formatDate, toTitleCase } from "@/lib/utils";

export const metadata = {
  title: "Order Detail",
};

type AdminOrderDetailPageProps = {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function SectionCard({
  children,
  id,
  title,
}: Readonly<{
  children: React.ReactNode;
  id?: string;
  title: string;
}>) {
  return (
    <section
      id={id}
      className="scroll-mt-24 rounded-[1.75rem] border border-charcoal/10 bg-white/88 p-4 shadow-soft sm:p-5"
    >
      <h2 className="font-serif text-[2rem] tracking-[-0.04em] text-charcoal sm:text-[2.1rem]">
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function getPhoneHref(value: string | null | undefined) {
  const digits = value?.replace(/\D/g, "") ?? "";

  if (digits.length < 10) {
    return null;
  }

  return `tel:${digits.length === 10 ? `+1${digits}` : `+${digits}`}`;
}

function getMailtoHref(email: string | null | undefined, orderReference: string) {
  const trimmedEmail = email?.trim();

  if (!trimmedEmail) {
    return null;
  }

  const encodedEmail = encodeURIComponent(trimmedEmail);
  const subject = encodeURIComponent(`${orderReference} order follow-up`);

  return `mailto:${encodedEmail}?subject=${subject}`;
}

function getOrderAttentionText(detail: OrderDetail) {
  if (detail.status === "cancelled") {
    return "This order is cancelled. Review notes before taking any new action.";
  }

  if (detail.paymentStatus !== "paid" && detail.balanceDueAmount > 0) {
    return `Collect or confirm ${formatOrderMoneySummary(detail.balanceDueAmount)} before pickup or delivery.`;
  }

  if (detail.notes.some((note) => note.isPinned)) {
    return "Pinned notes are present. Review them before changing baking or pickup details.";
  }

  if (!detail.fulfillmentWindow) {
    return "Pickup or delivery timing still needs a clear window.";
  }

  if (detail.status === "draft" || detail.status === "quoted") {
    return "Confirm order status, payment plan, and pickup time when the customer is ready.";
  }

  return "No urgent payment issue is showing. Check the notes and pickup details.";
}

function TriageStat({
  label,
  value,
}: Readonly<{
  label: string;
  value: React.ReactNode;
}>) {
  return (
    <div className="rounded-[1.25rem] border border-charcoal/8 bg-white/70 px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-charcoal/45">
        {label}
      </p>
      <div className="mt-2 break-words text-sm font-semibold text-charcoal">{value}</div>
    </div>
  );
}

function QuickLink({
  href,
  children,
  variant = "secondary",
}: Readonly<{
  href: string;
  children: React.ReactNode;
  variant?: "primary" | "secondary";
}>) {
  return (
    <Link
      href={href}
      className={
        variant === "primary"
          ? "inline-flex min-h-12 items-center justify-center rounded-full bg-charcoal px-5 py-3 text-sm font-semibold text-ivory shadow-soft transition hover:bg-charcoal/92"
          : "inline-flex min-h-12 items-center justify-center rounded-full border border-charcoal/12 bg-white/82 px-5 py-3 text-sm font-semibold text-charcoal transition hover:border-charcoal/28 hover:bg-white"
      }
    >
      {children}
    </Link>
  );
}

function DetailRow({
  label,
  value,
}: Readonly<{
  label: string;
  value: React.ReactNode;
}>) {
  return (
    <div className="flex items-start justify-between gap-5 border-b border-charcoal/8 py-3 last:border-none last:pb-0">
      <p className="text-sm text-charcoal/55">{label}</p>
      <div className="max-w-[70%] text-right text-sm font-medium text-charcoal">{value}</div>
    </div>
  );
}

function PaymentMetric({
  label,
  value,
  emphasis = false,
}: Readonly<{
  label: string;
  value: React.ReactNode;
  emphasis?: boolean;
}>) {
  return (
    <div
      className={
        emphasis
          ? "rounded-[1.35rem] border border-gold/25 bg-gold/12 px-4 py-3"
          : "rounded-[1.35rem] border border-charcoal/8 bg-white/72 px-4 py-3"
      }
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-charcoal/45">
        {label}
      </p>
      <div className="mt-2 text-sm font-semibold text-charcoal">{value}</div>
    </div>
  );
}

function PaymentSummaryPanel({ detail }: Readonly<{ detail: OrderDetail }>) {
  return (
    <div className="rounded-[1.6rem] border border-charcoal/8 bg-ivory/70 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
            Payment snapshot
          </p>
          <p className="mt-2 text-sm leading-7 text-charcoal/66">
            Review what has been collected before adding or correcting a payment record.
          </p>
        </div>
        <span
          className={`w-fit rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] ${getPaymentStatusClasses(detail.paymentStatus)}`}
        >
          {getPaymentStatusLabel(detail.paymentStatus)}
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <PaymentMetric label="Order total" value={formatOrderMoneySummary(detail.totalAmount)} />
        <PaymentMetric
          label="Total paid"
          value={formatOrderMoneySummary(detail.paymentSummary.totalPaid)}
        />
        <PaymentMetric
          label="Balance due"
          value={formatOrderMoneySummary(detail.balanceDueAmount)}
          emphasis={detail.balanceDueAmount > 0}
        />
        <PaymentMetric
          label="Deposit required"
          value={formatOrderMoneySummary(detail.depositDueAmount)}
        />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <PaymentMetric
          label="Deposit paid"
          value={formatOrderMoneySummary(detail.paymentSummary.depositPaid)}
        />
        <PaymentMetric
          label="Final paid"
          value={formatOrderMoneySummary(detail.paymentSummary.finalPaid)}
        />
        <PaymentMetric
          label="Other paid"
          value={formatOrderMoneySummary(detail.paymentSummary.otherPaid)}
        />
      </div>
    </div>
  );
}

function SquareInvoicePanel({ detail }: Readonly<{ detail: OrderDetail }>) {
  const hasSquareInvoiceInfo = Boolean(
    detail.squareInvoiceNumber || detail.squareInvoiceStatus || detail.squareInvoiceUrl,
  );

  return (
    <div className="rounded-[1.6rem] border border-charcoal/8 bg-white/82 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
            Square invoice reference
          </p>
          <p className="mt-2 text-sm leading-7 text-charcoal/66">
            {hasSquareInvoiceInfo
              ? "Manual Square details saved on this order."
              : "No Square invoice reference has been saved yet."}
          </p>
        </div>

        {detail.squareInvoiceUrl ? (
          <Link
            href={detail.squareInvoiceUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 w-fit items-center justify-center rounded-full border border-charcoal/12 bg-white px-4 py-2 text-sm font-semibold text-charcoal transition hover:border-charcoal/28 hover:bg-ivory"
          >
            Open Square invoice
          </Link>
        ) : null}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <PaymentMetric
          label="Invoice number"
          value={detail.squareInvoiceNumber ?? "Not set"}
        />
        <PaymentMetric
          label="Invoice status"
          value={detail.squareInvoiceStatus ?? "Not set"}
        />
        <PaymentMetric
          label="Invoice link"
          value={detail.squareInvoiceUrl ? "Saved" : "Not set"}
        />
      </div>
    </div>
  );
}

function getPaymentRecordStatusHelp(status: OrderDetail["payments"][number]["status"]) {
  switch (status) {
    case "pending":
      return "Expected or sent, but not confirmed as paid yet.";
    case "paid":
      return "Collected and counted toward the order balance.";
    case "failed":
      return "Attempt did not go through and does not count as collected.";
    case "refunded":
      return "Returned to the customer and subtracted from collected payments.";
    case "voided":
      return "Cancelled record kept for history and not counted as collected.";
    default:
      return "Review this payment record before relying on it.";
  }
}

function formatPaymentDate(value: string | null) {
  return value ? formatBusinessDate(value) : "Not set";
}

const SUBMIT_PRIMARY =
  "inline-flex h-12 items-center justify-center gap-2 rounded-full bg-charcoal px-5 text-sm font-medium tracking-[0.02em] text-ivory shadow-soft transition hover:bg-charcoal/90 disabled:opacity-60";
const SUBMIT_SECONDARY =
  "inline-flex h-12 items-center justify-center gap-2 rounded-full border border-charcoal/15 bg-ivory/80 px-5 text-sm font-medium tracking-[0.02em] text-charcoal transition hover:border-charcoal/40 hover:bg-white disabled:opacity-60";

const ORDER_NOTICES = {
  "note-added": {
    className: "border-emerald-200 bg-emerald-50 text-emerald-900",
    text: "Order note saved.",
  },
  "note-error": {
    className: "border-rose/24 bg-rose/10 text-charcoal",
    text: "That note didn't save. Nothing changed. Try again.",
  },
  "order-created": {
    className: "border-emerald-200 bg-emerald-50 text-emerald-900",
    text: "Order created from the inquiry.",
  },
  "order-created-linked": {
    className: "border-emerald-200 bg-emerald-50 text-emerald-900",
    text: "Order created and linked to an existing customer match.",
  },
  "manual-order-created": {
    className: "border-emerald-200 bg-emerald-50 text-emerald-900",
    text: "Manual order created.",
  },
  "order-error": {
    className: "border-rose/24 bg-rose/10 text-charcoal",
    text: "That didn't save. Nothing changed. Check the event date and occasion, then try again.",
  },
  "order-exists": {
    className: "border-gold/25 bg-gold/12 text-charcoal",
    text: "This inquiry already has an order. Open the existing order below.",
  },
  "order-updated": {
    className: "border-emerald-200 bg-emerald-50 text-emerald-900",
    text: "Order details updated.",
  },
  "order-delete-error": {
    className: "border-rose/24 bg-rose/10 text-charcoal",
    text: "That didn't delete. Nothing changed. Try again.",
  },
  "payment-added": {
    className: "border-emerald-200 bg-emerald-50 text-emerald-900",
    text: "Payment record added.",
  },
  "payment-error": {
    className: "border-rose/24 bg-rose/10 text-charcoal",
    text: "That payment didn't save. Nothing changed. Check the amount and date, then try again.",
  },
  "payment-updated": {
    className: "border-emerald-200 bg-emerald-50 text-emerald-900",
    text: "Payment record updated.",
  },
};

export default async function AdminOrderDetailPage({
  params,
  searchParams,
}: AdminOrderDetailPageProps) {
  const [{ id }, rawSearchParams] = await Promise.all([params, searchParams]);
  const [admin, detail] = await Promise.all([requireAdmin(), getOrderDetail(id)]);

  if (!detail) {
    notFound();
  }

  const noticeValue = rawSearchParams.notice;
  const notice = Array.isArray(noticeValue) ? noticeValue[0] : noticeValue;
  const redirectTo = `/admin/orders/${detail.id}`;
  const orderReference = detail.inquiry?.referenceCode ?? `ORD-${detail.id.slice(0, 8).toUpperCase()}`;
  const phoneHref = getPhoneHref(detail.customer?.phone);
  const emailHref = getMailtoHref(detail.customer?.email, orderReference);
  const attentionText = getOrderAttentionText(detail);
  const deleteEligibility = getOrderDeletionEligibility({
    actor: admin,
    status: detail.status,
  });
  const deleteUnavailableReason = deleteEligibility.ok
    ? undefined
    : deleteEligibility.reason === "owner-only"
      ? "Permanent deletion is owner-only."
      : "Only cancelled orders can be permanently deleted.";
  const safeOrderLabel = `${getOrderStatusLabel(detail.status)} order for ${formatDate(detail.eventDate)}`;
  const nextAction = getOrderNextAction({
    balanceDueAmount: detail.balanceDueAmount,
    depositPaid: detail.paymentSummary.depositPaid,
    fulfillmentWindow: detail.fulfillmentWindow,
    paymentStatus: detail.paymentStatus,
    status: detail.status,
  });

  return (
    <div className="space-y-4">
      <Link
        href="/admin/orders"
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-charcoal/70 transition hover:text-charcoal"
      >
        ← Back to orders
      </Link>

      <AdminNoticeBanner notice={notice} notices={ORDER_NOTICES} />

      {detail.migrationPending ? (
        <div className="rounded-[1.6rem] border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">
          Rental tracking and some payment fields aren&apos;t set up yet, so they can&apos;t be
          edited here. Ask Brandon to finish the setup.
        </div>
      ) : null}

      <section className="rounded-[1.85rem] border border-charcoal/10 bg-white/92 p-4 shadow-soft sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="border-charcoal/10 bg-charcoal/5 text-charcoal/75">
                {orderReference}
              </Badge>
              <Badge className="border-charcoal/10 bg-charcoal/5 text-charcoal/75">
                ORD-{detail.id.slice(0, 8).toUpperCase()}
              </Badge>
              <span
                className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] ${getOrderStatusClasses(detail.status)}`}
              >
                {getOrderStatusLabel(detail.status)}
              </span>
              <span
                className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] ${getPaymentStatusClasses(detail.paymentStatus)}`}
              >
                {getPaymentStatusLabel(detail.paymentStatus)}
              </span>
            </div>

            <div>
              <h1 className="font-serif text-[2.1rem] leading-none tracking-[-0.04em] text-charcoal sm:text-[2.5rem]">
                {detail.customer?.fullName ?? "Unknown customer"}
              </h1>
              <p className="mt-2 text-sm leading-7 text-charcoal/66">
                {detail.eventType} · {formatFriendlyDate(detail.eventDate, getBusinessDateKey(), detail.status)} ·{" "}
                {detail.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup"}
              </p>
            </div>
          </div>

          <div className="lg:w-[20rem] lg:flex-none">
            <div
              className={`rounded-[1.5rem] border px-4 py-3 ${getOrderNextActionClasses(nextAction.tone)}`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-charcoal/55">
                Next action
              </p>
              <p className="mt-1 text-base font-semibold text-charcoal">{nextAction.label}</p>
              <p className="mt-2 text-sm leading-6 text-charcoal/70">{attentionText}</p>
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
              {phoneHref ? (
                <QuickLink href={phoneHref} variant="primary">
                  Call customer
                </QuickLink>
              ) : null}
              {emailHref ? <QuickLink href={emailHref}>Email customer</QuickLink> : null}
              <QuickLink href={`/admin/update-details/order/${detail.id}`}>Update details</QuickLink>
            </div>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <TriageStat label="Event date" value={formatFriendlyDate(detail.eventDate, getBusinessDateKey(), detail.status)} />
          <TriageStat
            label="Pickup or delivery"
            value={
              <span className="capitalize">
                {detail.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup"}
              </span>
            }
          />
          <TriageStat label="Order total" value={formatOrderMoneySummary(detail.totalAmount)} />
          <TriageStat
            label="Balance due"
            value={formatOrderMoneySummary(detail.balanceDueAmount)}
          />
        </div>

        <div className="mt-5 grid gap-2 sm:grid-cols-3">
          <QuickLink href="#payments">Payments</QuickLink>
          <QuickLink href="#notes">Notes</QuickLink>
          <QuickLink href="#edit-order-settings">Edit order settings</QuickLink>
        </div>

        <div className="mt-4">
          <CorrectionButton orderId={detail.id} />
        </div>
      </section>

      <div className="space-y-4">
        <SectionCard id="payments" title="Payments">
          <div className="space-y-4">
            <PaymentSummaryPanel detail={detail} />
            <SquareInvoicePanel detail={detail} />
          </div>

          <div className="mt-5 rounded-[1.6rem] border border-charcoal/8 bg-ivory/70 p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
              Add payment record
            </p>
            <form action={addOrderPayment} className="mt-4 space-y-4">
              <input type="hidden" name="orderId" value={detail.id} />
              <input type="hidden" name="redirectTo" value={redirectTo} />

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <Label htmlFor="amount">Amount</Label>
                  <Input
                    id="amount"
                    name="amount"
                    inputMode="decimal"
                    placeholder="0"
                    defaultValue={detail.balanceDueAmount > 0 ? String(detail.balanceDueAmount) : undefined}
                    required
                  />
                  {detail.balanceDueAmount > 0 ? (
                    <p className="mt-1.5 text-sm text-charcoal/65">
                      Balance due {formatOrderMoneySummary(detail.balanceDueAmount)}
                    </p>
                  ) : null}
                </div>

                <div>
                  <Label htmlFor="method">Method</Label>
                  <Select id="method" name="method" defaultValue="card">
                    <option value="card">Square card</option>
                    <option value="cash">Cash</option>
                    <option value="venmo">Venmo</option>
                    <option value="check">Check</option>
                    <option value="invoice">Invoice</option>
                    <option value="bank-transfer">Bank transfer</option>
                    <option value="other">Other</option>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="paidAt">Paid date</Label>
                  <Input
                    id="paidAt"
                    name="paidAt"
                    type="date"
                    defaultValue={getBusinessDateKey()}
                  />
                </div>
              </div>

              <details className="group rounded-[1.35rem] border border-charcoal/10 bg-white/70 px-4 py-1">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-charcoal">
                  More options
                  <span className="text-xs font-medium text-charcoal/55 group-open:hidden">Type, status, reference, notes</span>
                  <span className="hidden text-xs font-medium text-charcoal/55 group-open:inline">Hide</span>
                </summary>
                <div className="pb-4 pt-2">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <Label htmlFor="paymentUiType">Type</Label>
                    <Select
                      id="paymentUiType"
                      name="paymentUiType"
                      defaultValue={
                        detail.paymentSummary.depositPaid > 0 || detail.depositDueAmount <= 0 ? "final" : "deposit"
                      }
                    >
                      <option value="deposit">Deposit</option>
                      <option value="final">Final</option>
                      <option value="tip">Tip</option>
                      <option value="refund">Refund (stored negative)</option>
                      <option value="other">Other</option>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="paymentStatus">Status</Label>
                    <Select id="paymentStatus" name="status" defaultValue="paid">
                      <option value="paid">Paid</option>
                      <option value="pending">Pending</option>
                      <option value="failed">Failed</option>
                      <option value="voided">Voided</option>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="dueAt">Due date</Label>
                    <Input id="dueAt" name="dueAt" type="date" />
                  </div>

                  <div>
                    <Label htmlFor="referenceCode">Reference</Label>
                    <Input id="referenceCode" name="referenceCode" placeholder="Invoice #, cash note, etc." />
                  </div>

                  <div>
                    <Label htmlFor="providerName">Payment provider</Label>
                    <Input id="providerName" name="providerName" placeholder="Square, cash, bank transfer, etc." />
                  </div>

                  <div>
                    <Label htmlFor="providerIntentId">Reference / Square detail</Label>
                    <Input id="providerIntentId" name="providerIntentId" placeholder="Manual external reference" />
                  </div>
                </div>

                <div className="mt-4">
                  <Label htmlFor="paymentNotes">Notes</Label>
                  <Textarea
                    id="paymentNotes"
                    name="notes"
                    placeholder="Manual context for the payment record, like who sent it or what it covered."
                  />
                </div>
                </div>
              </details>

              <SubmitButton className={`${SUBMIT_PRIMARY} w-full sm:w-auto`} pendingLabel="Recording…">Record payment</SubmitButton>
            </form>
          </div>

          <div className="mt-5 space-y-4">
            {detail.payments.length > 0 ? (
              detail.payments.map((payment) => (
                <article
                  key={payment.id}
                  className="rounded-[1.6rem] border border-charcoal/10 bg-white/82 p-5"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] ${getPaymentRecordStatusClasses(payment.status)}`}
                        >
                          {toTitleCase(payment.status)}
                        </span>
                        <span className="text-sm font-semibold text-charcoal">
                          {payment.typeLabel}
                        </span>
                      </div>
                      <p className="mt-3 text-sm leading-7 text-charcoal/66">
                        {getPaymentRecordStatusHelp(payment.status)}
                      </p>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2 lg:w-[24rem] lg:flex-none">
                      <PaymentMetric label="Method" value={payment.methodLabel} />
                      <PaymentMetric label="Paid date" value={formatPaymentDate(payment.paidAt)} />
                    </div>
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <PaymentMetric
                      label="Due date"
                      value={formatPaymentDate(payment.dueAt)}
                    />
                    <PaymentMetric
                      label="Invoice/reference"
                      value={payment.referenceCode ?? "Not set"}
                    />
                    <PaymentMetric
                      label="Provider"
                      value={payment.providerName ?? "Not set"}
                    />
                    <PaymentMetric
                      label="Reference detail"
                      value={payment.providerIntentId ?? "Not set"}
                    />
                  </div>

                  {payment.notes ? (
                    <div className="mt-4 rounded-[1.35rem] border border-charcoal/8 bg-ivory/70 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-charcoal/45">
                        Payment notes
                      </p>
                      <p className="mt-2 text-sm leading-7 text-charcoal/70">{payment.notes}</p>
                    </div>
                  ) : null}

                  <form action={updateOrderPayment} className="mt-4 space-y-4">
                    <input type="hidden" name="orderId" value={detail.id} />
                    <input type="hidden" name="paymentId" value={payment.id} />
                    <input type="hidden" name="redirectTo" value={redirectTo} />

                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                      Edit payment record
                    </p>

                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <Label>Type</Label>
                        <Select name="paymentUiType" defaultValue={payment.uiType}>
                          <option value="deposit">Deposit</option>
                          <option value="final">Final</option>
                          <option value="tip">Tip</option>
                          <option value="refund">Refund (negative)</option>
                          <option value="other">Other</option>
                        </Select>
                      </div>

                      <div>
                        <Label>Amount</Label>
                        <Input name="amount" inputMode="decimal" defaultValue={payment.amount} />
                      </div>

                      <div>
                        <Label>Status</Label>
                        <Select
                          name="status"
                          defaultValue={payment.status === "refunded" ? "paid" : payment.status}
                        >
                          <option value="paid">Paid</option>
                          <option value="pending">Pending</option>
                          <option value="failed">Failed</option>
                          <option value="voided">Voided</option>
                        </Select>
                      </div>

                      <div>
                        <Label>Method</Label>
                        <Select name="method" defaultValue={payment.method}>
                          <option value="card">Square card</option>
                          <option value="cash">Cash</option>
                          <option value="venmo">Venmo</option>
                          <option value="check">Check</option>
                          <option value="invoice">Invoice</option>
                          <option value="bank-transfer">Bank transfer</option>
                          <option value="other">Other</option>
                        </Select>
                      </div>

                      <div>
                        <Label>Due date</Label>
                        <Input name="dueAt" type="date" defaultValue={getDateInputValue(payment.dueAt)} />
                      </div>

                      <div>
                        <Label>Paid date</Label>
                        <Input name="paidAt" type="date" defaultValue={getDateInputValue(payment.paidAt)} />
                      </div>

                      <div>
                        <Label>Reference</Label>
                        <Input name="referenceCode" defaultValue={payment.referenceCode ?? ""} />
                      </div>

                      <div>
                        <Label>Payment provider</Label>
                        <Input name="providerName" defaultValue={payment.providerName ?? ""} />
                      </div>

                      <div>
                        <Label>Reference / Square detail</Label>
                        <Input
                          name="providerIntentId"
                          defaultValue={payment.providerIntentId ?? ""}
                        />
                      </div>
                    </div>

                    <div>
                      <Label>Notes</Label>
                      <Textarea name="notes" defaultValue={payment.notes ?? ""} />
                    </div>

                    <SubmitButton className={SUBMIT_SECONDARY}>Update payment</SubmitButton>
                  </form>
                </article>
              ))
            ) : (
              <p className="text-sm leading-7 text-charcoal/62">
                No payment records yet. Add deposit, final, or other manual payment entries as
                the order moves forward.
              </p>
            )}
          </div>
        </SectionCard>

        <SectionCard id="notes" title="Internal notes">
          <form action={addOrderNote} className="space-y-4">
            <input type="hidden" name="orderId" value={detail.id} />
            <input type="hidden" name="redirectTo" value={redirectTo} />

            <div>
              <Label htmlFor="noteBody">Add a note</Label>
              <Textarea
                id="noteBody"
                name="noteBody"
                placeholder="Capture follow-up details, production decisions, or anything the next pass should know."
                required
              />
            </div>

            <label className="flex items-center gap-3 rounded-[1.4rem] border border-charcoal/10 bg-ivory/70 px-4 py-3 text-sm text-charcoal/72">
              <input
                type="checkbox"
                name="isPinned"
                className="h-4 w-4 rounded border border-charcoal/20"
              />
              Pin this note near the top
            </label>

            <SubmitButton className={SUBMIT_PRIMARY}>Save note</SubmitButton>
          </form>

          <div className="mt-5 space-y-3">
            {detail.notes.length > 0 ? (
              detail.notes.map((note) => (
                <article
                  key={note.id}
                  className="rounded-[1.5rem] border border-charcoal/10 bg-white/82 p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {note.isPinned ? (
                      <Badge className="border-gold/25 bg-gold/10 text-charcoal/80">
                        Pinned
                      </Badge>
                    ) : null}
                    <span className="text-sm font-medium text-charcoal">{note.authorLabel}</span>
                    <span className="text-sm text-charcoal/52">
                      {formatOptionalDateTime(note.createdAt)}
                    </span>
                  </div>
                  <p className="mt-3 text-sm leading-8 text-charcoal/72">{note.noteBody}</p>
                </article>
              ))
            ) : (
              <p className="text-sm leading-7 text-charcoal/62">
                No internal notes yet. Add one so the next production or follow-up pass has
                context.
              </p>
            )}
          </div>
        </SectionCard>

        <div className="grid gap-4 xl:grid-cols-[1.18fr_0.82fr] xl:items-start">
          <div className="space-y-4">
            <SectionCard title="Item breakdown">
              <div className="space-y-4">
                {detail.items.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-[1.6rem] border border-charcoal/10 bg-ivory/70 p-5"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <h3 className="text-lg font-semibold text-charcoal">{item.productLabel}</h3>
                        <p className="mt-1 text-sm text-charcoal/62">{item.quantityLabel}</p>
                      </div>
                      <div className="text-sm text-charcoal/62">
                        {item.lineTotal !== null
                          ? `Line total ${formatOrderMoneySummary(item.lineTotal)}`
                          : "Line pricing not set yet"}
                      </div>
                    </div>

                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2 text-sm leading-7 text-charcoal/70">
                        {item.sizeLabel ? <p>Size: {item.sizeLabel}</p> : null}
                        {item.flavorNotes ? <p>Flavor notes: {item.flavorNotes}</p> : null}
                        {item.colorPalette ? <p>Palette: {item.colorPalette}</p> : null}
                        {item.topperText ? <p>Topper text: {item.topperText}</p> : null}
                        {item.detailSummary ? <p>Summary: {item.detailSummary}</p> : null}
                      </div>
                      <div className="space-y-2 text-sm leading-7 text-charcoal/70">
                        {item.designNotes ? <p>Design notes: {item.designNotes}</p> : null}
                        {item.kitchenNotes ? <p>Kitchen notes: {item.kitchenNotes}</p> : null}
                        {item.unitPrice !== null ? (
                          <p>Unit price: {formatOrderMoneySummary(item.unitPrice)}</p>
                        ) : null}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </SectionCard>
          </div>

          <div className="space-y-4">
            <SectionCard title="Linked records">
              <div className="space-y-4">
                <div className="rounded-[1.6rem] border border-charcoal/8 bg-ivory/70 p-5">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                    Customer
                  </p>
                  {detail.customer ? (
                    <>
                      <p className="mt-3 text-lg font-semibold text-charcoal">
                        {detail.customer.fullName}
                      </p>
                      <p className="mt-2 text-sm leading-7 text-charcoal/68">
                        {detail.customer.email ?? "No email yet"}
                        <br />
                        {detail.customer.phone ?? "No phone yet"}
                        <br />
                        Preferred contact: {toTitleCase(detail.customer.preferredContact)}
                      </p>
                      <Link
                        href={`/admin/customers/${detail.customer.id}`}
                        className="mt-4 inline-flex text-sm font-medium text-charcoal underline decoration-gold/60 underline-offset-4"
                      >
                        Open customer record
                      </Link>
                    </>
                  ) : (
                    <p className="mt-3 text-sm leading-7 text-charcoal/62">
                      This order is missing a linked customer record.
                    </p>
                  )}
                </div>

                <div className="rounded-[1.6rem] border border-charcoal/8 bg-ivory/70 p-5">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                    Originating inquiry
                  </p>
                  {detail.inquiry ? (
                    <>
                      <p className="mt-3 text-lg font-semibold text-charcoal">
                        {detail.inquiry.referenceCode}
                      </p>
                      <p className="mt-2 text-sm leading-7 text-charcoal/68">
                        {detail.inquiry.customerName}
                        <br />
                        {detail.inquiry.customerEmail}
                        <br />
                        Submitted {formatDate(detail.inquiry.submittedAt)}
                      </p>
                      <Link
                        href={`/admin/inquiries/${detail.inquiry.id}`}
                        className="mt-4 inline-flex text-sm font-medium text-charcoal underline decoration-gold/60 underline-offset-4"
                      >
                        Open inquiry
                      </Link>
                    </>
                  ) : (
                    <p className="mt-3 text-sm leading-7 text-charcoal/62">
                      No inquiry is linked to this order.
                    </p>
                  )}
                </div>
              </div>
            </SectionCard>

            <SectionCard title="Payment summary">
              <div className="rounded-[1.6rem] border border-charcoal/8 bg-ivory/70 p-5">
                <DetailRow
                  label="Deposit required"
                  value={formatOrderMoneySummary(detail.depositDueAmount)}
                />
                <DetailRow
                  label="Deposit paid"
                  value={formatOrderMoneySummary(detail.paymentSummary.depositPaid)}
                />
                <DetailRow
                  label="Final paid"
                  value={formatOrderMoneySummary(detail.paymentSummary.finalPaid)}
                />
                <DetailRow
                  label="Other paid"
                  value={formatOrderMoneySummary(detail.paymentSummary.otherPaid)}
                />
                <DetailRow
                  label="Total paid"
                  value={formatOrderMoneySummary(detail.paymentSummary.totalPaid)}
                />
                <DetailRow
                  label="Balance due"
                  value={formatOrderMoneySummary(detail.balanceDueAmount)}
                />
              </div>
            </SectionCard>
          </div>
        </div>

        <SectionCard id="edit-order-settings" title="Edit order settings">
          {/* No "required" attributes below: a closed group would block Save without showing why. The server validates and returns the order-error notice. */}
          <form action={updateOrderDetails} className="space-y-3">
              <input type="hidden" name="orderId" value={detail.id} />
              <input type="hidden" name="redirectTo" value={redirectTo} />

              <details className="group rounded-[1.35rem] border border-charcoal/10 bg-ivory/60 px-4 py-1">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-charcoal">
                  Event &amp; pickup
                  <span className="text-xs font-medium text-charcoal/55 group-open:hidden">Show</span>
                  <span className="hidden text-xs font-medium text-charcoal/55 group-open:inline">Hide</span>
                </summary>
                <div className="pb-4 pt-2">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="status">Order status</Label>
                    <Select id="status" name="status" defaultValue={detail.status}>
                      <option value="draft">Draft</option>
                      <option value="quoted">Quoted</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="in-production">In production</option>
                      <option value="fulfilled">Fulfilled</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="fulfillmentMethod">Pickup or delivery</Label>
                    <Select
                      id="fulfillmentMethod"
                      name="fulfillmentMethod"
                      defaultValue={detail.fulfillmentMethod}
                    >
                      <option value="pickup">Pickup</option>
                      <option value="delivery">Delivery</option>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="eventType">Event type</Label>
                    <Input id="eventType" name="eventType" defaultValue={detail.eventType} />
                  </div>

                  <div>
                    <Label htmlFor="eventDate">Event date</Label>
                    <Input id="eventDate" name="eventDate" type="date" defaultValue={detail.eventDate} />
                  </div>

                  <div>
                    <Label htmlFor="venueName">Venue name</Label>
                    <Input id="venueName" name="venueName" defaultValue={detail.venueName ?? ""} />
                  </div>

                  <div>
                    <Label htmlFor="fulfillmentWindow">Pickup or delivery window</Label>
                    <Input
                      id="fulfillmentWindow"
                      name="fulfillmentWindow"
                      defaultValue={detail.fulfillmentWindow ?? ""}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <Label htmlFor="venueAddress">Venue address</Label>
                    <Input
                      id="venueAddress"
                      name="venueAddress"
                      defaultValue={detail.venueAddress ?? ""}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <Label htmlFor="deliveryAddress">Delivery or pickup notes address</Label>
                    <Input
                      id="deliveryAddress"
                      name="deliveryAddress"
                      defaultValue={detail.deliveryAddress ?? ""}
                      placeholder="Use this when delivery details differ from the venue address."
                    />
                  </div>
                </div>
                </div>
              </details>

              <details className="group rounded-[1.35rem] border border-charcoal/10 bg-ivory/60 px-4 py-1">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-charcoal">
                  Money
                  <span className="text-xs font-medium text-charcoal/55 group-open:hidden">Show</span>
                  <span className="hidden text-xs font-medium text-charcoal/55 group-open:inline">Hide</span>
                </summary>
                <div className="pb-4 pt-2">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <Label htmlFor="estimatedTotalAmount">Estimate total</Label>
                    <Input
                      id="estimatedTotalAmount"
                      name="estimatedTotalAmount"
                      inputMode="decimal"
                      defaultValue={detail.estimatedTotalAmount ?? ""}
                      placeholder="0"
                    />
                  </div>

                  <div>
                    <Label htmlFor="subtotalAmount">Subtotal</Label>
                    <Input
                      id="subtotalAmount"
                      name="subtotalAmount"
                      inputMode="decimal"
                      defaultValue={detail.subtotalAmount}
                      placeholder="0"
                    />
                  </div>

                  <div>
                    <Label htmlFor="totalAmount">Final total</Label>
                    <Input
                      id="totalAmount"
                      name="totalAmount"
                      inputMode="decimal"
                      defaultValue={detail.totalAmount}
                      placeholder="0"
                    />
                  </div>

                  <div>
                    <Label htmlFor="discountAmount">Discount</Label>
                    <Input
                      id="discountAmount"
                      name="discountAmount"
                      inputMode="decimal"
                      defaultValue={detail.discountAmount}
                      placeholder="0"
                    />
                  </div>

                  <div>
                    <Label htmlFor="deliveryFee">Delivery fee</Label>
                    <Input
                      id="deliveryFee"
                      name="deliveryFee"
                      inputMode="decimal"
                      defaultValue={detail.deliveryFee}
                      placeholder="0"
                    />
                  </div>

                  <div>
                    <Label htmlFor="taxAmount">Tax</Label>
                    <Input
                      id="taxAmount"
                      name="taxAmount"
                      inputMode="decimal"
                      defaultValue={detail.taxAmount}
                      placeholder="0"
                    />
                  </div>

                  <div>
                    <Label htmlFor="depositDueAmount">Deposit required</Label>
                    <Input
                      id="depositDueAmount"
                      name="depositDueAmount"
                      inputMode="decimal"
                      defaultValue={detail.depositDueAmount}
                      placeholder="0"
                    />
                  </div>

                  <div>
                    <Label htmlFor="depositDueAt">Deposit due date</Label>
                    <Input
                      id="depositDueAt"
                      name="depositDueAt"
                      type="date"
                      defaultValue={getDateInputValue(detail.depositDueAt)}
                    />
                  </div>

                  <div>
                    <Label htmlFor="finalDueAt">Final due date</Label>
                    <Input
                      id="finalDueAt"
                      name="finalDueAt"
                      type="date"
                      defaultValue={getDateInputValue(detail.finalDueAt)}
                    />
                  </div>
                </div>
                </div>
              </details>

              <details className="group rounded-[1.35rem] border border-charcoal/10 bg-ivory/60 px-4 py-1">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-charcoal">
                  Square invoice
                  <span className="text-xs font-medium text-charcoal/55 group-open:hidden">Show</span>
                  <span className="hidden text-xs font-medium text-charcoal/55 group-open:inline">Hide</span>
                </summary>
                <div className="pb-4 pt-2">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="squareInvoiceNumber">Square invoice reference</Label>
                    <Input
                      id="squareInvoiceNumber"
                      name="squareInvoiceNumber"
                      defaultValue={detail.squareInvoiceNumber ?? ""}
                      placeholder="Manual invoice number or label"
                    />
                  </div>

                  <div>
                    <Label htmlFor="squareInvoiceStatus">Square invoice status</Label>
                    <Input
                      id="squareInvoiceStatus"
                      name="squareInvoiceStatus"
                      defaultValue={detail.squareInvoiceStatus ?? ""}
                      placeholder="Draft, sent, viewed, paid, etc."
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <Label htmlFor="squareInvoiceUrl">Square invoice link</Label>
                    <Input
                      id="squareInvoiceUrl"
                      name="squareInvoiceUrl"
                      defaultValue={detail.squareInvoiceUrl ?? ""}
                      placeholder="https://"
                    />
                  </div>
                </div>
                </div>
              </details>

              <details className="group rounded-[1.35rem] border border-charcoal/10 bg-ivory/60 px-4 py-1">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-charcoal">
                  Notes
                  <span className="text-xs font-medium text-charcoal/55 group-open:hidden">Show</span>
                  <span className="hidden text-xs font-medium text-charcoal/55 group-open:inline">Hide</span>
                </summary>
                <div className="pb-4 pt-2">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="workflowDesignNotes">Order design notes</Label>
                    <Textarea
                      id="workflowDesignNotes"
                      name="workflowDesignNotes"
                      defaultValue={detail.workflowDesignNotes ?? ""}
                      placeholder="Capture the high-level design direction before it turns into a full quote or production plan."
                    />
                  </div>

                  <div>
                    <Label htmlFor="fulfillmentNotes">Pickup or delivery notes</Label>
                    <Textarea
                      id="fulfillmentNotes"
                      name="fulfillmentNotes"
                      defaultValue={detail.fulfillmentNotes ?? ""}
                      placeholder="Parking notes, pickup timing, setup reminders, or delivery handoff details."
                    />
                  </div>
                </div>

                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="internalSummary">Internal summary</Label>
                    <Textarea
                      id="internalSummary"
                      name="internalSummary"
                      defaultValue={detail.internalSummary ?? ""}
                      placeholder="Short internal snapshot for the order at a glance."
                    />
                  </div>

                  <div>
                    <Label htmlFor="productionNotes">Production notes</Label>
                    <Textarea
                      id="productionNotes"
                      name="productionNotes"
                      defaultValue={detail.productionNotes ?? ""}
                      placeholder="Kitchen timing, pickup packing reminders, or production-only notes."
                    />
                  </div>
                </div>
                </div>
              </details>

              <details className="group rounded-[1.35rem] border border-charcoal/10 bg-ivory/60 px-4 py-1">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-charcoal">
                  Rental
                  <span className="text-xs font-medium text-charcoal/55 group-open:hidden">Show</span>
                  <span className="hidden text-xs font-medium text-charcoal/55 group-open:inline">Hide</span>
                </summary>
                <div className="pb-4 pt-2">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <Label htmlFor="rentalItem">Rental item</Label>
                    <Input
                      id="rentalItem"
                      name="rentalItem"
                      defaultValue={detail.rentalItem ?? ""}
                      placeholder="Gold pedestal stand, acrylic risers..."
                    />
                  </div>
                  <div>
                    <Label htmlFor="rentalDepositAmount">Rental deposit ($)</Label>
                    <Input
                      id="rentalDepositAmount"
                      name="rentalDepositAmount"
                      inputMode="decimal"
                      defaultValue={detail.rentalDepositAmount > 0 ? String(detail.rentalDepositAmount) : ""}
                      placeholder="50"
                    />
                  </div>
                  <div>
                    <Label htmlFor="rentalReturnBy">Return-by date</Label>
                    <Input
                      id="rentalReturnBy"
                      name="rentalReturnBy"
                      type="date"
                      defaultValue={detail.rentalReturnBy ?? ""}
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-sm font-medium text-charcoal">
                      <input
                        type="checkbox"
                        name="rentalReturned"
                        value="true"
                        defaultChecked={detail.rentalReturned}
                      />
                      <span>Rental returned</span>
                    </label>
                  </div>
                </div>
                </div>
              </details>

              {/* Sits above the floating dock (shown at every width; same offset as the Board toast). */}
              <div className="sticky bottom-[calc(env(safe-area-inset-bottom,0px)+5.25rem)] z-40 -mx-4 mt-2 flex flex-wrap items-center justify-end gap-3 border-t border-charcoal/10 bg-white/95 px-4 pb-3 pt-3 backdrop-blur sm:-mx-5 sm:px-5">
                <SubmitButton className={SUBMIT_PRIMARY}>Save order details</SubmitButton>
              </div>
          </form>
        </SectionCard>

        <details className="group rounded-[1.75rem] border border-charcoal/10 bg-white/88 p-4 shadow-soft sm:p-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-serif text-[1.6rem] tracking-[-0.04em] text-charcoal sm:text-[1.75rem]">
            Timestamps
            <span className="text-sm font-medium text-charcoal/55 group-open:hidden">Show</span>
            <span className="hidden text-sm font-medium text-charcoal/55 group-open:inline">
              Hide
            </span>
          </summary>
          <div className="mt-4 rounded-[1.6rem] border border-charcoal/8 bg-ivory/70 p-5">
            {detail.timestamps.map((item) => (
              <DetailRow
                key={item.label}
                label={item.label}
                value={formatOptionalDateTime(item.value)}
              />
            ))}
          </div>
        </details>

        <OrderDeleteForm
          action={deleteOrder}
          orderId={detail.id}
          orderReference={orderReference}
          redirectTo={redirectTo}
          safeOrderLabel={safeOrderLabel}
          unavailableReason={deleteUnavailableReason}
        />
      </div>
    </div>
  );
}
