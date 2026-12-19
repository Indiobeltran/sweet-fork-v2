import { FeedbackFlow } from "@/components/admin/feedback/feedback-flow";
import { requireAdmin } from "@/lib/auth";
import { formatBusinessDate } from "@/lib/business-time";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_STATUSES,
  MAX_NOTE,
  normalizeSourcePath,
  type FeedbackCategory,
  type FeedbackStatus,
} from "@/lib/feedback/core";
import { createAdminClient } from "@/lib/supabase/admin";

import { shapeFeedbackAction, submitFeedbackAction, updateFeedbackAction } from "./actions";

export const metadata = {
  robots: { follow: false, index: false },
  title: "Feedback · Sweet Fork Studio",
};

const STATUS_BADGE: Record<FeedbackStatus, string> = {
  fixed: "bg-[var(--brand-sage-soft)] text-[var(--brand-sage)]",
  in_progress: "bg-[var(--brand-gold-soft)] text-[var(--brand-gold-deep)]",
  open: "bg-[var(--bg-inset)] text-[var(--ink-primary)]",
  wont_fix: "bg-[var(--bg-inset)] text-[var(--ink-muted)]",
};

const asStatus = (value: string): FeedbackStatus =>
  (FEEDBACK_STATUSES as readonly string[]).includes(value) ? (value as FeedbackStatus) : "open";
const asCategory = (value: string): FeedbackCategory =>
  (FEEDBACK_CATEGORIES as readonly string[]).includes(value) ? (value as FeedbackCategory) : "annoyance";

async function getFeedback() {
  const { data, error } = await createAdminClient()
    .from("app_feedback")
    .select("id, created_at, category, title, raw_input, shaped_summary, source_path, status, brandon_note, is_test")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) console.error("[feedback] list failed", error.code);
  return data ?? [];
}

export default async function FeedbackPage({ searchParams }: Readonly<{ searchParams: Promise<{ from?: string | string[] }> }>) {
  // The layout also checks, but layouts and pages render in parallel; this query uses the service role.
  await requireAdmin();
  const { from } = await searchParams;
  const sourcePath = normalizeSourcePath(Array.isArray(from) ? from[0] : from);
  const items = await getFeedback();
  const openCount = items.filter((item) => item.status === "open" || item.status === "in_progress").length;

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-28">
      <h1 className="studio-h1">Feedback</h1>
      <p className="text-base text-[var(--ink-secondary)]">
        Something broken, annoying, or a wish? Tell Brandon here. Talk or type, messy is fine.
      </p>

      <section className="pass-card !rounded-[20px] !p-5">
        <FeedbackFlow shape={shapeFeedbackAction} sourcePath={sourcePath} submit={submitFeedbackAction} />
      </section>

      {items.length > 0 ? (
        <section aria-labelledby="feedback-sent" className="pass-card !rounded-[20px] !p-4 sm:!p-5">
          <h2 id="feedback-sent" className="studio-h2">
            Sent so far{openCount > 0 ? ` · ${openCount} open` : ""}
          </h2>
          <ul className="mt-2 divide-y divide-[var(--hairline)]">
            {items.map((item) => {
              const status = asStatus(item.status);

              return (
                <li key={item.id} className="space-y-2 py-4">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--ink-muted)]">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_BADGE[status]}`}>
                      {FEEDBACK_STATUS_LABELS[status]}
                    </span>
                    <span>{FEEDBACK_CATEGORY_LABELS[asCategory(item.category)]}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBusinessDate(new Date(item.created_at), { day: "numeric", month: "short", weekday: "short" })}</span>
                    {item.source_path ? <span className="truncate">· {item.source_path}</span> : null}
                    {item.is_test ? <span>· TEST</span> : null}
                  </div>
                  <p className="text-base font-semibold text-[var(--ink-primary)]">{item.title}</p>
                  <p className="whitespace-pre-line text-base text-[var(--ink-secondary)]">{item.shaped_summary || item.raw_input}</p>
                  {item.shaped_summary ? (
                    <details className="text-sm text-[var(--ink-muted)]">
                      <summary className="cursor-pointer">Her exact words</summary>
                      <p className="mt-1 whitespace-pre-line">{item.raw_input}</p>
                    </details>
                  ) : null}
                  {item.brandon_note ? (
                    <p className="rounded-[14px] bg-[var(--bg-inset)] p-3 text-base text-[var(--ink-primary)]">
                      <span className="font-semibold">Brandon: </span>
                      {item.brandon_note}
                    </p>
                  ) : null}

                  <details>
                    <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-[var(--ink-secondary)]">
                      Update status or reply
                    </summary>
                    <form action={updateFeedbackAction} className="mt-2 space-y-2">
                      <input type="hidden" name="id" value={item.id} />
                      <label className="block space-y-1">
                        <span className="block text-sm font-semibold text-[var(--ink-primary)]">Status</span>
                        <select name="status" defaultValue={status} className="field-input min-h-12 w-full text-base">
                          {FEEDBACK_STATUSES.map((option) => (
                            <option key={option} value={option}>
                              {FEEDBACK_STATUS_LABELS[option]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="block text-sm font-semibold text-[var(--ink-primary)]">Reply note (optional)</span>
                        <textarea
                          name="brandonNote"
                          defaultValue={item.brandon_note ?? ""}
                          maxLength={MAX_NOTE}
                          className="field-input min-h-20 w-full text-base"
                        />
                      </label>
                      <button type="submit" className="btn-soft min-h-12 w-full justify-center text-base">
                        Save
                      </button>
                    </form>
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
