import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AssistantFlow } from "@/components/admin/assistant/assistant-flow";
import { UndoButton } from "@/components/admin/assistant/undo-button";
import { isPreviewServerAction } from "@/lib/assistant/preview";
import { requireAdmin } from "@/lib/auth";
import { formatBusinessDate, getBusinessDateKey } from "@/lib/business-time";
import { formatDetailValue } from "@/lib/order-assistant/core";
import { loadDetailEntity } from "@/lib/order-assistant/server";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  approveDetailChangeAction,
  discardDetailChangeAction,
  proposeDetailChangeAction,
  undoDetailChangeAction,
} from "../../actions";

export const metadata = {
  robots: { follow: false, index: false },
  title: "Update details · Sweet Fork Studio",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_LABELS: Record<string, string> = {
  applied: "Saved",
  approved: "Approved (preview test)",
  rolled_back: "Undone",
};

export default async function UpdateDetailsPage({ params }: { params: Promise<{ id: string; kind: string }> }) {
  await requireAdmin();
  const { id, kind } = await params;

  if ((kind !== "inquiry" && kind !== "order") || !UUID.test(id)) {
    notFound();
  }

  const entity = await loadDetailEntity(kind, id);

  if (!entity) {
    notFound();
  }

  let recentQuery = createAdminClient()
    .from("order_change_log")
    .select("id, created_at, summary, status, is_test")
    .eq("entity_type", kind)
    .eq("entity_id", id)
    .in("status", Object.keys(STATUS_LABELS));
  // Preview test rows share the live database; hide them outside previews.
  if (!(await isPreviewServerAction())) recentQuery = recentQuery.eq("is_test", false);
  const { data: recent } = await recentQuery.order("created_at", { ascending: false }).limit(5);

  // What she is changing, so she doesn't have to remember it while typing.
  const today = getBusinessDateKey();
  const text = (key: string) => (typeof entity.row[key] === "string" ? (entity.row[key] as string) : "");
  const time = text("fulfillment_window") || text("delivery_window") || text("event_time");
  const facts = [
    text("event_date") ? formatDetailValue("date", text("event_date"), today) : null,
    [formatDetailValue("enum", text("fulfillment_method"), today), time].filter(Boolean).join(" · ") || null,
    [formatDetailValue("enum", text("status"), today), entity.items.map((item) => item.product_label).join(", ")]
      .filter(Boolean)
      .join(" · ") || null,
  ].filter((fact): fact is string => Boolean(fact));
  const backHref = kind === "order" ? `/admin/orders/${id}` : `/admin/inquiries/${id}`;

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-28">
      <Link
        className="inline-flex min-h-11 items-center gap-2 text-base font-medium text-[var(--ink-secondary)]"
        href={backHref}
      >
        <ArrowLeft aria-hidden className="h-4 w-4" />
        Back to {entity.customerName}
      </Link>
      <h1 className="studio-h1">Update {entity.customerName}</h1>
      {facts.length > 0 ? (
        <ul className="pass-card !rounded-[20px] !p-4 space-y-1 text-base text-[var(--ink-secondary)]">
          {facts.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      ) : null}

      <section className="pass-card !rounded-[20px] !p-5">
        <AssistantFlow
          approve={approveDetailChangeAction}
          discard={discardDetailChangeAction}
          draftKey={`update-details:${kind}:${id}`}
          examples={
            kind === "order"
              ? ["Confirmed 10 AM pickup", "Moved delivery to 10:30", "Switch the cake to lemon raspberry"]
              : ["Confirmed 10 AM pickup", "Close out, no reply", "Event moved to Saturday"]
          }
          handoffMessage="Sent to Brandon."
          label="What changed?"
          placeholder="Example: Confirmed 10 AM pickup"
          propose={proposeDetailChangeAction.bind(null, kind, id)}
          undo={undoDetailChangeAction}
        />
      </section>

      {recent && recent.length > 0 ? (
        <details className="pass-card !rounded-[20px] !p-4 sm:!p-5">
          <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-[var(--ink-primary)]">
            Recent updates ({recent.length})
          </summary>
          <ul className="mt-2 divide-y divide-[var(--hairline)]">
            {recent.map((row) => (
              <li key={row.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm text-[var(--ink-muted)]">
                    {formatBusinessDate(new Date(row.created_at), { day: "numeric", month: "short", weekday: "short" })}
                    {" · "}
                    {STATUS_LABELS[row.status]}
                    {row.is_test ? " · TEST" : ""}
                  </p>
                  <p className="text-base text-[var(--ink-primary)]">{row.summary}</p>
                </div>
                {row.status === "applied" ? <UndoButton id={row.id} undo={undoDetailChangeAction} /> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
