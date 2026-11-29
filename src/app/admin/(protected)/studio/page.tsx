import {
  StudioCrmWorkspace,
  type StudioCrmClient,
  type StudioPulseTile,
  type StudioSquareInvoiceEntry,
} from "@/components/admin/studio-crm-workspace";
import { buildDashboardFinanceSummary } from "@/lib/admin/finance";
import { getReportsAdminData } from "@/lib/admin/finance-data";
import { getSyncedGbpReviewsData } from "@/lib/admin/gbp-reviews";
import {
  MANUAL_REVIEWED_CLIENTS_SETTING_KEY,
  parseManualReviewedClients,
} from "@/lib/admin/manual-reviews";
import {
  formatOrderMoneySummary,
  getInquiryReferenceCode,
  getRepeatCustomerValue,
  parseOrderWorkflowMetadata,
} from "@/lib/admin/order-workflow";
import { requireAdmin } from "@/lib/auth";
import { getBusinessDateKey } from "@/lib/business-time";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatCurrency, toTitleCase } from "@/lib/utils";
import type { Enums, Json, Tables } from "@/types/supabase.generated";

export const metadata = {
  title: "Studio & Client Book",
};

type CustomerRow = Tables<"customers">;

type StudioOrderQueryRow = Pick<
  Tables<"orders">,
  | "customer_id"
  | "event_date"
  | "event_type"
  | "fulfillment_method"
  | "id"
  | "internal_summary"
  | "metadata"
  | "payment_status"
  | "status"
  | "total_amount"
> & {
  order_items: Array<{
    flavor_notes: string | null;
    product_label: string;
    product_type: Enums<"product_type">;
  }> | null;
};

type StudioInquiryQueryRow = Pick<
  Tables<"inquiries">,
  | "customer_id"
  | "estimated_max"
  | "estimated_min"
  | "event_date"
  | "event_type"
  | "id"
  | "metadata"
  | "status"
  | "submitted_at"
> & {
  inquiry_items: Array<{
    flavor_notes: string | null;
    product_label: string;
    product_type: Enums<"product_type">;
  }> | null;
};

type StudioPaymentQueryRow = Pick<
  Tables<"payments">,
  | "amount"
  | "customer_id"
  | "id"
  | "method"
  | "order_id"
  | "provider_intent_id"
  | "provider_name"
  | "reference_code"
  | "status"
>;

function getFirstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }
  return value ?? "";
}

function buildMonogram(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) {
    return "SF";
  }
  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function collectCleanTags(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const raw of values) {
    if (!raw) {
      continue;
    }
    for (const part of raw.split(/[,;/•]+/)) {
      const cleaned = part.trim();
      if (cleaned.length < 3 || cleaned.length > 36) {
        continue;
      }
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        tags.push(cleaned);
      }
      if (tags.length >= 6) {
        return tags;
      }
    }
  }

  return tags;
}

export default async function AdminStudioCrmPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin();
  const params = await searchParams;
  const initialClientId = getFirstParam(params.client) || null;
  const notice = getFirstParam(params.notice) || null;

  const now = new Date();
  const today = getBusinessDateKey(now);
  const admin = createAdminClient();

  const [
    reportsSummary,
    gbpData,
    { data: customerData },
    { data: orderData },
    { data: inquiryData },
    { data: paymentData },
    { data: testimonialData },
    { data: manualReviewedSetting },
  ] = await Promise.all([
    getReportsAdminData(now),
    getSyncedGbpReviewsData(),
    admin
      .from("customers")
      .select("*")
      .order("last_order_at", { ascending: false, nullsFirst: false })
      .order("full_name", { ascending: true }),
    admin
      .from("orders")
      .select(
        "id, customer_id, event_date, event_type, fulfillment_method, status, payment_status, total_amount, internal_summary, metadata, order_items(product_type, product_label, flavor_notes)",
      )
      .order("event_date", { ascending: false }),
    admin
      .from("inquiries")
      .select(
        "id, customer_id, event_date, event_type, status, submitted_at, estimated_min, estimated_max, metadata, inquiry_items(product_type, product_label, flavor_notes)",
      )
      .order("submitted_at", { ascending: false }),
    admin
      .from("payments")
      .select(
        "id, order_id, customer_id, amount, method, provider_name, provider_intent_id, reference_code, status",
      ),
    admin
      .from("testimonials")
      .select(
        "id, customer_id, attribution_name, quote, is_published, created_at, source_label",
      ),
    admin
      .from("site_settings")
      .select("value_json")
      .eq("setting_key", MANUAL_REVIEWED_CLIENTS_SETTING_KEY)
      .maybeSingle(),
  ]);

  const manualReviewedState = parseManualReviewedClients(
    manualReviewedSetting?.value_json ?? null,
  );
  const manualReviewedCustomerIds = new Set(manualReviewedState.customerIds);
  const manualReviewedOrderIds = new Set(manualReviewedState.orderIds);

  const customers = (customerData ?? []) as CustomerRow[];
  const orders = (orderData ?? []) as StudioOrderQueryRow[];
  const inquiries = (inquiryData ?? []) as StudioInquiryQueryRow[];
  const payments = (paymentData ?? []) as StudioPaymentQueryRow[];
  const testimonials = (testimonialData ?? []) as Array<{
    attribution_name: string;
    created_at: string;
    customer_id: string | null;
    id: string;
    is_published: boolean;
    quote: string;
    source_label: string | null;
  }>;

  const financeSummary = buildDashboardFinanceSummary({
    inquiries: inquiries.map((inq) => ({
      estimatedMax: inq.estimated_max,
      estimatedMin: inq.estimated_min,
      status: inq.status,
    })),
    orders: orders.map((ord) => ({
      eventDate: ord.event_date,
      status: ord.status,
      totalAmount: ord.total_amount,
    })),
    today,
  });

  const openInquiryCount = inquiries.filter((inq) =>
    ["new", "reviewing", "quoted", "approved"].includes(inq.status),
  ).length;

  const pulseTiles: StudioPulseTile[] = [
    {
      detail: `${financeSummary.bookedAheadOrderCount} upcoming confirmed/baking ${
        financeSummary.bookedAheadOrderCount === 1 ? "order" : "orders"
      }`,
      key: "booked-ahead",
      label: "Booked Ahead",
      valueLabel: formatCurrency(financeSummary.bookedAheadValue),
    },
    {
      detail:
        financeSummary.quotedOrderCount > 0
          ? `${financeSummary.quotedOrderCount} quoted ${
              financeSummary.quotedOrderCount === 1 ? "order" : "orders"
            } · ${openInquiryCount} active (${financeSummary.pendingRangeLabel} est.)`
          : `${openInquiryCount} active ${
              openInquiryCount === 1 ? "inquiry" : "inquiries"
            } (est. range)`,
      key: "open-quotes",
      label: financeSummary.quotedOrderCount > 0 ? "Open Quotes" : "Open Pipeline Est.",
      valueLabel:
        financeSummary.quotedOrderCount > 0
          ? financeSummary.quotedValueLabel
          : financeSummary.pendingRangeLabel,
    },
    {
      detail: [
        `${reportsSummary.currentMonthRevenueLabel} this month`,
        reportsSummary.trailingTwelveMonthTips > 0
          ? `+ ${reportsSummary.trailingTwelveMonthTipsLabel} tips`
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
      key: "completed-revenue",
      label: "Net Collected (12 mo)",
      valueLabel: reportsSummary.trailingTwelveMonthRevenueLabel,
    },
  ];

  // Index orders, inquiries, payments, and reviews by customer_id
  const ordersByCustomerId = new Map<string, StudioOrderQueryRow[]>();
  for (const order of orders) {
    const list = ordersByCustomerId.get(order.customer_id) ?? [];
    list.push(order);
    ordersByCustomerId.set(order.customer_id, list);
  }

  const inquiriesByCustomerId = new Map<string, StudioInquiryQueryRow[]>();
  for (const inquiry of inquiries) {
    if (!inquiry.customer_id) {
      continue;
    }
    const list = inquiriesByCustomerId.get(inquiry.customer_id) ?? [];
    list.push(inquiry);
    inquiriesByCustomerId.set(inquiry.customer_id, list);
  }

  const paymentsByOrderId = new Map<string, StudioPaymentQueryRow[]>();
  for (const payment of payments) {
    const list = paymentsByOrderId.get(payment.order_id) ?? [];
    list.push(payment);
    paymentsByOrderId.set(payment.order_id, list);
  }

  const gbpReviewByCustomerId = new Map(
    gbpData.reviews
      .filter((r) => Boolean(r.customerId))
      .map((r) => [r.customerId as string, r]),
  );

  const testimonialByCustomerId = new Map(
    testimonials
      .filter((t) => Boolean(t.customer_id))
      .map((t) => [t.customer_id as string, t]),
  );

  const crmClients: StudioCrmClient[] = customers.map((customer) => {
    const clientOrders = ordersByCustomerId.get(customer.id) ?? [];
    const clientInquiries = inquiriesByCustomerId.get(customer.id) ?? [];

    const validSpendOrders = clientOrders.filter(
      (o) => o.status !== "cancelled" && o.status !== "draft",
    );
    const lifetimeSpend = validSpendOrders.reduce((sum, o) => sum + o.total_amount, 0);

    const flavorAndProductTags = collectCleanTags([
      ...clientOrders.flatMap((o) =>
        (o.order_items ?? []).flatMap((item) => [
          item.flavor_notes,
          item.product_label || toTitleCase(item.product_type),
        ]),
      ),
      ...clientInquiries.flatMap((inq) =>
        (inq.inquiry_items ?? []).flatMap((item) => [
          item.flavor_notes,
          item.product_label || toTitleCase(item.product_type),
        ]),
      ),
    ]);

    const squareInvoices: StudioSquareInvoiceEntry[] = [];
    for (const order of clientOrders) {
      const workflowMeta = parseOrderWorkflowMetadata(order.metadata as Json);
      const orderPayments = paymentsByOrderId.get(order.id) ?? [];
      const squarePayment = orderPayments.find(
        (p) =>
          p.method === "invoice" ||
          (p.provider_name ?? "").toLowerCase().includes("square"),
      );

      if (
        workflowMeta.squareInvoiceNumber ||
        workflowMeta.squareInvoiceStatus ||
        workflowMeta.squareInvoiceUrl ||
        squarePayment
      ) {
        squareInvoices.push({
          amountLabel: formatOrderMoneySummary(order.total_amount),
          eventDate: order.event_date,
          invoiceNumber:
            workflowMeta.squareInvoiceNumber ??
            squarePayment?.reference_code ??
            squarePayment?.provider_intent_id ??
            null,
          invoiceStatus:
            workflowMeta.squareInvoiceStatus ??
            (squarePayment ? toTitleCase(squarePayment.status) : toTitleCase(order.payment_status)),
          invoiceUrl: workflowMeta.squareInvoiceUrl,
          orderId: order.id,
          paymentStatus: order.payment_status,
        });
      }
    }

    const gbpReview = gbpReviewByCustomerId.get(customer.id) ?? null;
    const testimonial =
      testimonialByCustomerId.get(customer.id) ??
      testimonials.find(
        (t) => t.attribution_name.trim().toLowerCase() === customer.full_name.trim().toLowerCase(),
      ) ??
      null;
    const isManuallyReviewed =
      manualReviewedCustomerIds.has(customer.id) ||
      clientOrders.some((o) => manualReviewedOrderIds.has(o.id));

    const linkedReview: StudioCrmClient["linkedReview"] = gbpReview
      ? {
          carouselExcerpt: gbpReview.carouselExcerpt,
          comment: gbpReview.comment || gbpReview.carouselExcerpt,
          createdAt: gbpReview.createTime,
          isPublished: Boolean(gbpReview.publishedTestimonialId),
          reviewerName: gbpReview.reviewerName,
          source: "gbp",
          starRating: gbpReview.starRating,
        }
      : testimonial
        ? {
            carouselExcerpt: testimonial.quote,
            comment: testimonial.quote,
            createdAt: testimonial.created_at,
            isPublished: testimonial.is_published,
            reviewerName: testimonial.attribution_name,
            source: "testimonial",
            starRating: 5,
          }
        : isManuallyReviewed
          ? {
              carouselExcerpt: "Verified 5-star Google review",
              comment: "Marked as reviewed on Google by Studio.",
              createdAt: manualReviewedState.updatedAt ?? customer.updated_at,
              isPublished: false,
              reviewerName: customer.full_name,
              source: "manual",
              starRating: 5,
            }
          : null;

    return {
      defaultFulfillmentMethod: customer.default_fulfillment_method,
      email: customer.email,
      flavorAndProductTags,
      fullName: customer.full_name,
      id: customer.id,
      inquiries: clientInquiries.map((inq) => ({
        eventDate: inq.event_date,
        eventType: inq.event_type,
        id: inq.id,
        itemsSummary: (inq.inquiry_items ?? [])
          .map((item) =>
            [item.product_label, item.flavor_notes].filter(Boolean).join(" · "),
          )
          .filter(Boolean)
          .join(", "),
        referenceCode: getInquiryReferenceCode({
          id: inq.id,
          metadata: inq.metadata,
        }),
        status: inq.status,
        submittedAt: inq.submitted_at,
      })),
      instagramHandle: customer.instagram_handle,
      isFiveStarReviewer: Boolean(
        linkedReview && linkedReview.starRating >= 5,
      ),
      isRepeat: getRepeatCustomerValue(clientOrders.length, clientInquiries.length),
      lastTouchAt: customer.last_order_at ?? customer.last_inquiry_at ?? customer.updated_at,
      leadSource: customer.lead_source,
      lifetimeSpend,
      lifetimeSpendLabel: formatCurrency(lifetimeSpend),
      linkedReview,
      monogram: buildMonogram(customer.full_name),
      notes: customer.notes,
      orderCount: clientOrders.length,
      orders: clientOrders.map((ord) => ({
        eventDate: ord.event_date,
        eventType: ord.event_type,
        fulfillmentMethod: ord.fulfillment_method,
        id: ord.id,
        itemsSummary: (ord.order_items ?? [])
          .map((item) =>
            [item.product_label, item.flavor_notes].filter(Boolean).join(" · "),
          )
          .filter(Boolean)
          .join(", "),
        paymentStatus: ord.payment_status,
        status: ord.status,
        totalAmount: ord.total_amount,
        totalLabel: formatOrderMoneySummary(ord.total_amount),
      })),
      phone: customer.phone,
      preferredContact: customer.preferred_contact,
      squareInvoiceCount: squareInvoices.length,
      squareInvoices,
    };
  });

  return (
    <StudioCrmWorkspace
      clients={crmClients}
      initialClientId={initialClientId}
      notice={notice}
      pulseTiles={pulseTiles}
      reviewRequestUrl={
        gbpData.reviewRequestUrl ??
        "https://www.google.com/search?q=The+Sweet+Fork+Centerville+Utah+reviews"
      }
    />
  );
}
