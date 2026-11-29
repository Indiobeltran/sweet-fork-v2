import type { Enums, Json, Tables } from "@/types/supabase.generated";

export type DashboardFinanceOrder = {
  eventDate: string;
  status: Enums<"order_status">;
  totalAmount: number;
};

export type DashboardFinanceInquiry = {
  estimatedMax: number | null;
  estimatedMin: number | null;
  quotedAmount?: number | null;
  status: Enums<"inquiry_status">;
};

export type DashboardFinanceSummary = {
  bookedAheadLabel: string;
  bookedAheadOrderCount: number;
  bookedAheadValue: number;
  pendingMaxValue: number;
  pendingMinValue: number;
  pendingRangeLabel: string;
  pendingValue: number;
  pendingValueLabel: string;
  quotedOrderCount: number;
  quotedValue: number;
  quotedValueLabel: string;
};

export type ReportsOrder = {
  eventDate: string;
  status: Enums<"order_status">;
  totalAmount: number;
};

export type ReportsPayment = {
  amount: number;
  createdAt?: string | null;
  orderEventDate?: string | null;
  paidAt?: string | null;
  paymentType: Enums<"payment_type">;
  status: Tables<"payments">["status"];
};

export type ReportsMonthSummary = {
  monthKey: string;
  monthLabel: string;
  orderCount: number;
  revenue: number;
  revenueLabel: string;
  tips: number;
  tipsLabel: string;
};

export type ReportsSummary = {
  averageOrderValue: number;
  averageOrderValueLabel: string;
  currentMonthRevenue: number;
  currentMonthRevenueLabel: string;
  currentMonthTips: number;
  currentMonthTipsLabel: string;
  monthlyOrderCounts: ReportsMonthSummary[];
  sameMonthLastYearRevenue: number;
  sameMonthLastYearRevenueLabel: string;
  totalOrderCount: number;
  totalRevenue: number;
  totalRevenueLabel: string;
  totalTips: number;
  totalTipsLabel: string;
  trailingTwelveMonthRevenue: number;
  trailingTwelveMonthRevenueLabel: string;
  trailingTwelveMonthTips: number;
  trailingTwelveMonthTipsLabel: string;
};

const activeInquiryStatuses: Array<Enums<"inquiry_status">> = [
  "new",
  "reviewing",
  "quoted",
  "approved",
];

const revenueOrderStatuses: Array<Enums<"order_status">> = [
  "confirmed",
  "in-production",
  "fulfilled",
  "completed",
];

const monthFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    maximumFractionDigits: 0,
    style: "currency",
  }).format(value);
}

function getDateKey(value: Date) {
  return value.toISOString().slice(0, 10);
}

function getMonthKey(value: Date | string) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    const isoDatePrefix = trimmed.match(/^(\d{4})-(\d{2})/);
    if (isoDatePrefix) {
      return `${isoDatePrefix[1]}-${isoDatePrefix[2]}`;
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}`;
    }
  }
  const date = value instanceof Date ? value : new Date(`${value}T12:00:00.000Z`);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function addMonths(value: Date, months: number) {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + months, 1, 12));
}

function formatOrderCount(count: number) {
  return `${count} order${count === 1 ? "" : "s"}`;
}

function formatEstimateRange(minValue: number, maxValue: number) {
  if (minValue === maxValue) {
    return formatCurrency(minValue);
  }
  return `${formatCurrency(minValue)} – ${formatCurrency(maxValue)}`;
}

function getInquiryEstimateBounds(inquiry: DashboardFinanceInquiry) {
  if (typeof inquiry.quotedAmount === "number" && Number.isFinite(inquiry.quotedAmount) && inquiry.quotedAmount > 0) {
    return { max: inquiry.quotedAmount, min: inquiry.quotedAmount };
  }
  const minVal = inquiry.estimatedMin ?? inquiry.estimatedMax ?? 0;
  const maxVal = inquiry.estimatedMax ?? inquiry.estimatedMin ?? 0;
  return {
    max: Math.max(minVal, maxVal),
    min: Math.min(minVal, maxVal),
  };
}

function classifyReportPayment(payment: ReportsPayment) {
  const amount = Number.isFinite(payment.amount) ? payment.amount : 0;

  if (payment.status === "paid") {
    if (payment.paymentType === "tip") {
      return { netRevenue: 0, tips: Math.abs(amount) };
    }
    if (payment.paymentType === "refund" || amount < 0) {
      return { netRevenue: -Math.abs(amount), tips: 0 };
    }
    return { netRevenue: amount, tips: 0 };
  }

  // Non-refund rows with status="refunded" are excluded (not negative) so they never double-subtract
  if (payment.status === "refunded" && payment.paymentType === "refund") {
    return { netRevenue: -Math.abs(amount), tips: 0 };
  }

  return { netRevenue: 0, tips: 0 };
}

export function buildDashboardFinanceSummary({
  inquiries,
  orders,
  today,
}: {
  inquiries: DashboardFinanceInquiry[];
  orders: DashboardFinanceOrder[];
  today: string;
}): DashboardFinanceSummary {
  const bookedAheadOrders = orders.filter(
    (order) =>
      (order.status === "confirmed" || order.status === "in-production") &&
      order.eventDate >= today,
  );
  const bookedAheadValue = bookedAheadOrders.reduce(
    (sum, order) => sum + order.totalAmount,
    0,
  );

  const quotedOrders = orders.filter(
    (order) => order.status === "quoted" && order.totalAmount > 0,
  );
  const quotedValue = quotedOrders.reduce((sum, order) => sum + order.totalAmount, 0);

  const activeInquiries = inquiries.filter((inquiry) =>
    activeInquiryStatuses.includes(inquiry.status),
  );
  let pendingMinValue = 0;
  let pendingMaxValue = 0;
  for (const inquiry of activeInquiries) {
    const bounds = getInquiryEstimateBounds(inquiry);
    pendingMinValue += bounds.min;
    pendingMaxValue += bounds.max;
  }

  const pendingRangeLabel = formatEstimateRange(pendingMinValue, pendingMaxValue);
  const quotedValueLabel = formatCurrency(quotedValue);

  return {
    bookedAheadLabel: `${formatCurrency(bookedAheadValue)} · ${formatOrderCount(bookedAheadOrders.length)}`,
    bookedAheadOrderCount: bookedAheadOrders.length,
    bookedAheadValue,
    pendingMaxValue,
    pendingMinValue,
    pendingRangeLabel,
    pendingValue: quotedOrders.length > 0 ? quotedValue : pendingMinValue,
    pendingValueLabel: quotedOrders.length > 0 ? quotedValueLabel : pendingRangeLabel,
    quotedOrderCount: quotedOrders.length,
    quotedValue,
    quotedValueLabel,
  };
}

export function getDashboardFinanceVisibility(value: Json | null | undefined) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return true;
  }

  return typeof value.showFinance === "boolean" ? value.showFinance : true;
}

export function buildDashboardGreetingSummary({
  inquiryCount,
  orderCount,
}: {
  inquiryCount: number;
  orderCount: number;
}) {
  if (orderCount === 0 && inquiryCount === 0) {
    return "Nothing on the books this week";
  }

  const parts: string[] = [];

  if (orderCount > 0) {
    parts.push(`${orderCount} order${orderCount === 1 ? "" : "s"} this week`);
  }

  if (inquiryCount > 0) {
    parts.push(`${inquiryCount} inquir${inquiryCount === 1 ? "y" : "ies"} waiting`);
  }

  return parts.join(" · ");
}

export function buildReportsSummary({
  now,
  orders,
  payments = [],
}: {
  now: string;
  orders: ReportsOrder[];
  payments?: ReportsPayment[];
}): ReportsSummary {
  const nowDate = new Date(now);
  const currentMonthKey = getMonthKey(nowDate);
  const sameMonthLastYearKey = getMonthKey(
    new Date(Date.UTC(nowDate.getUTCFullYear() - 1, nowDate.getUTCMonth(), 1, 12)),
  );
  const trailingStartKey = getMonthKey(addMonths(nowDate, -11));
  const trailingMonthKeys = Array.from({ length: 12 }, (_, index) =>
    getMonthKey(addMonths(nowDate, index - 11)),
  );
  const revenueOrders = orders.filter((order) => revenueOrderStatuses.includes(order.status));

  let currentMonthRevenue = 0;
  let currentMonthTips = 0;
  let sameMonthLastYearRevenue = 0;
  let trailingTwelveMonthRevenue = 0;
  let trailingTwelveMonthTips = 0;
  let totalRevenue = 0;
  let totalTips = 0;

  const monthlyRevenueMap = new Map<string, number>();
  const monthlyTipsMap = new Map<string, number>();

  for (const payment of payments) {
    const { netRevenue, tips } = classifyReportPayment(payment);
    if (netRevenue === 0 && tips === 0) {
      continue;
    }

    totalRevenue += netRevenue;
    totalTips += tips;

    const dateSource = payment.paidAt ?? payment.createdAt ?? payment.orderEventDate ?? null;
    if (!dateSource) {
      continue;
    }

    const monthKey = getMonthKey(dateSource);
    monthlyRevenueMap.set(monthKey, (monthlyRevenueMap.get(monthKey) ?? 0) + netRevenue);
    monthlyTipsMap.set(monthKey, (monthlyTipsMap.get(monthKey) ?? 0) + tips);

    if (monthKey === currentMonthKey) {
      currentMonthRevenue += netRevenue;
      currentMonthTips += tips;
    }

    if (monthKey === sameMonthLastYearKey) {
      sameMonthLastYearRevenue += netRevenue;
    }

    if (monthKey >= trailingStartKey && monthKey <= currentMonthKey) {
      trailingTwelveMonthRevenue += netRevenue;
      trailingTwelveMonthTips += tips;
    }
  }

  const totalOrderCount = revenueOrders.length;
  const averageOrderValue =
    totalOrderCount > 0 ? Math.round(totalRevenue / totalOrderCount) : 0;

  return {
    averageOrderValue,
    averageOrderValueLabel: formatCurrency(averageOrderValue),
    currentMonthRevenue,
    currentMonthRevenueLabel: formatCurrency(currentMonthRevenue),
    currentMonthTips,
    currentMonthTipsLabel: formatCurrency(currentMonthTips),
    monthlyOrderCounts: trailingMonthKeys.map((monthKey) => {
      const monthOrders = revenueOrders.filter((order) => getMonthKey(order.eventDate) === monthKey);
      const revenue = monthlyRevenueMap.get(monthKey) ?? 0;
      const tips = monthlyTipsMap.get(monthKey) ?? 0;
      const date = new Date(`${monthKey}-01T12:00:00.000Z`);

      return {
        monthKey,
        monthLabel: monthFormatter.format(date),
        orderCount: monthOrders.length,
        revenue,
        revenueLabel: formatCurrency(revenue),
        tips,
        tipsLabel: formatCurrency(tips),
      };
    }),
    sameMonthLastYearRevenue,
    sameMonthLastYearRevenueLabel: formatCurrency(sameMonthLastYearRevenue),
    totalOrderCount,
    totalRevenue,
    totalRevenueLabel: formatCurrency(totalRevenue),
    totalTips,
    totalTipsLabel: formatCurrency(totalTips),
    trailingTwelveMonthRevenue,
    trailingTwelveMonthRevenueLabel: formatCurrency(trailingTwelveMonthRevenue),
    trailingTwelveMonthTips,
    trailingTwelveMonthTipsLabel: formatCurrency(trailingTwelveMonthTips),
  };
}

export function getCurrentDateLabel(now: Date) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "full",
  }).format(now);
}

export function getWeekRange(today: Date) {
  const start = getDateKey(today);
  const endDate = new Date(today);
  endDate.setUTCDate(endDate.getUTCDate() + 7);

  return {
    end: getDateKey(endDate),
    start,
  };
}
