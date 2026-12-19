import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AssistantFlow } from "@/components/admin/assistant/assistant-flow";
import { UndoButton } from "@/components/admin/assistant/undo-button";
import { requireAdmin } from "@/lib/auth";
import { formatBusinessDate } from "@/lib/business-time";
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

  const { data: recent } = await createAdminClient()
    .from("order_change_log")
    .select("id, created_at, summary, status, is_test")
    .eq("entity_type", kind)
    .eq("entity_id", id)
    .in("status", Object.keys(STATUS_LABELS))
    .order("created_at", { ascending: false })
    .limit(5);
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

      <section className="pass-card !rounded-[20px] !p-5">
        <AssistantFlow
          approve={approveDetailChangeAction}
          discard={discardDetailChangeAction}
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
