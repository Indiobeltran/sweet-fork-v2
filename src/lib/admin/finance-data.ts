import "server-only";

import {
  buildReportsSummary,
  getDashboardFinanceVisibility,
  type ReportsSummary,
} from "@/lib/admin/finance";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import type { Tables } from "@/types/supabase.generated";

type OrderRow = Tables<"orders">;
type PaymentRow = Tables<"payments">;
type SiteSettingRow = Tables<"site_settings">;

type ReportsOrderRow = Pick<OrderRow, "event_date" | "id" | "status" | "total_amount">;
type ReportsPaymentRow = Pick<
  PaymentRow,
  "amount" | "created_at" | "order_id" | "paid_at" | "payment_type" | "status"
>;

export async function getDashboardFinanceSetting() {
  const supabase = await createSessionClient();

  if (!supabase) {
    throw new Error("Supabase is not configured for dashboard settings.");
  }

  const { data, error } = await supabase
    .from("site_settings")
    .select("value_json")
    .eq("setting_key", "dashboard.finance")
    .maybeSingle();

  if (error) {
    throw error;
  }

  return getDashboardFinanceVisibility((data as Pick<SiteSettingRow, "value_json"> | null)?.value_json ?? null);
}

export async function getReportsAdminData(now = new Date()): Promise<ReportsSummary> {
  const supabase = await createSessionClient();

  if (!supabase) {
    throw new Error("Supabase is not configured for admin reports.");
  }

  const [ordersRes, paymentsRes] = await Promise.all([
    supabase
      .from("orders")
      .select("id, status, event_date, total_amount")
      .order("event_date", { ascending: true }),
    supabase
      .from("payments")
      .select("order_id, amount, payment_type, status, paid_at, created_at"),
  ]);

  if (ordersRes.error) {
    throw ordersRes.error;
  }

  if (paymentsRes.error) {
    throw paymentsRes.error;
  }

  const orderRows = (ordersRes.data ?? []) as ReportsOrderRow[];
  const eventDateByOrderId = new Map(orderRows.map((o) => [o.id, o.event_date]));

  const orders = orderRows.map((order) => ({
    eventDate: order.event_date,
    status: order.status,
    totalAmount: order.total_amount,
  }));

  const payments = ((paymentsRes.data ?? []) as ReportsPaymentRow[]).map((payment) => ({
    amount: payment.amount,
    createdAt: payment.created_at,
    orderEventDate: eventDateByOrderId.get(payment.order_id) ?? null,
    paidAt: payment.paid_at,
    paymentType: payment.payment_type,
    status: payment.status,
  }));

  return buildReportsSummary({
    now: now.toISOString(),
    orders,
    payments,
  });
}
