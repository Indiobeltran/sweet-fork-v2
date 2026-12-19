import { AssistantFlow } from "@/components/admin/assistant/assistant-flow";
import { PhotoFlow } from "@/components/admin/assistant/photo-flow";
import { UndoButton } from "@/components/admin/assistant/undo-button";
import { isPreviewServerAction } from "@/lib/assistant/preview";
import { formatBusinessDate } from "@/lib/business-time";
import { parsePhotoAttachment } from "@/lib/photo-assistant/core";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  approveSiteChangeAction,
  discardSiteChangeAction,
  proposeSiteChangeAction,
  undoSiteChangeAction,
} from "./actions";
import {
  approvePhotoChangeAction,
  discardPhotoChangeAction,
  proposePhotoChangeAction,
  undoPhotoChangeAction,
} from "./photo-actions";

export const metadata = {
  robots: { follow: false, index: false },
  title: "Change my site · Sweet Fork Studio",
};

const STATUS_LABELS: Record<string, string> = {
  approved: "Approved (preview test)",
  awaiting_brandon: "With Brandon",
  pr_open: "With Brandon",
  preview_ready: "With Brandon",
  published: "Live",
  rolled_back: "Undone",
};

async function getRecentChanges() {
  let query = createAdminClient()
    .from("site_change_log")
    .select("id, created_at, summary, status, is_test, attachments")
    .in("status", Object.keys(STATUS_LABELS));
  // Preview test rows share the live database; hide them outside previews.
  if (!(await isPreviewServerAction())) query = query.eq("is_test", false);
  const { data } = await query.order("created_at", { ascending: false }).limit(10);
  return data ?? [];
}

export default async function SiteAssistantPage() {
  const recent = await getRecentChanges();

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-28">
      <h1 className="studio-h1">Change my site</h1>

      <section className="pass-card !rounded-[20px] !p-5">
        <PhotoFlow
          approve={approvePhotoChangeAction}
          discard={discardPhotoChangeAction}
          propose={proposePhotoChangeAction}
          undo={undoPhotoChangeAction}
        />
      </section>

      <section className="pass-card !rounded-[20px] !p-5">
        <AssistantFlow
          approve={approveSiteChangeAction}
          discard={discardSiteChangeAction}
          draftKey="assistant:site"
          examples={["Turn on the booking banner: fully booked until March", "Change the home page headline to Custom cakes, baked from scratch"]}
          handoffMessage="Sent to Brandon to publish."
          label="What should change on your website?"
          placeholder="Example: Change the home page headline to…"
          propose={proposeSiteChangeAction}
          undo={undoSiteChangeAction}
        />
      </section>

      {recent.length > 0 ? (
        <details className="pass-card !rounded-[20px] !p-4 sm:!p-5">
          <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-[var(--ink-primary)]">
            Recent changes ({recent.length})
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
                {row.status === "published" ? (
                  <UndoButton
                    id={row.id}
                    undo={parsePhotoAttachment(row.attachments) ? undoPhotoChangeAction : undoSiteChangeAction}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
