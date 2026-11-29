import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { AdminSectionCard } from "@/components/admin/admin-section-card";
import { getReportsAdminData } from "@/lib/admin/finance-data";

export const metadata = {
  title: "Admin Reports",
};

export default async function AdminReportsPage() {
  const data = await getReportsAdminData();
  const maxMonthlyRevenue = Math.max(
    ...data.monthlyOrderCounts.map((month) => month.revenue),
    1,
  );

  return (
    <div className="space-y-4 pb-24 sm:pb-8">
      <AdminPageHeader
        hideTitleOnMobile
        title="Reports"
        description="Net collected revenue from recorded payments minus refunds, with tips tracked separately."
        meta={
          <span>
            <span className="font-semibold text-charcoal">{data.totalOrderCount}</span>{" "}
            counted orders
          </span>
        }
      />

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <article className="rounded-[1.35rem] border border-charcoal/10 bg-white/88 p-4 shadow-soft">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-charcoal/45">
            Net collected (this month)
          </p>
          <p className="mt-2 font-serif text-[1.8rem] tracking-[-0.04em] text-charcoal">
            {data.currentMonthRevenueLabel}
          </p>
          {data.currentMonthTips > 0 ? (
            <p className="mt-1 text-xs text-charcoal/60">
              + {data.currentMonthTipsLabel} tips
            </p>
          ) : null}
        </article>
        <article className="rounded-[1.35rem] border border-charcoal/10 bg-white/88 p-4 shadow-soft">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-charcoal/45">
            Same month last year
          </p>
          <p className="mt-2 font-serif text-[1.8rem] tracking-[-0.04em] text-charcoal">
            {data.sameMonthLastYearRevenueLabel}
          </p>
        </article>
        <article className="rounded-[1.35rem] border border-charcoal/10 bg-white/88 p-4 shadow-soft">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-charcoal/45">
            Trailing 12 months
          </p>
          <p className="mt-2 font-serif text-[1.8rem] tracking-[-0.04em] text-charcoal">
            {data.trailingTwelveMonthRevenueLabel}
          </p>
        </article>
        <article className="rounded-[1.35rem] border border-charcoal/10 bg-white/88 p-4 shadow-soft">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-charcoal/45">
            Tips (trailing 12 mo)
          </p>
          <p className="mt-2 font-serif text-[1.8rem] tracking-[-0.04em] text-charcoal">
            {data.trailingTwelveMonthTipsLabel}
          </p>
          {data.currentMonthTips > 0 ? (
            <p className="mt-1 text-xs text-charcoal/60">
              {data.currentMonthTipsLabel} this month
            </p>
          ) : null}
        </article>
        <article className="rounded-[1.35rem] border border-charcoal/10 bg-white/88 p-4 shadow-soft">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-charcoal/45">
            Avg collected / order
          </p>
          <p className="mt-2 font-serif text-[1.8rem] tracking-[-0.04em] text-charcoal">
            {data.averageOrderValueLabel}
          </p>
        </article>
      </section>

      <AdminSectionCard
        title="Net collected by month"
        description="Each row shows counted orders and net payments collected (minus refunds) for the trailing twelve months. Tips are shown separately."
      >
        <div className="space-y-3">
          {data.monthlyOrderCounts.map((month) => (
            <div
              key={month.monthKey}
              className="rounded-[1.15rem] border border-charcoal/8 bg-paper/80 px-4 py-3"
            >
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="font-medium text-charcoal">{month.monthLabel}</span>
                <span className="text-charcoal/64">
                  {month.orderCount} order{month.orderCount === 1 ? "" : "s"} · {month.revenueLabel}
                  {month.tips > 0 ? ` · +${month.tipsLabel} tips` : ""}
                </span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-charcoal/8">
                <div
                  className="h-full rounded-full bg-gold"
                  style={{
                    width: `${Math.max((Math.max(month.revenue, 0) / maxMonthlyRevenue) * 100, month.revenue > 0 ? 6 : 0)}%`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </AdminSectionCard>
    </div>
  );
}
